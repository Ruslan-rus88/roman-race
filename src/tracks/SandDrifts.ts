import { DynamicTexture, Mesh, PBRMaterial, Scene, VertexData } from "@babylonjs/core";
import { fbm, mulberry32 } from "../core/Noise";
import type { TrackSpline } from "./TrackSpline";
import { roadPoint } from "./ForestLayout";

/**
 * Pyramids: sand blown over the road in places. Some drifts creep in from
 * one edge, some lie in the middle, a few short ones cover the whole road.
 * A wheel on a drift is on sand ("sandRoad"): it drags and slides.
 */

/** A drift of sand on the road. */
export interface SandDrift {
  /** First and last spline sample it covers */
  k0: number;
  k1: number;
  /** Lateral centre (m, + = right) and half width */
  lat: number;
  halfWidth: number;
}

/** String seed → 32-bit number (FNV-1a). */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Where the drifts are: the same for a track every time (pure math, for the tests too). */
export function sandLayout(spline: TrackSpline, seed: string): SandDrift[] {
  const rand = mulberry32(hash(seed));
  const sp = spline.spacing;
  const n = spline.count;
  const drifts: SandDrift[] = [];
  for (let tries = 0; tries < 500 && drifts.length < 9; tries++) {
    const k = Math.floor(rand() * n);
    const kind = rand();
    const full = kind < 0.2;
    const len = Math.round((full ? 10 + rand() * 8 : 16 + rand() * 22) / sp);
    // Not on the grid, nor just past the start.
    if (!spline.inRace(k, 140) || !spline.inRace(k + len, 60)) continue;
    if (drifts.some((d) => k < d.k1 + 85 / sp && k + len > d.k0 - 85 / sp)) continue;
    const w = spline.sample(k).width;
    let lat: number;
    let halfWidth: number;
    if (full) {
      halfWidth = w / 2 + 0.6;
      lat = 0;
    } else if (kind < 0.7) {
      halfWidth = 2.6 + rand() * 1.8;
      lat = (rand() < 0.5 ? -1 : 1) * (w / 2 - halfWidth + 0.9);
    } else {
      halfWidth = 2.4 + rand() * 1.4;
      lat = (rand() - 0.5) * w * 0.35;
    }
    drifts.push({ k0: k, k1: k + len, lat, halfWidth });
  }
  return drifts.sort((a, b) => a.k0 - b.k0);
}

/** Cells of 1 m: key of the cell holding (x, z). */
const cellKey = (x: number, z: number) => (Math.floor(x) + 2048) * 4096 + (Math.floor(z) + 2048);

export class SandDrifts {
  readonly drifts: SandDrift[];
  readonly mesh: Mesh | null = null;
  private readonly cells = new Set<number>();
  private readonly mat: PBRMaterial | null = null;
  private readonly tex: DynamicTexture | null = null;

  constructor(
    scene: Scene | null,
    private readonly spline: TrackSpline,
    seed: string,
  ) {
    this.drifts = sandLayout(spline, seed);
    this.rasterize();
    if (scene && this.drifts.length) {
      this.tex = this.texture(scene);
      const mat = (this.mat = new PBRMaterial("roadSand", scene));
      mat.albedoTexture = this.tex;
      mat.metallic = 0;
      mat.roughness = 1;
      mat.environmentIntensity = 0.45;
      mat.zOffset = -2;
      mat.backFaceCulling = false;
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      this.mesh = this.build(scene, mat);
    }
  }

  /** Is (x, z) on a drift (its solid middle, not the thin ragged edge)? */
  covers(x: number, z: number): boolean {
    return this.cells.has(cellKey(x, z));
  }

