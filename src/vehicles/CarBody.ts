import { Mesh, Scene, Vector3, VertexData } from "@babylonjs/core";
import type { CarDef } from "./CarDefinitions";
import { smoothCurve } from "../core/MathUtil";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Points of the right half of a body cross-section, bottom centre → top centre. */
export const SECTION_POINTS = 16;
/** Index meaning in a body section (right half). */
export const SEC = {
  bottomCenter: 0,
  wellInner: 1,
  wellTop: 2,
  sill: 3,
  sideLow: 4,
  sideTop: 8,
  topEdge: 11,
  topCenter: 15,
} as const;

/** An opening in the top of the body: stations it runs between, and the height of its floor above the ground (m) */
export interface Opening {
  t0: number;
  t1: number;
  floor: number;
}

/** The cockpit of a car without a roof: seat backs (z, front row first) and the roll hoop behind the last ones */
export interface Cockpit extends Opening {
  backs: number[];
  hoopZ: number;
}

/** Openings reach this far out (fraction of the top's half width) */
export const OPENING_U = 0.86;

/** Is there room for a pickup bed behind the cabin? (Half a metre or more.) */
export const hasBedRoom = (b: CarDef["body"]): boolean => b.cabin.start * b.length > 0.72;

interface P2 {
  x: number;
  /** Height above the ground (m) */
  h: number;
}

/**
 * The shape of a car body as smooth functions of t (0 = rear bumper,
 * 1 = front bumper). Cross-sections have a sill, wheel wells, sides with
 * tumblehome, rounded shoulders and a top surface with raised front fenders.
 * Wheel arches are real openings: over the wheels the side panel starts at
 * the arch line instead of the sill.
 */
export class BodyFrame {
  readonly length: number;
  /** Local y of the ground (the car's origin is its centre of gravity) */
  readonly groundY: number;
  readonly zMid: number;
  readonly tFront: number;
  readonly tRear: number;
  /** Arch radius (m) */
  readonly archR: number;
  /** Stations of every axle with a wheel opening (front, rear and the trucks' extra axles) */
  readonly axleTs: number[];
  readonly top: (t: number) => number;
  private readonly plan: (t: number) => number;
  /** Arc-length based texture coordinate of each section point at mid-car (right half 0..0.5). */
  readonly vRight: number[];
  /** Arc length of the right half of the mid-car section (m). */
  readonly halfPerimeter: number;
  /** Open pickup bed and roofless cockpit, if the car has them */
  readonly bed: Opening | null;
  readonly cockpit: Cockpit | null;
  /** Where the outermost column of the top surface runs: at the rim of the openings, when there are any */
  private readonly topU: number;

  constructor(readonly def: CarDef) {
    const b = def.body;
    this.length = b.length;
    this.groundY = -def.cogHeight;
    const frontAxleZ = def.wheelbase * (1 - def.frontWeight);
    const rearAxleZ = -def.wheelbase * def.frontWeight;
    this.zMid = (frontAxleZ + rearAxleZ) / 2;
    this.tFront = this.tAtZ(frontAxleZ);
    this.tRear = this.tAtZ(rearAxleZ);
    this.archR = def.wheelRadius + 0.07;
    this.axleTs = [this.tFront, this.tRear, ...(b.extraAxles ?? []).map((z) => this.tAtZ(z))];
    this.top = smoothCurve(b.top);
    this.plan = smoothCurve(b.plan);
    this.topU = def.kit?.bed || b.cabin.open ? OPENING_U : 0.72;
    // Texture v from arc length at mid-car, so stickers keep their proportions.
    const ref = this.section(0.5);
    const cum = [0];
    for (let i = 1; i < ref.length; i++) cum.push(cum[i - 1] + Math.hypot(ref[i].x - ref[i - 1].x, ref[i].h - ref[i - 1].h));
    this.halfPerimeter = cum[cum.length - 1];
    this.vRight = cum.map((c) => (0.5 * c) / cum[cum.length - 1]);
    this.bed = this.bedOpening();
    this.cockpit = this.cockpitOpening();
  }

