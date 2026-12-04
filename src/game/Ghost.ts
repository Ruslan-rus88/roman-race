import { Quaternion, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { CarDef } from "../vehicles/CarDefinitions";
import { CarVisual } from "../vehicles/CarVisual";
import type { TrackSpline } from "../tracks/TrackSpline";

/** Ghost lap: position + rotation at 10 Hz, quantized and delta-encoded to stay small in localStorage. */
export interface GhostData {
  carId: string;
  lapTime: number;
  hz: number;
  /** Delta-encoded ints: x,y,z in cm, qx,qy,qz,qw * 10000 */
  d: number[];
}

const HZ = 10;
const FIELDS = 7;
const SCALE = [100, 100, 100, 10000, 10000, 10000, 10000];

export function encodeGhost(frames: number[][], carId: string, lapTime: number): GhostData {
  const d: number[] = [];
  const prev = new Array<number>(FIELDS).fill(0);
  for (const f of frames) {
    for (let i = 0; i < FIELDS; i++) {
      const q = Math.round(f[i] * SCALE[i]);
      d.push(q - prev[i]);
      prev[i] = q;
    }
  }
  return { carId, lapTime, hz: HZ, d };
}

export function decodeGhost(g: GhostData): number[][] {
  const frames: number[][] = [];
  const acc = new Array<number>(FIELDS).fill(0);
  for (let k = 0; k + FIELDS <= g.d.length; k += FIELDS) {
    const f: number[] = [];
    for (let i = 0; i < FIELDS; i++) {
      acc[i] += g.d[k + i];
      f.push(acc[i] / SCALE[i]);
    }
    frames.push(f);
  }
  return frames;
}

export class GhostRecorder {
  private frames: number[][] = [];
  private nextT = 0;

  sample(lapTime: number, node: TransformNode): void {
    if (lapTime < 0) return;
    if (lapTime < this.nextT) return;
    this.nextT = (Math.floor(lapTime * HZ) + 1) / HZ;
    const p = node.position;
    const q = node.rotationQuaternion ?? Quaternion.Identity();
    this.frames.push([p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
  }

  /** Closes the current lap and returns it encoded; starts a new one. */
  finish(lapTime: number, carId: string): GhostData | null {
    const frames = this.frames;
    this.frames = [];
    this.nextT = 0;
    if (frames.length < 20) return null;
    return encodeGhost(frames, carId, lapTime);
  }
}

/** Translucent car replaying a stored lap. */
export class Ghost {
  private readonly frames: number[][];
  private readonly node: TransformNode;
  private readonly visual: CarVisual;

  /** Lap distance (m) the ghost had covered at each frame, never decreasing */
  private readonly dist: Float32Array;

  constructor(scene: Scene, def: CarDef, data: GhostData, spline: TrackSpline) {
    this.frames = decodeGhost(data);
    this.dist = new Float32Array(this.frames.length);
    let hint = -1;
    let d = 0;
    let prev = 0;
    this.frames.forEach((f, i) => {
      const near = spline.nearest(f[0], f[1], f[2], hint);
      hint = near.index;
      if (i === 0) d = near.dist > spline.length / 2 ? near.dist - spline.length : near.dist;
      else d += spline.delta(prev, near.dist);
      prev = near.dist;
      this.dist[i] = i > 0 ? Math.max(this.dist[i - 1], d) : d;
    });
    this.node = new TransformNode("ghost", scene);
    this.node.rotationQuaternion = new Quaternion();
    this.visual = new CarVisual(scene, def, this.node, "#7fd4ff", "ghost");
    for (const m of this.visual.meshes) {
      m.visibility = 0.35;
      m.isPickable = false;
    }
    // Wheels sit at their resting height (the ghost has no suspension).
    for (let k = 0; k < 4; k++) {
      const front = k < 2;
      const left = k % 2 === 0;
      this.visual.wheels[k].position = new Vector3(
        (left ? -1 : 1) * def.track * 0.5,
        -def.cogHeight + def.wheelRadius,
        front ? def.wheelbase * (1 - def.frontWeight) : -def.wheelbase * def.frontWeight,
      );
    }
    this.node.setEnabled(false);
  }

  /** Time (s into the lap) at which the ghost reached `lapDist`, or null outside the recording. */
  timeAt(lapDist: number): number | null {
    const d = this.dist;
    if (d.length < 2 || lapDist < d[0] || lapDist > d[d.length - 1]) return null;
    let lo = 0;
    let hi = d.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid] < lapDist) lo = mid;
      else hi = mid;
    }
    const span = d[hi] - d[lo];
    return (lo + (span > 1e-6 ? (lapDist - d[lo]) / span : 0)) / HZ;
  }

  update(lapTime: number): void {
    const f = lapTime * HZ;
    const i = Math.floor(f);
    if (lapTime < 0 || i >= this.frames.length - 1) {
      this.node.setEnabled(false);
      return;
    }
    this.node.setEnabled(true);
    const a = this.frames[i];
    const b = this.frames[i + 1];
    const t = f - i;
    this.node.position.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
    Quaternion.SlerpToRef(new Quaternion(a[3], a[4], a[5], a[6]), new Quaternion(b[3], b[4], b[5], b[6]), t, this.node.rotationQuaternion!);
  }

  dispose(): void {
    this.visual.dispose();
    this.node.dispose();
  }
}
