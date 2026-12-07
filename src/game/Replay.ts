import { Quaternion, Vector3, type FreeCamera, type TransformNode } from "@babylonjs/core";
import type { CarVisual } from "../vehicles/CarVisual";
import type { Vehicle } from "../physics/Vehicle";
import type { TrackSpline } from "../tracks/TrackSpline";

/** Floats per car per frame: position 3, rotation 4, steer, brake, 4 wheel heights, 4 wheel spins. */
const STRIDE = 17;
export const REPLAY_HZ = 30;

/** Records every car's pose 30 times a second (kept in memory only). */
export class ReplayRecorder {
  private readonly tracks: number[][];
  private readonly spins: number[];
  frames = 0;
  /** Seconds of race time at frame 0 */
  readonly startTime: number;
  private nextSample: number;

  constructor(readonly ids: string[], startTime: number) {
    this.tracks = ids.map(() => []);
    this.spins = new Array(ids.length * 4).fill(0);
    this.startTime = startTime;
    this.nextSample = startTime;
  }

  /** Call every physics step. Records when a frame is due. */
  sample(time: number, cars: { id: string; vehicle: Vehicle; visual: CarVisual }[]): void {
    if (time < this.nextSample) return;
    this.nextSample += 1 / REPLAY_HZ;
    // Cap at 15 minutes of footage.
    if (this.frames > REPLAY_HZ * 900) return;
    for (const car of cars) {
      const k = this.ids.indexOf(car.id);
      if (k < 0) continue;
      const t = this.tracks[k];
      // Eliminated cars stop recording: pad with their last frame.
      while (t.length > 0 && t.length < this.frames * STRIDE) t.push(...t.slice(t.length - STRIDE));
      if (t.length === 0) for (let f = 0; f < this.frames; f++) t.push(...new Array(STRIDE).fill(0));
      const v = car.vehicle;
      const n = v.node;
      const q = n.rotationQuaternion ?? Quaternion.Identity();
      t.push(n.position.x, n.position.y, n.position.z, q.x, q.y, q.z, q.w, v.steerAngle, v.appliedBrake > 0.05 && v.gear > 0 ? 1 : 0);
      for (let i = 0; i < 4; i++) {
        const w = v.wheels[i];
        t.push(w.mountLocal.y - w.hubOffset);
      }
      for (let i = 0; i < 4; i++) {
        this.spins[k * 4 + i] = (this.spins[k * 4 + i] + (v.wheels[i].rollSpeed / v.def.wheelRadius) / REPLAY_HZ) % (Math.PI * 2);
        t.push(this.spins[k * 4 + i]);
      }
    }
    this.frames++;
  }

  get duration(): number {
    return this.frames / REPLAY_HZ;
  }

  /** Frame data of car `id` (padded to the full length). */
  data(id: string): Float32Array {
    const k = this.ids.indexOf(id);
    const t = this.tracks[k] ?? [];
    while (t.length > 0 && t.length < this.frames * STRIDE) t.push(...t.slice(t.length - STRIDE));
    return new Float32Array(t);
  }
}

export type ReplayCameraMode = "tv" | "chase" | "orbit";

interface ReplayCar {
  id: string;
  name: string;
  node: TransformNode;
  visual: CarVisual;
  data: Float32Array;
}

/**
 * Plays a recording back on the race's own car meshes (physics stopped),
 * with trackside TV cameras, a chase camera and a slow orbit.
 */
export class ReplayPlayer {
  time = 0;
  speed = 1;
  paused = false;
  focus = 0;
  cameraMode: ReplayCameraMode = "tv";
  private readonly duration: number;
  private readonly tvSpots: Vector3[] = [];
  private tvIndex = -1;
  private camPos = new Vector3();
  private camLook = new Vector3();
  private camInit = false;
  private orbitAngle = 0;

  constructor(
    readonly cars: ReplayCar[],
    frames: number,
    readonly camera: FreeCamera,
    spline: TrackSpline,
    groundAt: (x: number, z: number) => number,
    runoff: number,
  ) {
    this.duration = frames / REPLAY_HZ;
    // TV cameras every ~110 m, alternating sides, on poles beside the track.
    const step = Math.max(1, Math.round(110 / spline.spacing));
    for (let k = 0, side = 1; k < spline.count; k += step, side = -side) {
      const s = spline.samples[k];
      if (s.gap) continue;
      const flat = Math.hypot(s.right.x, s.right.z) || 1;
      const off = s.width / 2 + runoff + 5;
      const x = s.pos.x + (s.right.x / flat) * off * side;
      const z = s.pos.z + (s.right.z / flat) * off * side;
      this.tvSpots.push(new Vector3(x, Math.max(s.pos.y, groundAt(x, z)) + 4.5, z));
    }
  }

  get length(): number {
    return this.duration;
  }