  /** The highest underside and the lowest top between two stations. */
  private range(t0: number, t1: number): { bottom: number; top: number } {
    let bottom = 0;
    let top = 9;
    for (let i = 0; i <= 12; i++) {
      const t = lerp(t0, t1, i / 12);
      bottom = Math.max(bottom, this.bottom(t));
      top = Math.min(top, this.top(t));
    }
    return { bottom, top };
  }

  private bedOpening(): Opening | null {
    const b = this.def.body;
    if (!this.def.kit?.bed || !hasBedRoom(b)) return null;
    // A wing on posts stands on the strip behind the bed.
    const posts = b.wing === "gt" || b.wing === "double" || b.wing === "tower";
    const t0 = (posts ? 0.36 : 0.12) / b.length;
    const t1 = b.cabin.start - 0.06 / b.length;
    const { bottom, top } = this.range(t0, t1);
    return { t0, t1, floor: Math.max(bottom + 0.05, top - 0.46) };
  }

  private cockpitOpening(): Cockpit | null {
    const c = this.def.body.cabin;
    if (!c.open) return null;
    // The front seats stand half a metre behind the top of the windshield;
    // more rows follow while there is room before the hoops.
    const backs = [this.zAt(c.roofEnd) - 0.5];
    const last = () => backs[backs.length - 1];
    if (c.open !== "speedster") while (backs.length < 3 && last() - 0.85 > this.zAt(c.roofStart)) backs.push(last() - 0.85);
    const t0 = Math.max(0.03, this.tAtZ(last() - 0.22));
    const t1 = c.end - 0.1 / this.length;
    const { bottom, top } = this.range(t0, t1);
    return { t0, t1, floor: Math.max(bottom + 0.05, top - 0.6), backs, hoopZ: Math.min(this.zAt(c.roofStart), last() - 0.1) };
  }

  zAt(t: number): number {
    return this.zMid - this.length / 2 + t * this.length;
  }

  tAtZ(z: number): number {
    return (z - this.zMid + this.length / 2) / this.length;
  }

  /** Bell-shaped bump around each axle (1 at the axle). */
  private axleBump(t: number, width: number, rearWeight = 1): number {
    const f = Math.exp(-(((t - this.tFront) / width) ** 2));
    const r = Math.exp(-(((t - this.tRear) / width) ** 2));
    return Math.max(f, r * rearWeight);
  }

  halfWidth(t: number): number {
    const b = this.def.body;
    return (b.width / 2) * this.plan(t) * (1 + b.flare * this.axleBump(t, (this.archR * 1.6) / this.length));
  }

  bottom(t: number): number {
    const r = this.def.body.rideHeight;
    return r + 0.1 * smooth(0.07, 0, t) + 0.1 * smooth(0.91, 1, t);
  }

  /** Extra height of the fender tops (m). */
  fender(t: number): number {
    return this.def.body.fenderRise * this.axleBump(t, (this.archR * 2.2) / this.length, this.def.body.fenderRear ?? 0.7);
  }

  /** Height of the top of a wheel opening at t, or -1 when t is not over a wheel. */
  arch(t: number): number {
    const z = this.zAt(t);
    let best = -1;
    for (const tz of this.axleTs) {
      const dz = z - this.zAt(tz);
      if (Math.abs(dz) < this.archR) best = Math.max(best, this.def.wheelRadius + Math.sqrt(this.archR ** 2 - dz * dz));
    }
    return best;
  }

  /** Stations where the arch openings start and end (to place extra rings there). */
  archEdges(): number[] {
    const r = this.archR / this.length;
    return this.axleTs.flatMap((t) => [t - r, t + r]);
  }

  /** Top surface height at lateral fraction u (0 centre .. 1 top edge). */
  topAt(t: number, u: number): number {
    return this.top(t) - 0.035 * u * u + this.fender(t) * smooth(0.45, 0.95, u);
  }

  /** x of the top edge (where the shoulder rounding ends). */
  edgeX(t: number): number {
    const w = this.halfWidth(t);
    return w * (1 - this.def.body.tumblehome) - Math.min(0.12, w * 0.15);
  }

  /** x of the inner wall of the wheel wells. */
  wellX(t: number): number {
    return Math.min(this.halfWidth(t) * 0.88, this.def.track / 2 - this.def.wheelWidth / 2 - 0.04);
  }

