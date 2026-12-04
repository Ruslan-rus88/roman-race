import { Constants, Mesh, PBRMaterial, RawTexture, Scene, Texture, Vector3, VertexData } from "@babylonjs/core";
import { mulberry32 } from "../core/Noise";

/**
 * Procedural Mediterranean vegetation: branching bark-textured trunks and
 * alpha-tested leaf cards whose normals are bent outward from the crown, so
 * the crowns shade like soft volumes instead of flat polygons. Every plant
 * uses one shared texture atlas and one material (one draw call per species).
 */

type Rgb = [number, number, number];
interface Rect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const W = 1024;
const H = 1024;
const cell = (x: number, y: number): Rect => {
  const m = 6;
  return { u0: (x + m) / W, v0: (y + m) / H, u1: (x + 256 - m) / W, v1: (y + 256 - m) / H };
};
/** Atlas regions (v = canvas y / height). */
const R = {
  bark: { u0: 4 / W, v0: 4 / H, u1: 252 / W, v1: 508 / H } as Rect,
  pine: cell(256, 0),
  cypress: cell(512, 0),
  olive: cell(768, 0),
  bush: cell(256, 256),
  flower: cell(512, 256),
  grass: cell(768, 256),
  fir: cell(0, 512),
  palm: cell(256, 512),
};

type Ctx = CanvasRenderingContext2D;

