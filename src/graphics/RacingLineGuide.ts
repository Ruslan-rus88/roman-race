import { Color3, Mesh, StandardMaterial, VertexData, type Scene } from "@babylonjs/core";
import type { RacingLine } from "../ai/RacingLine";
import type { TrackSpline } from "../tracks/TrackSpline";

/**
 * The racing-line assist: chevrons on the road along the ideal line, green
 * where you can go faster, amber near the limit and red where you must brake.
 * Only the stretch ahead of the car is shown.
 */
export class RacingLineGuide {
  readonly mesh: Mesh;
  private readonly colors: Float32Array;
  private readonly sampleOf: number[] = [];
  private frame = 0;

  constructor(scene: Scene, private readonly spline: TrackSpline, private readonly line: RacingLine) {
    const step = Math.max(1, Math.round(3 / spline.spacing));
    const pos: number[] = [];
    const idx: number[] = [];
    const nrm: number[] = [];
    for (let k = 0; k < spline.count; k += step) {
      const s = spline.samples[k];
      if (s.gap) continue;
      const p = line.points[k];
      const t = s.tangent;
      const r = s.right;
      const u = s.up;
      const lift = 0.045;
      const cx = p.x + u.x * lift;
      const cy = p.y + u.y * lift;
      const cz = p.z + u.z * lift;
      // A chevron: tip forward, two arms back.
      const L = 1.5;
      const W = 0.85;
      const T = 0.42;
      const pts = [
        [0, L / 2],
        [-W, -L / 2],
        [-W + T, -L / 2],
        [0, L / 2 - T * 1.6],
        [W - T, -L / 2],
        [W, -L / 2],
      ];
      const base = pos.length / 3;
      for (const [x, z] of pts) {
        pos.push(cx + r.x * x + t.x * z, cy + r.y * x + t.y * z, cz + r.z * x + t.z * z);
        nrm.push(u.x, u.y, u.z);
      }
      // Two quads (left arm, right arm), wound to face up.
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2, base, base + 4, base + 3, base, base + 5, base + 4);
      this.sampleOf.push(k);
    }
    this.colors = new Float32Array((pos.length / 3) * 4);
    const vd = new VertexData();
    vd.positions = pos;
    vd.indices = idx;
    vd.normals = nrm;
    vd.colors = this.colors;
    this.mesh = new Mesh("racingLine", scene);
    vd.applyToMesh(this.mesh, true);
    this.mesh.hasVertexAlpha = true;
    const mat = new StandardMaterial("racingLineMat", scene);
    mat.disableLighting = true;
    mat.emissiveColor = Color3.White();
    mat.backFaceCulling = false;
    mat.zOffset = -2;
    this.mesh.material = mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
  }

  /** Recolours the chevrons ahead of the car (call every frame). */
  update(trackIndex: number, speed: number, visible: boolean): void {
    this.mesh.setEnabled(visible);
    if (!visible || this.frame++ % 2) return;
    const c = this.colors;
    c.fill(0);
    const n = this.spline.count;
    const ahead = Math.round(160 / this.spline.spacing);
    for (let q = 0; q < this.sampleOf.length; q++) {
      const k = this.sampleOf[q];
      const d = (k - trackIndex + n) % n;
      if (d > ahead || d < 2) continue;
      const target = this.line.speedAt(k);
      const ratio = speed / Math.max(1, target);
      // green → amber → red
      let rr: number, gg: number, bb: number;
      if (ratio < 0.94) [rr, gg, bb] = [0.25, 0.95, 0.35];
      else if (ratio < 1.04) [rr, gg, bb] = [1, 0.75, 0.15];
      else [rr, gg, bb] = [1, 0.2, 0.15];
      // Fade in near the car and out in the distance.
      const a = Math.min(1, (d - 2) / 6) * Math.min(1, (ahead - d) / (ahead * 0.35)) * 0.95;
      for (let v = 0; v < 6; v++) {
        const o = (q * 6 + v) * 4;
        c[o] = rr;
        c[o + 1] = gg;
        c[o + 2] = bb;
        c[o + 3] = a;
      }
    }
    this.mesh.updateVerticesData("color", c);
  }

  dispose(): void {
    this.mesh.material?.dispose();
    this.mesh.dispose();
  }
}