  /** How far the lower sides are pulled in at t (0..1 of the car's tuck): only between the wheels. */
  private waist(t: number): number {
    const r = this.archR / this.length;
    return smooth(this.tRear + r, this.tRear + r + 0.07, t) * (1 - smooth(this.tFront - r - 0.07, this.tFront - r, t));
  }

  section(t: number): P2[] {
    const b = this.def.body;
    const w = this.halfWidth(t);
    const yb = this.bottom(t);
    const xSideTop = w * (1 - b.tumblehome);
    const rc = Math.min(0.12, w * 0.15);
    const edgeX = xSideTop - rc;
    const edgeH = this.topAt(t, 1);
    const sideTopH = edgeH - 0.075;
    let yA = Math.max(yb, this.arch(t));
    yA = Math.min(yA, sideTopH - 0.04);
    const wellX = this.wellX(t);
    const pts: P2[] = [
      { x: 0, h: yb },
      { x: wellX, h: yb },
      { x: wellX, h: yA },
      { x: w * 0.965, h: yA },
    ];
    // Sides: from just above the sill/arch up to the shoulder, leaning inward.
    const low = yA + 0.045;
    for (let k = 0; k <= 4; k++) {
      const f = k / 4;
      pts.push({ x: w * (0.992 + 0.008 * Math.sin(f * Math.PI)) * (1 - b.tumblehome * f * f), h: lerp(low, sideTopH, f) });
    }
    if (b.tuck) {
      // Sill and lower side move in; the upper side hangs over them.
      const tuck = b.tuck * this.waist(t);
      [1, 1, 0.95, 0.7, 0.12].forEach((k, i) => (pts[3 + i].x *= 1 - tuck * k));
    }
    // Rounded shoulder (quarter ellipse) to the top edge.
    for (const a of [30, 60, 90]) {
      const r = (a * Math.PI) / 180;
      pts.push({ x: edgeX + rc * Math.cos(r), h: sideTopH + (edgeH - sideTopH) * Math.sin(r) });
    }
    // Top surface across to the centre.
    for (const u of [this.topU, 0.45, 0.2, 0]) pts.push({ x: edgeX * u, h: this.topAt(t, u) });
    return pts;
  }

  /** Point on the right half of the body at station t and (fractional) section index s. */
  surface(t: number, s: number): Vector3 {
    const sec = this.section(t);
    const i = Math.max(0, Math.min(SECTION_POINTS - 2, Math.floor(s)));
    const f = s - i;
    const a = sec[i];
    const c = sec[i + 1];
    return new Vector3(lerp(a.x, c.x, f), this.groundY + lerp(a.h, c.h, f), this.zAt(t));
  }
}

function finishMesh(name: string, scene: Scene, positions: number[], uvs: number[], indices: number[], outwardRef?: { index: number; dir: Vector3 }): Mesh {
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  // Make sure the faces point outward (Babylon front faces): flip if needed.
  if (outwardRef) {
    const n = new Vector3(normals[outwardRef.index * 3], normals[outwardRef.index * 3 + 1], normals[outwardRef.index * 3 + 2]);
    if (Vector3.Dot(n, outwardRef.dir) < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const tmp = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = tmp;
      }
      for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];
    }
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/** Builds a grid mesh from rings of points (each ring the same length). */
function gridMesh(name: string, scene: Scene, rings: Vector3[][], us: number[], vs: number[], outward: { ring: number; col: number; dir: Vector3 }, hole?: (row: number, col: number) => boolean): Mesh {
  const cols = rings[0].length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  rings.forEach((ring, r) => {
    ring.forEach((p, c) => {
      positions.push(p.x, p.y, p.z);
      uvs.push(us[r], vs[c]);
    });
  });
  for (let r = 0; r < rings.length - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      if (hole?.(r, c)) continue;
      const a = r * cols + c;
      const d = a + cols;
      indices.push(a, d, a + 1, a + 1, d, d + 1);
    }
  }
  return finishMesh(name, scene, positions, uvs, indices, { index: outward.ring * cols + outward.col, dir: outward.dir });
}