// ------------------------------------------------------------------ Atlas
function drawAtlas(ctx: Ctx): void {
  const rnd = mulberry32(77);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

  // Bark: neutral grey-brown with vertical fissures (tinted per species by vertex colour).
  ctx.fillStyle = "#8c8072";
  ctx.fillRect(0, 0, 256, 512);
  for (let k = 0; k < 900; k++) {
    const x = rnd() * 256;
    const y = rnd() * 512;
    const dark = rnd() < 0.6;
    ctx.strokeStyle = dark ? `rgba(40,30,24,${0.25 + rnd() * 0.4})` : `rgba(190,178,160,${0.15 + rnd() * 0.3})`;
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + (rnd() - 0.5) * 8, y + 20, x + (rnd() - 0.5) * 8, y + 40, x + (rnd() - 0.5) * 6, y + 30 + rnd() * 90);
    ctx.stroke();
  }
  for (let k = 0; k < 160; k++) {
    ctx.fillStyle = `rgba(35,26,20,${0.3 + rnd() * 0.3})`;
    ctx.fillRect(rnd() * 256, rnd() * 512, 6 + rnd() * 18, 1.5 + rnd() * 2);
  }

  const inBlob = (x0: number, y0: number, rad: number, edge = 0.25) => {
    // Random point in a ragged disc
    for (;;) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd());
      const ragged = 1 - edge * (0.5 + 0.5 * Math.sin(a * 5 + 1.3) * Math.sin(a * 3 + 0.4));
      if (r <= ragged) return { x: x0 + Math.cos(a) * r * rad, y: y0 + Math.sin(a) * r * rad, r, a };
    }
  };

  // Stone pine: tufts of long needles.
  {
    const cx = 384;
    const cy = 128;
    const cols = ["#22381c", "#2c4423", "#36502a", "#43603a", "#4f6c3a", "#5d7a44"];
    for (let k = 0; k < 70; k++) {
      const p = inBlob(cx, cy, 104, 0.3);
      const shade = Math.min(cols.length - 1, Math.floor((1 - p.r) * 2 + rnd() * 4));
      ctx.strokeStyle = cols[shade];
      ctx.lineWidth = 1.4;
      for (let n = 0; n < 34; n++) {
        const a = rnd() * Math.PI * 2;
        const len = 9 + rnd() * 15;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + Math.cos(a) * len, p.y + Math.sin(a) * len);
        ctx.stroke();
      }
    }
  }
  // Cypress: dense scale-like sprays.
  {
    const cx = 640;
    const cy = 128;
    const cols = ["#172b15", "#1e3519", "#26401f", "#2f4b25", "#3a572c"];
    for (let k = 0; k < 2200; k++) {
      const p = inBlob(cx, cy, 112, 0.22);
      ctx.fillStyle = cols[Math.min(cols.length - 1, Math.floor(rnd() * 3 + (1 - p.r) * 2.2))];
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 2 + rnd() * 3.5, 1.5 + rnd() * 2.5, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Olive: twigs with narrow two-tone leaves (dark top, silvery underside).
  {
    const cx = 896;
    const cy = 128;
    for (let t = 0; t < 22; t++) {
      const a0 = rnd() * Math.PI * 2;
      let x = cx + Math.cos(a0) * 20 * rnd();
      let y = cy + Math.sin(a0) * 20 * rnd();
      let a = a0;
      ctx.strokeStyle = "#4a3b2c";
      ctx.lineWidth = 1.6;
      const steps = 7 + Math.floor(rnd() * 5);
      for (let s = 0; s < steps; s++) {
        const nx = x + Math.cos(a) * 12;
        const ny = y + Math.sin(a) * 12;
        if (Math.hypot(nx - cx, ny - cy) > 112) break;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        for (const side of [-1, 1]) {
          const la = a + side * (0.5 + rnd() * 0.5);
          ctx.fillStyle = rnd() < 0.45 ? pick(["#9fa78a", "#a9b096", "#8f9a7b"]) : pick(["#4f5d3a", "#5a6a42", "#66754b"]);
          ctx.beginPath();
          ctx.ellipse(nx + Math.cos(la) * 7, ny + Math.sin(la) * 7, 8 + rnd() * 3, 2.2, la, 0, Math.PI * 2);
          ctx.fill();
        }
        x = nx;
        y = ny;
        a += (rnd() - 0.5) * 0.6;
      }
    }
  }
  // Maquis shrub: small glossy oval leaves.
  const leafy = (cx: number, cy: number, cols: string[], n: number, lw: number, lh: number) => {
    for (let k = 0; k < n; k++) {
      const p = inBlob(cx, cy, 110, 0.3);
      ctx.fillStyle = cols[Math.min(cols.length - 1, Math.floor(rnd() * 3 + (1 - p.r) * 2))];
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, lw * (0.7 + rnd() * 0.6), lh * (0.7 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  leafy(384, 384, ["#2a3f1c", "#354d22", "#41592a", "#506a32", "#5f7a3a"], 1500, 4.5, 3);
  // Oleander: long leaves and pink/white flower heads.
  leafy(640, 384, ["#2b4420", "#36512a", "#426034", "#4e6c3a"], 900, 9, 2.6);
  for (let k = 0; k < 70; k++) {
    const p = inBlob(640, 384, 100, 0.3);
    const col = pick(["#e98fb0", "#f4b8cb", "#d9628e", "#f6f1ee", "#ec7aa0"]);
    for (let f = 0; f < 5; f++) {
      const a = (f / 5) * Math.PI * 2 + rnd();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(p.x + Math.cos(a) * 3.5, p.y + Math.sin(a) * 3.5, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#f8e7a0";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Grass tuft: blades grow from the top edge of the cell (card bottom) downward in canvas space.
  {
    const x0 = 768;
    const y0 = 256 + 6;
    const cols = ["#7b8a46", "#8d9852", "#6b7a3c", "#a2a062", "#5f6e35", "#b3ab6e"];
    for (let k = 0; k < 140; k++) {
      const bx = x0 + 30 + rnd() * 196;
      const len = 90 + rnd() * 150;
      const bend = (rnd() - 0.5) * 70;
      ctx.strokeStyle = pick(cols);
      ctx.lineWidth = 2 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(bx, y0);
      ctx.quadraticCurveTo(bx + bend * 0.2, y0 + len * 0.5, bx + bend, y0 + len);
      ctx.stroke();
    }
  }
}

/** Fir spray and palm frond: drawn along +x (the card's u axis runs along the branch). */
function drawBranchCells(ctx: Ctx): void {
  const rnd = mulberry32(91);
  // Fir: a twig along the cell's middle with dense short needles, tapering to the tip.
  {
    const x0 = 6;
    const y0 = 512 + 128;
    const cols = ["#1b3322", "#213d28", "#284830", "#30523a", "#3a5f44"];
    for (let side = 0; side < 3; side++) {
      const off = (side - 1) * 46;
      for (let k = 0; k < 520; k++) {
        const f = rnd();
        const x = x0 + f * 240;
        const half = (1 - f * 0.75) * (side === 1 ? 60 : 34);
        const y = y0 + off * (1 - f * 0.6) + (rnd() - 0.5) * 2 * half;
        ctx.strokeStyle = cols[Math.floor(rnd() * cols.length)];
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 6 + rnd() * 6, y + (rnd() - 0.5) * 6);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = "#3b2d22";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + 236, y0);
    ctx.stroke();
  }
  // Palm frond: a rachis with long leaflets angled toward the tip.
  {
    const x0 = 256 + 6;
    const y0 = 512 + 128;
    ctx.strokeStyle = "#6b6a3a";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + 240, y0);
    ctx.stroke();
    const cols = ["#3d5a26", "#4a6a2c", "#577834", "#66853c", "#4f6b30"];
    for (let k = 0; k < 70; k++) {
      const f = 0.06 + (k / 70) * 0.92;
      const x = x0 + f * 240;
      const len = (1 - Math.abs(f - 0.45) * 1.3) * 110 + 10;
      for (const side of [-1, 1]) {
        ctx.strokeStyle = cols[Math.floor(rnd() * cols.length)];
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.quadraticCurveTo(x + len * 0.3, y0 + side * len * 0.5, x + len * 0.45, y0 + side * len * 0.95);
        ctx.stroke();
      }
    }
  }
}

function buildAtlas(scene: Scene): Texture {
  let data: Uint8Array;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    drawAtlas(ctx);
    drawBranchCells(ctx);
    const img = ctx.getImageData(0, 0, W, H).data;
    data = new Uint8Array(img.buffer.slice(0));
    // Transparent texels take the average colour of their 256² cell so that
    // filtering and mipmaps do not darken the leaf edges.
    for (let cy = 0; cy < H; cy += 256) {
      for (let cx = 0; cx < W; cx += 256) {
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let y = cy; y < cy + 256; y += 2) {
          for (let x = cx; x < cx + 256; x += 2) {
            const i = (y * W + x) * 4;
            if (data[i + 3] > 200) {
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
              n++;
            }
          }
        }
        if (!n) continue;
        for (let y = cy; y < cy + 256; y++) {
          for (let x = cx; x < cx + 256; x++) {
            const i = (y * W + x) * 4;
            const a = data[i + 3] / 255;
            data[i] = data[i] * a + (r / n) * (1 - a);
            data[i + 1] = data[i + 1] * a + (g / n) * (1 - a);
            data[i + 2] = data[i + 2] * a + (b / n) * (1 - a);
            // Sharpen the alpha a little: fewer half-transparent fringes.
            data[i + 3] = Math.max(0, Math.min(255, (data[i + 3] - 40) * 1.4));
          }
        }
      }
    }
  } catch {
    data = new Uint8Array(W * H * 4).fill(160);
  }
  const tex = new RawTexture(data, W, H, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  tex.name = "vegetationAtlas";
  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 4;
  return tex;
}

// ------------------------------------------------------------------ Geometry
class PlantBuilder {
  private p: number[] = [];
  private n: number[] = [];
  private uv: number[] = [];
  private c: number[] = [];
  private idx: number[] = [];

  private vert(p: Vector3, n: Vector3, u: number, v: number, col: Rgb): number {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.c.push(col[0], col[1], col[2], 1);
    return this.p.length / 3 - 1;
  }

  /** A tapered tube along a path (trunks and branches). */
  tube(path: Vector3[], r0: number, r1: number, sides: number, tint: Rgb): void {
    const lens = [0];
    for (let i = 1; i < path.length; i++) lens.push(lens[i - 1] + Vector3.Distance(path[i], path[i - 1]));
    const total = lens[lens.length - 1] || 1;
    let normal: Vector3 | null = null;
    const base = this.p.length / 3;
    for (let i = 0; i < path.length; i++) {
      const t = path[Math.min(path.length - 1, i + 1)].subtract(path[Math.max(0, i - 1)]).normalize();
      if (!normal) normal = Vector3.Cross(t, Math.abs(t.y) < 0.9 ? Vector3.Up() : Vector3.Right()).normalize();
      else normal = normal.subtract(t.scale(Vector3.Dot(normal, t))).normalize();
      const bin = Vector3.Cross(t, normal);
      const f = lens[i] / total;
      const rad = r0 + (r1 - r0) * f;
      // Darker towards the ground (ambient occlusion).
      const ao = 0.75 + 0.25 * Math.min(1, path[i].y / 3);
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const d = normal.scale(Math.cos(a)).add(bin.scale(Math.sin(a)));
        this.vert(path[i].add(d.scale(rad)), d, R.bark.u0 + (j / sides) * (R.bark.u1 - R.bark.u0), R.bark.v0 + (R.bark.v1 - R.bark.v0) * Math.min(1, lens[i] / 6), [tint[0] * ao, tint[1] * ao, tint[2] * ao]);
      }
    }
    const cols = sides + 1;
    for (let i = 0; i < path.length - 1; i++) {
      for (let j = 0; j < sides; j++) {
        const a = base + i * cols + j;
        this.idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
      }
    }
  }

  /** A leaf card: centre, half-extent vectors, atlas region, bent-normal function and tint. */
  card(c: Vector3, ax: Vector3, ay: Vector3, r: Rect, normal: (p: Vector3) => Vector3, tint: (p: Vector3) => Rgb): void {
    const corners: [number, number, number, number][] = [
      [-1, -1, r.u0, r.v0],
      [1, -1, r.u1, r.v0],
      [1, 1, r.u1, r.v1],
      [-1, 1, r.u0, r.v1],
    ];
    const base = this.p.length / 3;
    for (const [sx, sy, u, v] of corners) {
      const p = c.add(ax.scale(sx)).add(ay.scale(sy));
      this.vert(p, normal(p), u, v, tint(p));
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** A bent strip of cards along a centre line (u runs along it), e.g. a palm frond. */
  ribbon(center: Vector3[], side: Vector3[], r: Rect, normal: (p: Vector3) => Vector3, tint: (p: Vector3) => Rgb): void {
    const base = this.p.length / 3;
    const n = center.length;
    for (let i = 0; i < n; i++) {
      const u = r.u0 + ((r.u1 - r.u0) * i) / (n - 1);
      for (const [k, v] of [
        [-1, r.v0],
        [1, r.v1],
      ] as const) {
        const p = center[i].add(side[i].scale(k));
        this.vert(p, normal(p), u, v, tint(p));
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  build(name: string, scene: Scene): Mesh {
    const vd = new VertexData();
    vd.positions = this.p;
    vd.normals = this.n;
    vd.uvs = this.uv;
    vd.colors = this.c;
    vd.indices = this.idx;
    const mesh = new Mesh(name, scene);
    vd.applyToMesh(mesh);
    return mesh;
  }
}

/** Two perpendicular in-plane half-axes for a card facing `n`, rotated by a random angle. */
function cardAxes(n: Vector3, w: number, h: number, rnd: () => number): [Vector3, Vector3] {
  const ref = Math.abs(n.y) < 0.95 ? Vector3.Up() : Vector3.Right();
  const a = Vector3.Cross(n, ref).normalize();
  const b = Vector3.Cross(n, a).normalize();
  const ang = rnd() * Math.PI * 2;
  const u = a.scale(Math.cos(ang)).add(b.scale(Math.sin(ang)));
  const v = Vector3.Cross(n, u).normalize();
  return [u.scale(w / 2), v.scale(h / 2)];
}

function randomUnit(rnd: () => number): Vector3 {
  const z = rnd() * 2 - 1;
  const a = rnd() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  return new Vector3(s * Math.cos(a), z, s * Math.sin(a));
}

/** Normal pointing away from an ellipsoidal crown centre. */
function crownNormal(center: Vector3, radii: Vector3, upBias = 0.15) {
  return (p: Vector3) => new Vector3((p.x - center.x) / radii.x, (p.y - center.y) / radii.y + upBias, (p.z - center.z) / radii.z).normalize();
}

function leafTint(rnd: () => number, base: Rgb, ao: (p: Vector3) => number) {
  return (p: Vector3): Rgb => {
    const k = ao(p) * (0.9 + rnd() * 0.2);
    return [base[0] * k, base[1] * k, base[2] * k];
  };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** A branch path from a start point heading in a direction, curving upward. */
function branchPath(start: Vector3, dir: Vector3, length: number, rise: number, rnd: () => number, segs = 4): Vector3[] {
  const pts = [start.clone()];
  let p = start.clone();
  let d = dir.normalize();
  for (let i = 1; i <= segs; i++) {
    d = d.add(new Vector3((rnd() - 0.5) * 0.35, rise / segs, (rnd() - 0.5) * 0.35)).normalize();
    p = p.add(d.scale(length / segs));
    pts.push(p.clone());
  }
  return pts;
}

// ------------------------------------------------------------------ Species
/** Italian stone pine: tall bare trunk, a few big limbs, a flat umbrella crown. */
function stonePine(scene: Scene, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const bark: Rgb = [0.62, 0.45, 0.36];
  const lean = new Vector3(0.5 + rnd() * 0.4, 0, (rnd() - 0.5) * 0.4);
  const trunk: Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const f = i / 6;
    trunk.push(new Vector3(lean.x * f ** 1.4 + Math.sin(f * 5) * 0.08, -0.3 + f * 6.2, lean.z * f ** 1.4));
  }
  b.tube(trunk, 0.3, 0.17, 8, bark);
  const top = trunk[trunk.length - 1];
  const crownY = 8.1;
  const crownR = 4.4;
  const center = new Vector3(top.x, crownY, top.z);
  const limbs = 5;
  for (let k = 0; k < limbs; k++) {
    const a = (k / limbs) * Math.PI * 2 + rnd() * 0.6;
    const start = trunk[4 + (k % 2)].clone();
    const out = 2.2 + rnd() * 1.4;
    const path = branchPath(start, new Vector3(Math.cos(a), 1.1, Math.sin(a)), Math.hypot(out, crownY - start.y - 0.3), -0.25, rnd, 4);
    b.tube(path, 0.13, 0.04, 5, bark);
    // Twigs into the crown
    const mid = path[2];
    for (let t = 0; t < 2; t++) {
      const ta = a + (t ? 0.7 : -0.7);
      b.tube(branchPath(mid, new Vector3(Math.cos(ta), 0.7, Math.sin(ta)), 1.8, -0.1, rnd, 2), 0.05, 0.02, 4, bark);
    }
  }
  const normal = crownNormal(new Vector3(center.x, crownY - 1.1, center.z), new Vector3(crownR, 1.6, crownR), 0.2);
  const tint = leafTint(rnd, [1, 1, 1], (p) => 0.45 + 0.55 * clamp01((p.y - (crownY - 1)) / 2) * (0.6 + 0.4 * clamp01(Math.hypot(p.x - center.x, p.z - center.z) / crownR)));
  const N = 130;
  for (let k = 0; k < N; k++) {
    const a = rnd() * Math.PI * 2;
    const r = crownR * Math.sqrt(rnd()) * (0.85 + 0.15 * Math.sin(a * 3 + seed));
    const f = r / crownR;
    const topY = crownY + 0.9 * Math.sqrt(Math.max(0, 1 - f * f)) - 0.2;
    const layer = rnd();
    const y = layer < 0.2 ? crownY - 0.75 : topY - layer * 0.9;
    const pos = new Vector3(center.x + Math.cos(a) * r, y, center.z + Math.sin(a) * r);
    let n = new Vector3(Math.cos(a) * f * 0.8, 1, Math.sin(a) * f * 0.8).add(randomUnit(rnd).scale(0.6)).normalize();
    if (layer < 0.2) n = new Vector3(n.x, -Math.abs(n.y), n.z);
    const s = 1.7 + rnd() * 0.8;
    const [ax, ay] = cardAxes(n, s, s, rnd);
    b.card(pos, ax, ay, R.pine, normal, tint);
  }
  return b.build("stonePine", scene);
}

/** Mediterranean cypress: a dense dark flame-shaped column. */
function cypress(scene: Scene, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const height = 11.5;
  const rMax = 1.05;
  b.tube([new Vector3(0, -0.3, 0), new Vector3(0, 1.5, 0), new Vector3(0.05, 6, 0)], 0.2, 0.08, 5, [0.55, 0.42, 0.33]);
  const radius = (f: number) => rMax * Math.pow(1 - f, 0.7) * Math.min(1, 0.55 + f * 4);
  const normal = (p: Vector3) => {
    const f = clamp01((p.y - 0.8) / height);
    return new Vector3(p.x, (0.25 + f * 0.6) * Math.hypot(p.x, p.z) + 0.15, p.z).normalize();
  };
  const tint = leafTint(rnd, [1, 1, 1], (p) => {
    const f = clamp01((p.y - 0.8) / height);
    const rr = Math.hypot(p.x, p.z) / Math.max(0.2, radius(f));
    return (0.55 + 0.45 * clamp01(rr)) * (0.75 + 0.25 * f);
  });
  const N = 120;
  for (let k = 0; k < N; k++) {
    const f = Math.pow(rnd(), 1.15);
    const y = 0.8 + f * height;
    const a = rnd() * Math.PI * 2;
    const r = radius(f) * (0.45 + 0.55 * Math.sqrt(rnd()));
    const pos = new Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    const yaw = a + (rnd() - 0.5) * 1.2;
    const n = new Vector3(Math.cos(yaw), (rnd() - 0.3) * 0.5, Math.sin(yaw)).normalize();
    const w = 0.9 + rnd() * 0.5 + radius(f) * 0.3;
    const h = 1.5 + rnd() * 0.8;
    const side = Vector3.Cross(Vector3.Up(), n).normalize();
    const up = Vector3.Cross(n, side).normalize();
    const tilt = (rnd() - 0.5) * 0.5;
    const ax = side.scale(Math.cos(tilt)).add(up.scale(Math.sin(tilt))).scale(w / 2);
    const ay = up.scale(Math.cos(tilt)).subtract(side.scale(Math.sin(tilt))).scale(h / 2);
    b.card(pos, ax, ay, R.cypress, normal, tint);
  }
  return b.build("cypress", scene);
}

/** Olive: a short twisted trunk splitting into leaning stems, airy silvery crown. */
function olive(scene: Scene, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const bark: Rgb = [0.6, 0.56, 0.5];
  const base = [new Vector3(0, -0.3, 0), new Vector3(0.08, 0.4, 0.05), new Vector3(-0.05, 0.9, 0.08)];
  b.tube(base, 0.36, 0.26, 7, bark);
  const clumps: Vector3[] = [];
  const stems = 3;
  for (let k = 0; k < stems; k++) {
    const a = (k / stems) * Math.PI * 2 + rnd() * 0.8;
    const path = branchPath(base[2], new Vector3(Math.cos(a) * 0.8, 1, Math.sin(a) * 0.8), 2.3 + rnd() * 0.6, 0.15, rnd, 4);
    b.tube(path, 0.18, 0.06, 6, bark);
    clumps.push(path[path.length - 1].add(new Vector3(0, 0.4, 0)));
    const twig = branchPath(path[2], new Vector3(Math.cos(a + 1), 0.6, Math.sin(a + 1)), 1.2, 0.1, rnd, 2);
    b.tube(twig, 0.06, 0.025, 4, bark);
    clumps.push(twig[twig.length - 1].add(new Vector3(0, 0.3, 0)));
  }
  clumps.push(new Vector3(0, 3.6, 0));
  const center = new Vector3(0, 2.9, 0);
  const crownN = crownNormal(center, new Vector3(2.3, 1.4, 2.3), 0.25);
  const tint = leafTint(rnd, [1, 1, 1], (p) => 0.5 + 0.5 * clamp01((p.y - 1.6) / 2.4));
  for (const c of clumps) {
    const cr = 0.95 + rnd() * 0.35;
    for (let k = 0; k < 17; k++) {
      const pos = c.add(randomUnit(rnd).multiplyByFloats(cr, cr * 0.75, cr).scale(Math.sqrt(rnd())));
      const s = 1.1 + rnd() * 0.5;
      const [ax, ay] = cardAxes(randomUnit(rnd), s, s, rnd);
      b.card(pos, ax, ay, R.olive, crownN, tint);
    }
  }
  return b.build("olive", scene);
}

/** Low rounded shrub (lentisk/myrtle), or an oleander with flowers. */
function shrub(scene: Scene, seed: number, flowering: boolean): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const height = flowering ? 1.5 : 1.0;
  const rad = flowering ? 1.2 : 1.3;
  const center = new Vector3(0, height * 0.45, 0);
  const normal = crownNormal(new Vector3(0, 0, 0), new Vector3(rad, height, rad), 0.3);
  const tint = leafTint(rnd, [1, 1, 1], (p) => 0.5 + 0.5 * clamp01(p.y / height));
  const N = flowering ? 30 : 26;
  for (let k = 0; k < N; k++) {
    const d = randomUnit(rnd);
    d.y = Math.abs(d.y);
    const pos = center.add(d.multiplyByFloats(rad * 0.75, height * 0.55, rad * 0.75).scale(Math.sqrt(rnd())));
    const s = 0.9 + rnd() * 0.5;
    const [ax, ay] = cardAxes(randomUnit(rnd), s, s, rnd);
    b.card(pos, ax, ay, flowering ? R.flower : R.bush, normal, tint);
  }
  return b.build(flowering ? "oleander" : "shrub", scene);
}

/** Silver fir: a straight trunk with whorls of drooping branch sprays forming a cone. */
function fir(scene: Scene, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const height = 15;
  b.tube([new Vector3(0, -0.3, 0), new Vector3(0, 5, 0), new Vector3(0, height, 0)], 0.32, 0.04, 6, [0.5, 0.4, 0.34]);
  const normal = (p: Vector3) => new Vector3(p.x, 0.6 * Math.hypot(p.x, p.z) + 0.25, p.z).normalize();
  const tint = leafTint(rnd, [1, 1, 1], (p) => 0.55 + 0.45 * clamp01(Math.hypot(p.x, p.z) / 2.2) * (0.7 + 0.3 * p.y / height));
  for (let y = 1.4; y < height - 0.4; y += 0.6) {
    const f = (y - 1.6) / (height - 2);
    const len = 0.5 + 3.1 * (1 - f) ** 1.1;
    const count = f > 0.85 ? 4 : 8;
    const a0 = rnd() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
      const a = a0 + (k / count) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
      const dir = new Vector3(Math.cos(a), -0.25 - rnd() * 0.15, Math.sin(a)).normalize();
      const side = new Vector3(-Math.sin(a), 0, Math.cos(a));
      const w = len * 0.6 + 0.4;
      const c = new Vector3(0, y, 0).add(dir.scale(len / 2));
      b.card(c, dir.scale(len / 2), side.scale(w / 2), R.fir, normal, tint);
    }
  }
  // Leader at the top.
  b.card(new Vector3(0, height - 0.2, 0), new Vector3(0, 0.6, 0), new Vector3(0.35, 0, 0), R.fir, normal, tint);
  return b.build("fir", scene);
}

/** Date palm: a gently curved ringed trunk and a crown of arching fronds. */
function palm(scene: Scene, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const b = new PlantBuilder();
  const height = 9;
  const bend = new Vector3(0.9, 0, 0.3);
  const trunk: Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const f = i / 8;
    trunk.push(new Vector3(bend.x * f * f, -0.3 + f * height, bend.z * f * f));
  }
  b.tube(trunk, 0.26, 0.2, 7, [0.62, 0.54, 0.42]);
  const top = trunk[trunk.length - 1];
  const normal = crownNormal(top.add(new Vector3(0, -0.8, 0)), new Vector3(3, 1.6, 3), 0.3);
  const tint = leafTint(rnd, [1, 1, 1], (p) => 0.6 + 0.4 * clamp01((p.y - (top.y - 2.5)) / 3));
  const fronds = 16;
  for (let k = 0; k < fronds; k++) {
    const a = (k / fronds) * Math.PI * 2 + rnd() * 0.3;
    const up = k % 3 === 0 ? 0.9 : 0.35 + rnd() * 0.3;
    const len = 3.2 + rnd() * 0.8;
    const dir = new Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new Vector3(-Math.sin(a), 0, Math.cos(a));
    const center: Vector3[] = [];
    const sides: Vector3[] = [];
    const segs = 5;
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      // Rises, then arches over and droops.
      const p = top.add(dir.scale(f * len)).add(new Vector3(0, up * f * len - 1.6 * f * f * len * 0.5, 0));
      center.push(p);
      sides.push(side.scale(0.55 + 0.25 * Math.sin(f * Math.PI)).add(new Vector3(0, -0.15 * f, 0)));
    }
    b.ribbon(center, sides, R.palm, normal, tint);
  }
  return b.build("palm", scene);
}

/** Grass tuft: three crossed vertical cards. */
function grassTuft(scene: Scene, tint: Rgb): Mesh {
  const b = new PlantBuilder();
  const up = () => new Vector3(0, 1, 0);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const ax = new Vector3(Math.cos(a), 0, Math.sin(a)).scale(0.5);
    const ay = new Vector3(0, 0.32, 0);
    // The atlas cell's top edge (v0) is the blade base: put it at the ground.
    b.card(new Vector3(0, 0.3, 0), ax, ay, R.grass, up, (p) => {
      const k2 = 0.7 + 0.3 * clamp01(p.y / 0.6);
      return [tint[0] * k2, tint[1] * k2, tint[2] * k2];
    });
  }
  return b.build("grass", scene);
}

export type SpeciesId = "pine" | "cypress" | "olive" | "shrub" | "oleander" | "grass" | "fir" | "palm";

export interface VegetationKit {
  material: PBRMaterial;
  meshes: Partial<Record<SpeciesId, Mesh>>;
}

/**
 * Builds the shared atlas, material and one mesh per requested species.
 * `dryness` 0..1 bleaches shrubs and grass toward straw colours.
 */
export function createVegetation(scene: Scene, species: SpeciesId[], grassColor: Rgb, dryness = 0): VegetationKit {
  const atlas = buildAtlas(scene);
  const material = new PBRMaterial("vegetation", scene);
  material.albedoTexture = atlas;
  material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  material.alphaCutOff = 0.45;
  material.backFaceCulling = false;
  material.twoSidedLighting = false;
  material.metallic = 0;
  material.roughness = 0.85;
  material.environmentIntensity = 0.7;
  // Grass vertex tint: match the terrain's grass colour (texture average ≈ 0.48, 0.52, 0.29).
  const gt: Rgb = [Math.min(1.4, grassColor[0] / 0.48 + 0.1), Math.min(1.4, grassColor[1] / 0.52 + 0.1), Math.min(1.4, grassColor[2] / 0.29 + 0.1)];
  const dry = (m: Mesh): Mesh => {
    if (dryness <= 0) return m;
    const c = m.getVerticesData("color")!;
    for (let i = 0; i < c.length; i += 4) {
      c[i] *= 1 + 0.55 * dryness;
      c[i + 1] *= 1 + 0.2 * dryness;
      c[i + 2] *= 1 - 0.1 * dryness;
    }
    m.setVerticesData("color", c);
    return m;
  };
  const makers: Record<SpeciesId, () => Mesh> = {
    pine: () => stonePine(scene, 11),
    cypress: () => cypress(scene, 23),
    olive: () => olive(scene, 37),
    shrub: () => dry(shrub(scene, 41, false)),
    oleander: () => shrub(scene, 53, true),
    grass: () => grassTuft(scene, gt),
    fir: () => fir(scene, 61),
    palm: () => palm(scene, 71),
  };
  const meshes: Partial<Record<SpeciesId, Mesh>> = {};
  for (const id of species) {
    const m = makers[id]();
    m.material = material;
    meshes[id] = m;
  }
  return { material, meshes };
}