  get focusName(): string {
    return this.cars[this.focus]?.name ?? "";
  }

  nextCar(): void {
    this.focus = (this.focus + 1) % this.cars.length;
    this.camInit = false;
  }

  cycleCamera(): ReplayCameraMode {
    const modes: ReplayCameraMode[] = ["tv", "chase", "orbit"];
    this.cameraMode = modes[(modes.indexOf(this.cameraMode) + 1) % modes.length];
    this.camInit = false;
    this.tvIndex = -1;
    return this.cameraMode;
  }

  seek(t: number): void {
    this.time = Math.max(0, Math.min(this.duration, t));
    this.camInit = false;
  }

  update(dt: number): void {
    if (!this.paused) this.time = Math.min(this.duration, this.time + dt * this.speed);
    if (this.time >= this.duration) this.paused = true;
    const f = this.time * REPLAY_HZ;
    const i0 = Math.min(Math.floor(f), Math.max(0, Math.floor(this.duration * REPLAY_HZ) - 2));
    const a = Math.max(0, Math.min(1, f - i0));
    for (const car of this.cars) this.apply(car, i0, a);
    this.updateCamera(dt);
  }

  private apply(car: ReplayCar, i: number, a: number): void {
    const d = car.data;
    const o0 = i * STRIDE;
    const o1 = Math.min(d.length - STRIDE, o0 + STRIDE);
    if (o0 < 0 || o1 < 0 || d.length < STRIDE) return;
    const lerp = (k: number) => d[o0 + k] + (d[o1 + k] - d[o0 + k]) * a;
    car.node.position.set(lerp(0), lerp(1), lerp(2));
    const q0 = new Quaternion(d[o0 + 3], d[o0 + 4], d[o0 + 5], d[o0 + 6]);
    const q1 = new Quaternion(d[o1 + 3], d[o1 + 4], d[o1 + 5], d[o1 + 6]);
    car.node.rotationQuaternion = Quaternion.Slerp(q0, q1, a);
    const spins: number[] = [];
    const heights: number[] = [];
    for (let w = 0; w < 4; w++) {
      heights.push(lerp(9 + w));
      // Spin angles wrap: take the frame value (smooth enough at 30 Hz).
      spins.push(d[o0 + 13 + w]);
    }
    car.visual.applyPose(lerp(7), heights, spins, d[o0 + 8] > 0.5);
  }

  private updateCamera(dt: number): void {
    const car = this.cars[this.focus];
    if (!car) return;
    const p = car.node.position;
    const m = car.node.getWorldMatrix();
    const fwd = Vector3.TransformNormal(Vector3.Forward(), m).normalize();
    let pos: Vector3;
    let look = p.add(new Vector3(0, 0.6, 0));
    let fov = 0.9;
    if (this.cameraMode === "tv") {
      // The nearest TV spot that can see the car; zoom with the distance.
      let best = 0;
      let bestD = Infinity;
      for (let k = 0; k < this.tvSpots.length; k++) {
        const d = Vector3.DistanceSquared(this.tvSpots[k], p);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      if (this.tvIndex < 0 || Vector3.DistanceSquared(this.tvSpots[this.tvIndex], p) > bestD * 1.6 + 400) this.tvIndex = best;
      pos = this.tvSpots[this.tvIndex];
      const dist = Math.sqrt(Vector3.DistanceSquared(pos, p));
      fov = Math.max(0.12, Math.min(0.9, 2 * Math.atan(5 / Math.max(1, dist))));
      this.camera.position.copyFrom(pos);
      this.camera.upVector = Vector3.Up();
      this.camera.setTarget(look);
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
      return;
    }
    if (this.cameraMode === "orbit") {
      this.orbitAngle += dt * 0.35;
      pos = p.add(new Vector3(Math.sin(this.orbitAngle) * 6.5, 1.8, Math.cos(this.orbitAngle) * 6.5));
      fov = 0.8;
    } else {
      pos = p.subtract(new Vector3(fwd.x, 0, fwd.z).normalize().scale(6.5)).add(new Vector3(0, 2.1, 0));
      look = p.add(fwd.scale(5)).add(new Vector3(0, 0.6, 0));
      fov = 1.0;
    }
    if (!this.camInit) {
      this.camPos.copyFrom(pos);
      this.camLook.copyFrom(look);
      this.camInit = true;
    } else {
      Vector3.LerpToRef(this.camPos, pos, 1 - Math.exp(-dt * 6), this.camPos);
      Vector3.LerpToRef(this.camLook, look, 1 - Math.exp(-dt * 10), this.camLook);
    }
    this.camera.position.copyFrom(this.camPos);
    this.camera.upVector = Vector3.Up();
    this.camera.setTarget(this.camLook);
    this.camera.fov = fov;
  }
}