/** Full closed loop (right half then the mirrored left half) of a section. */
function loop(frame: BodyFrame, sec: P2[], z: number, scaleX = 1, squashTo = -1, squash = 1): Vector3[] {
  const pts: Vector3[] = [];
  const h = (p: P2) => (squashTo < 0 ? p.h : squashTo + (p.h - squashTo) * squash);
  for (let i = 0; i < sec.length; i++) pts.push(new Vector3(sec[i].x * scaleX, frame.groundY + h(sec[i]), z));
  for (let i = sec.length - 2; i >= 0; i--) pts.push(new Vector3(-sec[i].x * scaleX, frame.groundY + h(sec[i]), z));
  return pts;
}

/** The painted body shell (u = t along the car, v around the section). */
export function buildBodyMesh(scene: Scene, frame: BodyFrame, name: string): Mesh {
  // Stations: uniform, denser at the ends, plus rings right at the arch edges
  // so the openings have crisp vertical edges.
  const ts = new Set<number>();
  for (let i = 0; i <= 96; i++) ts.add(i / 96);
  for (const t of [0.004, 0.008, 0.015, 0.025, 0.975, 0.985, 0.992, 0.996]) ts.add(t);
  for (const e of frame.archEdges()) {
    ts.add(e - 0.0012);
    ts.add(e + 0.0012);
  }
  const openings = [frame.bed, frame.cockpit].filter((o) => o !== null);
  for (const o of openings) for (const t of [o.t0, o.t1]) ts.add(t);
  const stations = [...ts].filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b);

  const rings: Vector3[][] = [];
  const us: number[] = [];
  // Rear cap: closes the tail with a slightly rounded flat face.
  const rear = frame.section(0);
  const midRear = (frame.bottom(0) + frame.top(0)) / 2;
  rings.push(loop(frame, rear, frame.zAt(0) - 0.03, 0, midRear, 0.9));
  us.push(0);
  rings.push(loop(frame, rear, frame.zAt(0) - 0.018, 0.8, midRear, 0.97));
  us.push(0);
  for (const t of stations) {
    rings.push(loop(frame, frame.section(t), frame.zAt(t)));
    us.push(t);
  }
  const front = frame.section(1);
  const midFront = (frame.bottom(1) + frame.top(1)) / 2;
  rings.push(loop(frame, front, frame.zAt(1) + 0.018, 0.8, midFront, 0.97));
  us.push(1);
  rings.push(loop(frame, front, frame.zAt(1) + 0.03, 0, midFront, 0.9));
  us.push(1);

  const vs = [...frame.vRight, ...frame.vRight.slice(0, -1).reverse().map((v) => 1 - v)];
  const at = openings.length ? 0.9 : 0.5; // (the hood is never open)
  const mid = rings.findIndex((_, i) => us[i] >= at);
  // Between the rims of the top surface (see topU) the openings are left out.
  const rim = SEC.topEdge + 1;
  const hole = (r: number, c: number) => c >= rim && c < 2 * SEC.topCenter - rim && openings.some((o) => us[r] >= o.t0 - 1e-6 && us[r + 1] <= o.t1 + 1e-6);
  return gridMesh(name, scene, rings, us, vs, { ring: mid, col: SEC.topCenter, dir: new Vector3(0, 1, 0) }, openings.length ? hole : undefined);
}

/**
 * The glass house: windshield, side windows, rear window and roof as one
 * shell (the cabin texture paints the roof and pillars over the glass).
 */