  /** Marks every 1 m cell under the solid part of each drift. */
  private rasterize(): void {
    const sp = this.spline;
    for (const d of this.drifts) {
      const len = (d.k1 - d.k0) * sp.spacing;
      for (let a = len * 0.1; a <= len * 0.9; a += 0.4) {
        const k = d.k0 + Math.round(a / sp.spacing);
        const half = sp.sample(k).width / 2;
        for (let l = -d.halfWidth * 0.78; l <= d.halfWidth * 0.78; l += 0.4) {
          const lat = d.lat + l;
          if (Math.abs(lat) > half + 0.4) continue;
          const p = roadPoint(sp, k, lat);
          this.cells.add(cellKey(p.x, p.z));
        }
      }
    }
  }

  /** Pale golden sand with wind ripples and grains. */
  private texture(scene: Scene): DynamicTexture {
    const S = 256;
    const tex = new DynamicTexture("roadSandTex", { width: S, height: S }, scene, true);
    const g = tex.getContext() as CanvasRenderingContext2D;
    const r = mulberry32(4242);
    g.fillStyle = "#dcb97c";
    g.fillRect(0, 0, S, S);
    // Ripples across the drift, a little wavy.
    for (let y = 0; y < S; y += 11) {
      for (const [dy, col, wdt] of [
        [0, "rgba(255,240,205,0.55)", 3],
        [3, "rgba(150,108,58,0.35)", 2],
      ] as [number, string, number][]) {
        g.strokeStyle = col;
        g.lineWidth = wdt;
        g.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const yy = y + dy + Math.sin((x / S) * Math.PI * 4 + y * 0.7) * 2.5;
          if (x === 0) g.moveTo(x, yy);
          else g.lineTo(x, yy);
        }
        g.stroke();
      }
    }
    for (let k = 0; k < 2200; k++) {
      g.fillStyle = ["#c9a466", "#e8cc94", "#b8915a", "#f2dcae"][Math.floor(r() * 4)];
      g.fillRect(r() * S, r() * S, 1 + r(), 1 + r());
    }
    tex.update();
    tex.wrapU = tex.wrapV = 1;
    return tex;
  }

  /** A soft layer over the asphalt following the road, a low mound in the middle, ragged edges. */
  private build(scene: Scene, mat: PBRMaterial): Mesh {
    const sp = this.spline;
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const cols = 9;
    for (const d of this.drifts) {
      const base = positions.length / 3;
      const rows = d.k1 - d.k0 + 1;
      for (let j = 0; j < rows; j++) {
        const k = d.k0 + j;
        const s = sp.sample(k);
        const along = j / (rows - 1);
        for (let i = 0; i < cols; i++) {
          const across = i / (cols - 1);
          const half = s.width / 2;
          const lat = Math.max(-half - 0.7, Math.min(half + 0.7, d.lat + (across * 2 - 1) * d.halfWidth));
          const pt = roadPoint(sp, k, lat);
          const middle = Math.min(1, Math.min(along, 1 - along) * 4) * Math.min(1, Math.min(across, 1 - across) * 3);
          const lift = 0.025 + 0.07 * middle * middle;
          positions.push(pt.x + s.up.x * lift, pt.y + s.up.y * lift, pt.z + s.up.z * lift);
          uvs.push(lat / 3, (s.dist % 1000) / 3);
          const edge = Math.min(1, Math.min(along, 1 - along) * 5, Math.min(across, 1 - across) * 3.4);
          const ragged = fbm(k * 0.3, i * 0.8, 2, d.k0) - 0.35;
          colors.push(1, 1, 1, Math.max(0, Math.min(1, edge * 2.2 + ragged * 1.2 - 0.2)));
        }
      }
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const a = base + j * cols + i;
          indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
        }
      }
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    for (let i = 1; i < normals.length; i += 3) {
      if (normals[i] < 0) {
        normals[i - 1] *= -1;
        normals[i] *= -1;
        normals[i + 1] *= -1;
      }
    }
    const mesh = new Mesh("roadSand", scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.colors = colors;
    vd.applyToMesh(mesh);
    mesh.hasVertexAlpha = true;
    mesh.material = mat;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    return mesh;
  }

  dispose(): void {
    this.mesh?.dispose();
    this.mat?.dispose();
    this.tex?.dispose();
  }
}