export function buildCabinMesh(scene: Scene, frame: BodyFrame, name: string): { mesh: Mesh; vRight: number[] } {
  const c = frame.def.body.cabin;
  const steps = 40;
  const rings: Vector3[][] = [];
  const us: number[] = [];
  let vRight: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = lerp(c.start, c.end, u);
    // 0 at the bottom of the windshield / rear window, 1 on the flat roof.
    let k: number;
    if (t < c.roofStart) k = (t - c.start) / Math.max(0.01, c.roofStart - c.start);
    else if (t > c.roofEnd) k = (c.end - t) / Math.max(0.01, c.end - c.roofEnd);
    else k = 1;
    k = clamp01(k);
    k = Math.sin((k * Math.PI) / 2) ** 0.85;
    const xb = frame.edgeX(t) * c.width;
    const hb = frame.topAt(t, c.width) - 0.012;
    const ry = lerp(hb, c.roofHeight, k);
    const xr = xb * 0.74;
    const side: P2[] = [
      { x: xb, h: hb },
      { x: lerp(xb, xr, 0.22) + 0.01 * k, h: lerp(hb, ry, 0.4) },
      { x: lerp(xb, xr, 0.6), h: lerp(hb, ry, 0.8) },
      { x: xr + 0.025, h: ry - 0.03 * k },
      { x: xr * 0.72, h: ry - 0.004 * k },
      { x: xr * 0.38, h: ry + 0.012 * k },
      { x: 0, h: ry + 0.018 * k },
    ];
    if (i === Math.round(steps / 2)) {
      const cum = [0];
      for (let j = 1; j < side.length; j++) cum.push(cum[j - 1] + Math.hypot(side[j].x - side[j - 1].x, side[j].h - side[j - 1].h));
      vRight = cum.map((v) => (0.5 * v) / cum[cum.length - 1]);
    }
    rings.push(loop(frame, side, frame.zAt(t)));
    us.push(u);
  }
  const vs = [...vRight, ...vRight.slice(0, -1).reverse().map((v) => 1 - v)];
  const mesh = gridMesh(name, scene, rings, us, vs, { ring: Math.round(steps / 2), col: 6, dir: new Vector3(0, 1, 0) });
  return { mesh, vRight };
}

/**
 * A thin piece that follows the body surface (lights, vents): stations t0..t1
 * and section indices s0..s1 on one side, lifted off the paint by `lift`.
 * With `arcUV` the texture coordinates follow the arc length through the
 * middle of the patch (so a circle drawn in the texture stays round), and
 * `mesh.metadata` holds the patch size in metres: { lengthU, lengthV }.
 */
export function buildSurfacePatch(scene: Scene, frame: BodyFrame, name: string, t0: number, t1: number, s0: number, s1: number, side: 1 | -1, lift = 0.004, nt = 10, ns = 6, arcUV = false): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const eps = 0.002;
  // Arc lengths through the middle of the patch, both ways.
  const along = [0];
  const across = [0];
  if (arcUV) {
    const sm = (s0 + s1) / 2;
    const tm = (t0 + t1) / 2;
    for (let i = 1; i <= nt; i++) along.push(along[i - 1] + Vector3.Distance(frame.surface(lerp(t0, t1, i / nt), sm), frame.surface(lerp(t0, t1, (i - 1) / nt), sm)));
    for (let j = 1; j <= ns; j++) across.push(across[j - 1] + Vector3.Distance(frame.surface(tm, lerp(s0, s1, j / ns)), frame.surface(tm, lerp(s0, s1, (j - 1) / ns))));
  }
  const uAt = (i: number) => (arcUV ? along[i] / along[nt] : i / nt);
  const vAt = (j: number) => (arcUV ? across[j] / across[ns] : j / ns);
  for (let i = 0; i <= nt; i++) {
    const t = lerp(t0, t1, i / nt);
    for (let j = 0; j <= ns; j++) {
      const s = lerp(s0, s1, j / ns);
      const p = frame.surface(t, s);
      // Outward normal from the surface tangents.
      const dt = frame.surface(Math.min(1, t + eps), s).subtract(frame.surface(Math.max(0, t - eps), s));
      const ds = frame.surface(t, s + 0.05).subtract(frame.surface(t, s - 0.05));
      let n = Vector3.Cross(ds, dt).normalize();
      if (n.x < -0.2 || (Math.abs(n.x) <= 0.2 && n.y < 0)) n = n.scale(-1);
      p.addInPlace(n.scale(lift));
      positions.push(p.x * side, p.y, p.z);
      uvs.push(uAt(i), vAt(j));
    }
  }
  const cols = ns + 1;
  for (let i = 0; i < nt; i++) {
    for (let j = 0; j < ns; j++) {
      const a = i * cols + j;
      indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  }
  // Reference: the middle vertex should face away from the car's centre line.
  const mi = Math.floor(nt / 2) * cols + Math.floor(ns / 2);
  const ref = new Vector3(positions[mi * 3], positions[mi * 3 + 1] - frame.groundY - 0.4, 0).normalize();
  const mesh = finishMesh(name, scene, positions, uvs, indices, { index: mi, dir: ref });
  if (arcUV) mesh.metadata = { lengthU: along[nt], lengthV: across[ns] };
  return mesh;
}

/**
 * Where the body's front (side = 1) or rear (-1) face is at height h on the
 * centre line: the z of the outermost station that still covers that height.
 */
export function endFaceZ(frame: BodyFrame, h: number, end: 1 | -1): number {
  for (let k = 0; k <= 200; k++) {
    const t = end === 1 ? 1 - k * 0.002 : k * 0.002;
    if (frame.bottom(t) <= h && frame.topAt(t, 0) >= h) {
      const cap = k === 0 ? 0.03 : 0;
      return frame.zAt(t) + end * cap;
    }
  }
  return frame.zAt(end === 1 ? 1 : 0);
}

/** x of the body side at height h (m above the ground) at station t (right half). */
export function sideXAt(frame: BodyFrame, t: number, h: number): number {
  const sec = frame.section(t);
  for (let i = SEC.sill; i < SEC.topEdge; i++) {
    const a = sec[i];
    const c = sec[i + 1];
    if (h >= a.h && h <= c.h) return lerp(a.x, c.x, (h - a.h) / Math.max(1e-6, c.h - a.h));
  }
  return h < sec[SEC.sill].h ? sec[SEC.sill].x : sec[SEC.topEdge].x;
}

/**
 * A horizontal light that wraps around a rear corner, like a real tail lamp:
 * across the rear face from `xInner` (fraction of the half width) out to the
 * corner, then forward along the side to station `tWrap`, between heights h0
 * and h1 above the ground. u runs inner end → corner → side, v bottom → top.
 * `mesh.metadata`: { lengthU (m along the lamp), lengthV (m), corner (u of the corner) }.
 */
export function buildRearLamp(scene: Scene, frame: BodyFrame, name: string, side: 1 | -1, h0: number, h1: number, xInner: number, tWrap: number, lift = 0.006): Mesh {
  const z0 = frame.zAt(0);
  const rows = 4;
  const nCap = 10;
  const nSide = 6;
  const ring = (h: number): Vector3[] => {
    const pts: Vector3[] = [];
    const W = sideXAt(frame, 0, h);
    // Rear face (see buildBodyMesh: full section at z0, 80 % at z0 - 0.018, closed at z0 - 0.03).
    for (let i = 0; i <= nCap; i++) {
      const x = W * lerp(xInner, 1, i / nCap);
      const z = x >= 0.8 * W ? z0 - (0.018 * (W - x)) / (0.2 * W) : z0 - 0.018 - 0.012 * (1 - x / (0.8 * W));
      const corner = i === nCap ? lift * 0.7 : 0;
      pts.push(new Vector3(x + corner, h, z - (i === nCap ? lift * 0.7 : lift)));
    }
    // Wrapping forward along the side.
    for (let i = 1; i <= nSide; i++) {
      const t = (tWrap * i) / nSide;
      pts.push(new Vector3(sideXAt(frame, t, h) + lift, h, frame.zAt(t)));
    }
    return pts;
  };
  const grid: Vector3[][] = [];
  for (let r = 0; r <= rows; r++) grid.push(ring(lerp(h0, h1, r / rows)));
  // u from the arc length of the middle row, so the texture is not stretched.
  const mid = grid[rows >> 1];
  const cum = [0];
  for (let i = 1; i < mid.length; i++) cum.push(cum[i - 1] + Vector3.Distance(mid[i], mid[i - 1]));
  const total = cum[cum.length - 1];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  grid.forEach((row, r) =>
    row.forEach((p, i) => {
      positions.push(p.x * side, frame.groundY + p.y, p.z);
      uvs.push(cum[i] / total, r / rows);
    }),
  );
  const cols = mid.length;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = r * cols + i;
      indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  }
  const mesh = finishMesh(name, scene, positions, uvs, indices, { index: (rows >> 1) * cols + (nCap >> 1), dir: new Vector3(0, 0, -1) });
  mesh.metadata = { lengthU: total, lengthV: h1 - h0, corner: cum[nCap] / total };
  return mesh;
}
