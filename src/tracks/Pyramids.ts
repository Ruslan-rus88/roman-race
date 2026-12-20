import { Color3, Color4, DynamicTexture, Material, Matrix, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, Texture, TransformNode, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { fbm, mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { BuiltTerrain } from "./Terrain";
import { PYRAMID_PLATEAU, PYRAMID_SITES } from "./Terrain";
import type { Clearing } from "./Decorator";
import type { QualityPreset } from "../graphics/Quality";

/**
 * Pyramids: the scenery round the road. Great stone pyramids with golden
 * tops (one in the infield, groups out in the desert), a gate of seated
 * colossi of the pharaohs, an avenue of standing pharaohs, sphinxes lying
 * beside the road, obelisks, eagles circling high up and gliding along the
 * road, and sand blowing over the ground.
 */

export type StatueKind = "sphinx" | "colossus" | "pharaoh" | "obelisk";

export interface Statue {
  kind: StatueKind;
  x: number;
  y: number;
  z: number;
  /** Turn about the vertical (rad): the statue's front (+z) faces (sin yaw, cos yaw) */
  yaw: number;
}

export interface MonumentSites {
  statues: Statue[];
  /** Spots kept free of palms and rocks */
  clearings: Clearing[];
}

/** Half width (x) and half depth (z) of each statue's base (m). */
export const FOOTPRINT: Record<StatueKind, [number, number]> = {
  sphinx: [5, 15],
  colossus: [3.5, 5],
  pharaoh: [1.5, 1.8],
  obelisk: [1.8, 1.8],
};

const hex = (h: string) => Color3.FromHexString(h).toLinearSpace();

/**
 * Where the statues stand: a gate of colossi after the start and another
 * half way round, an avenue of pharaohs on the straightest stretch,
 * sphinxes beside the road and one in front of the great pyramid. Every
 * statue stays clear of the road and its run-off.
 */
export function pyramidSites(def: TrackDef, spline: TrackSpline, terrain: BuiltTerrain): MonumentSites {
  const S = spline.samples;
  const n = spline.count;
  const L = spline.length;
  const statues: Statue[] = [];
  const clearings: Clearing[] = PYRAMID_SITES.map((p) => ({ x: p.x, z: p.z, r: p.base * 0.75 }));
  const used: number[] = [];
  const wall = (k: number) => S[k].width / 2 + def.runoff;
  const gap = (a: number, b: number) => {
    const d = Math.abs(a - b) % n;
    return Math.min(d, n - d) * spline.spacing;
  };
  const kAt = (dist: number) => spline.indexAt(((dist % L) + L) % L);

  const fits = (kind: StatueKind, x: number, z: number, yaw: number): boolean => {
    const [hw, hd] = FOOTPRINT[kind];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd], [0, 0], [0, hd], [0, -hd]]) {
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      const near = spline.distanceToCenter(wx, wz, 60);
      if (near.index >= 0 && near.d < S[near.index].width / 2 + def.runoff + 1.2) return false;
    }
    return true;
  };
  const add = (kind: StatueKind, x: number, z: number, yaw: number): boolean => {
    if (!fits(kind, x, z, yaw)) return false;
    const [hw, hd] = FOOTPRINT[kind];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let y = terrain.heightAt(x, z);
    for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]]) y = Math.min(y, terrain.heightAt(x + lx * c + lz * s, z - lx * s + lz * c));
    statues.push({ kind, x, y: y - 0.4, z, yaw });
    clearings.push({ x, z, r: Math.hypot(hw, hd) + 3 });
    return true;
  };
  /** Beside sample k on `side`, `out` m past the barrier, facing the road, turned `turn` rad towards oncoming cars. */
  const beside = (kind: StatueKind, k: number, side: number, out: number, turn = 0): boolean => {
    const s = S[k];
    const flat = Math.hypot(s.right.x, s.right.z) || 1;
    const rx = s.right.x / flat;
    const rz = s.right.z / flat;
    const tf = Math.hypot(s.tangent.x, s.tangent.z) || 1;
    const tx = s.tangent.x / tf;
    const tz = s.tangent.z / tf;
    const lat = (wall(k) + out) * side;
    const fx = -rx * side * Math.cos(turn) - tx * Math.sin(turn);
    const fz = -rz * side * Math.cos(turn) - tz * Math.sin(turn);
    return add(kind, s.pos.x + rx * lat, s.pos.z + rz * lat, Math.atan2(fx, fz));
  };

  // ---- The gate of the colossi after the start, obelisks before and after it.
  const gates = [kAt(spline.startDist + 120), kAt(spline.startDist + L * 0.5)];
  for (const k of gates) {
    for (const side of [-1, 1]) {
      beside("colossus", k, side, 6.5);
      for (const off of [-18, 18]) beside("obelisk", kAt(S[k].dist + off), side, 3.8);
    }
    used.push(k);
  }

  // ---- The avenue of the pharaohs: the straightest 150 m away from the gates.
  const len = Math.round(150 / spline.spacing);
  let best = -1;
  let bestBend = Infinity;
  for (let k = 0; k < n; k += 5) {
    if (!spline.inRace(k, 260) || !spline.inRace(k + len, 200)) continue;
    if (used.some((u) => gap(u, k) < 120 || gap(u, k + len) < 120)) continue;
    let bend = 0;
    for (let j = 0; j <= len; j += 2) bend += Math.abs(S[(k + j) % n].curvature);
    if (bend < bestBend) {
      bestBend = bend;
      best = k;
    }
  }
  if (best >= 0) {
    const step = Math.round(18 / spline.spacing);
    for (let j = 0; j <= len; j += step) for (const side of [-1, 1]) beside("pharaoh", (best + j) % n, side, 3.6);
    for (const side of [-1, 1]) {
      beside("obelisk", (best - Math.round(12 / spline.spacing) + n) % n, side, 3.8);
      beside("obelisk", (best + len + Math.round(12 / spline.spacing)) % n, side, 3.8);
    }
    used.push(best, (best + len) % n);
  }

  // ---- Sphinxes beside the road, turned to watch the cars come.
  let side = 1;
  for (const f of [0.28, 0.66, 0.84, 0.4]) {
    let k = kAt(spline.startDist + L * f);
    for (let tries = 0; tries < 6 && used.some((u) => gap(u, k) < 80); tries++) k = (k + Math.round(30 / spline.spacing)) % n;
    if (used.some((u) => gap(u, k) < 80)) continue;
    if ([20, 28].some((out) => beside("sphinx", k, side, out, 0.5) || beside("sphinx", k, -side, out, 0.5))) used.push(k);
    side = -side;
  }

  // ---- A sphinx guarding the great pyramid, between it and the road.
  const great = PYRAMID_SITES[0];
  let nearK = 0;
  let nearD = Infinity;
  for (let k = 0; k < n; k++) {
    const d = Math.hypot(S[k].pos.x - great.x, S[k].pos.z - great.z);
    if (d < nearD) {
      nearD = d;
      nearK = k;
    }
  }
  const r = S[nearK];
  const dx = (great.x - r.pos.x) / nearD;
  const dz = (great.z - r.pos.z) / nearD;
  const out = wall(nearK) + 26;
  add("sphinx", r.pos.x + dx * out, r.pos.z + dz * out, Math.atan2(-dx, -dz));
  return { statues, clearings };
}

/** Collects coloured parts and merges them into one mesh. */
class Kit {
  readonly parts: Mesh[] = [];
  constructor(
    private readonly scene: Scene,
    private readonly seed: number,
  ) {}

  private paint(m: Mesh, c: Color3, variation: number): Mesh {
    const n = m.getTotalVertices();
    const p = m.getVerticesData(VertexBuffer.PositionKind)!;
    const rgba = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const v = 1 - variation / 2 + fbm(p[i * 3] * 0.9 + this.seed, p[i * 3 + 2] * 0.9 + p[i * 3 + 1] * 0.7, 2, this.seed) * variation;
      rgba.set([c.r * v, c.g * v, c.b * v, 1], i * 4);
    }
    m.setVerticesData(VertexBuffer.ColorKind, rgba);
    this.parts.push(m);
    return m;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, c: Color3, rx = 0, ry = 0, rz = 0, variation = 0.12): Mesh {
    const m = MeshBuilder.CreateBox("k", { width: w, height: h, depth: d }, this.scene);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.bakeCurrentTransformIntoVertices();
    return this.paint(m, c, variation);
  }

  cyl(top: number, bottom: number, h: number, x: number, y: number, z: number, c: Color3, tess = 12, rx = 0, ry = 0, sz = 1): Mesh {
    const m = MeshBuilder.CreateCylinder("k", { diameterTop: top, diameterBottom: bottom, height: h, tessellation: tess }, this.scene);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.scaling.z = sz;
    m.bakeCurrentTransformIntoVertices();
    return this.paint(m, c, 0.1);
  }

  ball(sx: number, sy: number, sz: number, x: number, y: number, z: number, c: Color3, segments = 10): Mesh {
    const m = MeshBuilder.CreateSphere("k", { diameter: 1, segments }, this.scene);
    m.scaling.set(sx, sy, sz);
    m.position.set(x, y, z);
    m.bakeCurrentTransformIntoVertices();
    return this.paint(m, c, 0.14);
  }

  /** Stripes of the royal headcloth: alternating gold and blue boxes stacked down from `top`. */
  stripes(w: number, h: number, d: number, x: number, top: number, z: number, count: number, gold: Color3, blue: Color3): void {
    for (let i = 0; i < count; i++) this.box(w, h, d, x, top - i * h, z, i % 2 ? blue : gold, 0, 0, 0, 0.06);
  }

  merge(name: string): Mesh {
    const m = Mesh.MergeMeshes(this.parts, true, true)!;
    m.name = name;
    m.isPickable = false;
    return m;
  }
}

/** Stone, paint and gold of the statues. */
const C = {
  stone: hex("#d3b17a"),
  dark: hex("#b08c5a"),
  plinth: hex("#a8875a"),
  skin: hex("#c48f58"),
  gold: hex("#e2b13c"),
  blue: hex("#24489a"),
  white: hex("#efe7d2"),
  red: hex("#a23a2a"),
  black: hex("#2a1e14"),
};

/** A sphinx lying on its plinth, facing +z, about 30 m long and 15 m high. */
function buildSphinx(scene: Scene): Mesh {
  const k = new Kit(scene, 11);
  k.box(10, 1.2, 30, 0, 0.6, 0, C.plinth);
  k.ball(7.5, 7, 19, 0, 4.6, -3, C.stone);
  k.ball(8.5, 6, 8.5, 0, 4.2, -9.5, C.stone);
  for (const x of [-3.7, 3.7]) {
    k.box(2.2, 2.4, 7, x, 2.4, -8.5, C.stone);
    k.box(2.2, 1.9, 10.5, x * 0.62, 2.15, 8.6, C.stone);
    for (const t of [-0.6, 0, 0.6]) k.box(0.6, 1.3, 0.8, x * 0.62 + t, 1.9, 14, C.dark);
  }
  k.box(6.4, 7.2, 4.5, 0, 5.4, 4.4, C.stone);
  // Tail along the right flank.
  k.box(0.6, 0.6, 9, 4.5, 1.9, -6, C.dark, 0, 0.15);
  // The head in the royal headcloth.
  k.box(4.2, 4.8, 4.2, 0, 11.4, 5.6, C.skin);
  k.box(4.8, 4.2, 2.4, 0, 11.4, 3.2, C.blue, 0, 0, 0, 0.06);
  k.box(5.2, 1.5, 5, 0, 14.2, 5.2, C.gold, 0, 0, 0, 0.06);
  for (const x of [-2.75, 2.75]) k.stripes(1, 1, 3.4, x, 13, 5, 6, C.gold, C.blue);
  for (const x of [-2.2, 2.2]) k.stripes(1.3, 1, 0.8, x, 9.6, 7.2, 3, C.gold, C.blue);
  k.box(0.6, 1.1, 0.6, 0, 14.2, 7.8, C.gold);
  for (const x of [-0.95, 0.95]) k.box(0.9, 0.35, 0.2, x, 12.2, 7.75, C.black);
  k.box(0.6, 1, 0.7, 0, 11.3, 7.9, C.skin);
  k.box(1.4, 0.2, 0.2, 0, 10.2, 7.75, C.red);
  k.box(0.9, 2.6, 0.9, 0, 8.4, 7.3, C.blue, 0, 0, 0, 0.06);
  return k.merge("sphinx");
}

/** A colossus of a pharaoh seated on a throne, facing +z, about 23 m high. */
function buildColossus(scene: Scene): Mesh {
  const k = new Kit(scene, 23);
  k.box(7, 2, 10, 0, 1, 0, C.plinth);
  k.box(6.2, 8, 5, 0, 6, -2.5, C.dark);
  // The throne's sides: a carved panel framed in gold, a thin blue band.
  for (const x of [-3.15, 3.15]) {
    k.box(0.12, 5.2, 3.6, x, 6, -2.5, C.stone, 0, 0, 0, 0.2);
    k.box(0.14, 0.35, 4, x, 8.8, -2.5, C.gold, 0, 0, 0, 0.05);
    k.box(0.14, 0.35, 4, x, 3.3, -2.5, C.gold, 0, 0, 0, 0.05);
    k.box(0.15, 0.3, 3.6, x, 8.4, -2.5, C.blue, 0, 0, 0, 0.05);
  }
  for (const x of [-1.25, 1.25]) {
    k.box(1.7, 6.5, 1.9, x, 5.25, 3, C.skin);
    k.box(1.8, 0.8, 2.8, x, 2.4, 3.6, C.skin);
    k.box(1.8, 1.8, 5, x, 9.1, 1.2, C.skin);
  }
  k.box(4.4, 2.2, 3, 0, 9.3, -0.3, C.white);
  k.box(4.5, 0.5, 3.1, 0, 10.4, -0.3, C.gold, 0, 0, 0, 0.05);
  k.box(1.2, 2, 0.3, 0, 8.9, 1.25, C.gold, 0, 0, 0, 0.05);
  k.box(4.2, 5, 2.6, 0, 13, -1.2, C.skin);
  k.cyl(4.6, 4.6, 0.5, 0, 15.1, -1.1, C.gold, 20, 0, 0, 0.65);
  k.cyl(4.0, 4.0, 0.55, 0, 14.6, -1.1, C.blue, 20, 0, 0, 0.7);
  for (const x of [-2.6, 2.6]) {
    k.box(1.1, 4, 1.2, x, 12.6, -1.1, C.skin);
    k.box(1.1, 1, 4.2, x * 0.85, 10.7, 1.1, C.skin);
    k.box(1.2, 0.9, 1.3, x * 0.85, 10.7, 3.6, C.skin);
  }
  k.box(1.1, 1.2, 1.1, 0, 15.7, -1.1, C.skin);
  k.box(2.6, 3, 2.6, 0, 17.6, -1, C.skin);
  k.box(3.2, 1.2, 3, 0, 19.4, -1.1, C.gold, 0, 0, 0, 0.06);
  for (const x of [-1.6, 1.6]) k.stripes(0.7, 0.65, 2.6, x, 18.6, -1.2, 5, C.gold, C.blue);
  for (const x of [-1.35, 1.35]) k.stripes(0.8, 0.7, 0.6, x, 16.4, 0.45, 4, C.gold, C.blue);
  for (const x of [-0.6, 0.6]) k.box(0.6, 0.25, 0.15, x, 18, 0.32, C.black);
  k.box(0.45, 0.7, 0.4, 0, 17.4, 0.4, C.skin);
  k.box(0.6, 1.6, 0.6, 0, 15.6, 0.15, C.blue, 0, 0, 0, 0.05);
  // The double crown: red below, white on top.
  k.cyl(2.6, 2.8, 1, 0, 20.5, -1.1, C.red, 16);
  k.cyl(0.8, 2.1, 2.6, 0, 22.2, -1.1, C.white, 16);
  return k.merge("colossus");
}

/** A standing pharaoh, crook and flail crossed on the chest, facing +z, about 12 m high. */
function buildPharaoh(scene: Scene): Mesh {
  const k = new Kit(scene, 37);
  k.box(3, 1.2, 3.6, 0, 0.6, 0, C.plinth);
  k.box(0.8, 4, 0.9, -0.5, 3.2, 0.5, C.skin);
  k.box(0.8, 4, 0.9, 0.5, 3.2, -0.3, C.skin);
  k.box(0.9, 0.4, 1.6, -0.5, 1.4, 0.8, C.skin);
  k.box(0.9, 0.4, 1.6, 0.5, 1.4, 0, C.skin);
  k.box(2, 1.7, 1.4, 0, 5.9, 0, C.white);
  k.box(2.05, 0.35, 1.45, 0, 6.8, 0, C.gold, 0, 0, 0, 0.05);
  k.box(0.6, 1.3, 0.2, 0, 5.6, 0.72, C.gold, 0, 0, 0, 0.05);
  k.box(2, 2.8, 1.1, 0, 8.3, 0, C.skin);
  k.cyl(2.3, 2.3, 0.35, 0, 9.6, 0, C.gold, 16, 0, 0, 0.6);
  for (const x of [-1.2, 1.2]) k.box(0.5, 2, 0.6, x, 8.6, 0, C.skin);
  for (const s of [-1, 1]) {
    k.box(1.8, 0.45, 0.5, s * 0.3, 8.4, 0.7, C.skin, 0, 0, s * 0.5);
    k.box(0.16, 2.6, 0.16, s * 0.45, 8.9, 0.95, s < 0 ? C.gold : C.blue, 0, 0, s * 0.35, 0.05);
  }
  k.box(0.5, 0.5, 0.5, 0, 10, 0, C.skin);
  k.box(1.2, 1.4, 1.2, 0, 10.8, 0, C.skin);
  k.box(1.5, 0.55, 1.4, 0, 11.7, -0.05, C.gold, 0, 0, 0, 0.05);
  for (const x of [-0.75, 0.75]) k.stripes(0.35, 0.35, 1.1, x, 11.3, -0.1, 4, C.gold, C.blue);
  for (const x of [-0.3, 0.3]) k.box(0.28, 0.12, 0.1, x, 11, 0.62, C.black);
  k.box(0.3, 0.8, 0.3, 0, 9.85, 0.5, C.blue, 0, 0, 0, 0.05);
  return k.merge("pharaoh");
}

/** An obelisk with a golden tip, 26 m high. */
function buildObelisk(scene: Scene): Mesh {
  const k = new Kit(scene, 51);
  k.box(3.6, 1.5, 3.6, 0, 0.75, 0, C.plinth);
  const sq = Math.SQRT2;
  k.cyl(1.6 * sq, 2.5 * sq, 24, 0, 13.5, 0, C.stone, 4, 0, Math.PI / 4);
  // Carved columns of signs down each face.
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    k.box(0.5, 18, 0.12, Math.sin(a) * 1.08, 13, Math.cos(a) * 1.08, C.dark, 0, a, 0, 0.3);
  }
  k.cyl(0, 1.6 * sq, 1.8, 0, 26.4, 0, C.gold, 4, 0, Math.PI / 4);
  return k.merge("obelisk");
}

interface Eagle {
  root: TransformNode;
  wingL: TransformNode;
  wingR: TransformNode;
  phase: number;
  /** Beside the road: distance along it (m), speed (m/s), side offset, height. Circling: angle, angular speed, radius, height. */
  mode: "road" | "circle";
  d: number;
  speed: number;
  lat: number;
  height: number;
  cx: number;
  cz: number;
  flapIn: number;
  flapping: number;
}

const v3 = (s: { x: number; y: number; z: number }) => new Vector3(s.x, s.y, s.z);

export class Pyramids {
  readonly casters: Mesh[] = [];
  readonly animatedMaterials: Material[] = [];
  readonly eagles: Eagle[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly mats: Material[] = [];
  private readonly textures: Texture[] = [];
  private readonly sand: ParticleSystem;
  private readonly sandCentre = new Vector3();
  private time = 0;

  constructor(
    readonly scene: Scene,
    readonly def: TrackDef,
    private readonly spline: TrackSpline,
    quality: QualityPreset,
    readonly sites: MonumentSites,
    particleTexture: Texture,
  ) {
    const rnd = mulberry32(5151);
    const tm = scene.getMaterialByName("terrainMat") as PBRMaterial | null;

    // ---- The pyramids: courses of stone blocks, golden tops.
    const blocks = this.blockTexture(scene);
    const stoneMat = new PBRMaterial("pyramidStone", scene);
    stoneMat.albedoTexture = blocks;
    stoneMat.metallic = 0;
    stoneMat.roughness = 0.93;
    stoneMat.environmentIntensity = 0.45;
    stoneMat.backFaceCulling = false;
    this.mats.push(stoneMat);
    const goldMat = new PBRMaterial("pyramidGold", scene);
    goldMat.albedoColor = hex("#f0c050");
    goldMat.metallic = 0.85;
    goldMat.roughness = 0.3;
    goldMat.emissiveColor = new Color3(0.12, 0.08, 0.02);
    goldMat.backFaceCulling = false;
    this.mats.push(goldMat);
    const body = this.pyramidMesh("pyramids", 0, 0.94, stoneMat);
    const caps = this.pyramidMesh("pyramidCaps", 0.94, 1, goldMat);
    body.alwaysSelectAsActiveMesh = caps.alwaysSelectAsActiveMesh = true;
    // Only the great pyramid in the infield is close enough to cast a shadow on the road side.
    this.meshes.push(body, caps);

    // ---- The statues: one mesh per kind, a thin instance per statue.
    const statueMat = new PBRMaterial("pharaohStone", scene);
    statueMat.albedoColor = Color3.White();
    statueMat.metallic = 0;
    statueMat.roughness = 0.88;
    statueMat.environmentIntensity = 0.5;
    if (tm?.bumpTexture) statueMat.bumpTexture = tm.bumpTexture;
    this.mats.push(statueMat);
    const builders: Record<StatueKind, (s: Scene) => Mesh> = { sphinx: buildSphinx, colossus: buildColossus, pharaoh: buildPharaoh, obelisk: buildObelisk };
    for (const kind of Object.keys(builders) as StatueKind[]) {
      const list = sites.statues.filter((s) => s.kind === kind);
      if (!list.length) continue;
      const mesh = builders[kind](scene);
      mesh.material = statueMat;
      mesh.receiveShadows = true;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.thinInstanceAdd(list.map((s) => Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(s.yaw, 0, 0), new Vector3(s.x, s.y, s.z))));
      this.meshes.push(mesh);
      if (quality.shadows !== "off") this.casters.push(mesh);
    }

    // ---- Eagles: some circle high over the desert, some glide along the road.
    const feather = new PBRMaterial("eagleFeathers", scene);
    feather.albedoColor = Color3.White();
    feather.metallic = 0;
    feather.roughness = 0.8;
    this.mats.push(feather);
    const S = spline.samples;
    const centre = S.reduce((a, s) => a.addInPlace(v3(s.pos)), new Vector3()).scale(1 / S.length);
    const L = spline.length;
    const low = quality.tier === "low";
    const circling = low ? 3 : 6;
    for (let i = 0; i < circling; i++) {
      const e = this.buildEagle(feather, i);
      const radius = 70 + rnd() * 160;
      const a = rnd() * Math.PI * 2;
      const far = 120 + rnd() * 380;
      Object.assign(e, {
        mode: "circle",
        cx: centre.x + Math.cos(a) * far,
        cz: centre.z + Math.sin(a) * far,
        d: rnd() * Math.PI * 2,
        speed: (rnd() < 0.5 ? -1 : 1) * (11 + rnd() * 6),
        lat: radius,
        height: centre.y + 45 + rnd() * 90,
      });
      this.eagles.push(e);
    }
    const along = low ? [0.12, 0.6] : [0.12, 0.35, 0.6, 0.82];
    along.forEach((f, j) => {
      const e = this.buildEagle(feather, 20 + j);
      Object.assign(e, { mode: "road", d: (spline.startDist + L * f) % L, speed: 20 + rnd() * 12, lat: (j % 2 ? -1 : 1) * (def.width / 2 + 3 + rnd() * 9), height: 7 + rnd() * 6 });
      this.eagles.push(e);
    });

    // ---- Sand blowing low over the ground round the camera.
    const sand = (this.sand = new ParticleSystem("blowingSand", Math.round(500 * quality.particles) + 60, scene));
    sand.particleTexture = particleTexture;
    sand.emitter = this.sandCentre;
    sand.minEmitBox = new Vector3(-50, -2, -50);
    sand.maxEmitBox = new Vector3(50, 2, 50);
    sand.minSize = 0.8;
    sand.maxSize = 3.5;
    sand.minLifeTime = 2.5;
    sand.maxLifeTime = 5;
    sand.emitRate = 60 * quality.particles;
    sand.minEmitPower = 3;
    sand.maxEmitPower = 7;
    sand.direction1 = new Vector3(0.7, 0, 0.45);
    sand.direction2 = new Vector3(1, 0.15, 0.7);
    sand.gravity = new Vector3(0.6, -0.2, 0.4);
    sand.color1 = new Color4(0.92, 0.8, 0.58, 0.16);
    sand.color2 = new Color4(0.85, 0.7, 0.48, 0.1);
    sand.colorDead = new Color4(0.9, 0.78, 0.55, 0);
    sand.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    sand.preWarmCycles = 40;
    sand.preWarmStepOffset = 5;
    sand.start();
  }

  /** Courses of limestone blocks, each block its own shade, lighter mortar between. */
  private blockTexture(scene: Scene): DynamicTexture {
    const W = 256;
    const tex = new DynamicTexture("pyramidBlocks", { width: W, height: W }, scene, true);
    const g = tex.getContext() as CanvasRenderingContext2D;
    const r = mulberry32(909);
    g.fillStyle = "#bfa070";
    g.fillRect(0, 0, W, W);
    const rows = 8;
    const h = W / rows;
    for (let row = 0; row < rows; row++) {
      let x = -r() * 40;
      while (x < W) {
        const w = 34 + r() * 40;
        const v = 0.85 + r() * 0.25;
        g.fillStyle = `rgb(${Math.round(222 * v)},${Math.round(196 * v)},${Math.round(150 * v)})`;
        g.fillRect(x + 2, row * h + 2, w - 3, h - 3);
        // Worn edges: a darker lower lip on each course.
        g.fillStyle = "rgba(90,66,38,0.35)";
        g.fillRect(x + 2, row * h + h - 5, w - 3, 3);
        x += w;
      }
    }
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = r() < 0.5 ? "rgba(80,60,35,0.25)" : "rgba(255,240,210,0.2)";
      g.fillRect(r() * W, r() * W, 1 + r() * 2, 1 + r() * 2);
    }
    tex.update();
    tex.wrapU = tex.wrapV = 1;
    this.textures.push(tex);
    return tex;
  }

  /** The part of every pyramid between fractions `f0` and `f1` of its height (0 = base, 1 = apex). */
  private pyramidMesh(name: string, f0: number, f1: number, mat: Material): Mesh {
    const pos: number[] = [];
    const nrm: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (const p of PYRAMID_SITES) {
      const y0 = PYRAMID_PLATEAU - 1;
      const half = p.base / 2;
      const slant = Math.hypot(half, p.height);
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (let i = 0; i < 4; i++) {
        const [ax, az] = corners[i];
        const [bx, bz] = corners[(i + 1) % 4];
        // Outward normal of this face.
        const ox = (ax + bx) / 2;
        const oz = (az + bz) / 2;
        const nl = Math.hypot(p.height, half);
        const nx = (ox * p.height) / nl;
        const ny = half / nl;
        const nz = (oz * p.height) / nl;
        const at = (cx: number, cz: number, f: number) => [p.x + cx * half * (1 - f), y0 + p.height * f, p.z + cz * half * (1 - f)];
        const quad = [at(ax, az, f0), at(bx, bz, f0), at(bx, bz, f1), at(ax, az, f1)];
        const base = pos.length / 3;
        const w0 = p.base * (1 - f0);
        const w1 = p.base * (1 - f1);
        const uvs = [
          [0, 0],
          [w0, 0],
          [(w0 + w1) / 2, 1],
          [(w0 - w1) / 2, 1],
        ];
        for (let v = 0; v < 4; v++) {
          pos.push(...quad[v]);
          nrm.push(nx, ny, nz);
          const fy = v < 2 ? f0 : f1;
          uv.push(uvs[v][0] / 6, (fy * slant) / 2.4);
          // Lighter towards the top (the old casing), darker where the sand blows against the base.
          const k = 0.66 + 0.2 * fy;
          col.push(k, k * 0.9, k * 0.76, 1);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    vd.normals = nrm;
    vd.uvs = uv;
    vd.colors = col;
    vd.indices = idx;
    vd.applyToMesh(m);
    m.material = mat;
    m.isPickable = false;
    m.receiveShadows = true;
    m.freezeWorldMatrix();
    return m;
  }

  /** An eagle: brown body and wings, white head and tail, yellow beak. Faces +z. */
  private buildEagle(mat: PBRMaterial, i: number): Eagle {
    const scene = this.scene;
    const brown = hex("#5a3a1e");
    const darkBrown = hex("#33200f");
    const white = hex("#f3efe6");
    const yellow = hex("#f2b630");
    const root = new TransformNode(`eagle${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.scaling.setAll(3);
    const body = new Kit(scene, 60 + i);
    body.ball(0.42, 0.36, 1.05, 0, 0, 0, brown, 8);
    body.ball(0.3, 0.3, 0.34, 0, 0.1, 0.56, white, 8);
    body.cyl(0, 0.13, 0.22, 0, 0.06, 0.78, yellow, 6, Math.PI / 2);
    body.box(0.4, 0.04, 0.42, 0, 0.02, -0.66, white);
    for (const x of [-0.1, 0.1]) body.box(0.06, 0.12, 0.08, x, -0.2, 0.1, yellow);
    const b = body.merge(`eagleBody${i}`);
    b.material = mat;
    b.parent = root;
    this.meshes.push(b);
    const wing = (side: number) => {
      const n = new TransformNode(`eagleWing${i}`, scene);
      n.parent = root;
      n.position.set(side * 0.16, 0.06, 0.05);
      const k = new Kit(scene, 70 + i);
      k.box(0.9, 0.05, 0.46, side * 0.45, 0, 0, brown);
      k.box(0.75, 0.04, 0.36, side * 1.25, 0, -0.04, darkBrown);
      for (const f of [-0.12, 0, 0.12]) k.box(0.35, 0.03, 0.1, side * 1.75, 0, -0.04 + f, darkBrown, 0, side * f * 1.2);
      const m = k.merge(`eagleWing${i}`);
      m.material = mat;
      m.parent = n;
      this.meshes.push(m);
      return n;
    };
    return { root, wingL: wing(-1), wingR: wing(1), phase: i * 1.37, mode: "circle", d: 0, speed: 0, lat: 0, height: 0, cx: 0, cz: 0, flapIn: 1 + (i % 4), flapping: 0 };
  }

  update(dt: number, camera: Vector3): void {
    this.time += dt;
    const t = this.time;
    const sp = this.spline;
    const L = sp.length;
    const n = sp.count;
    const dir = new Vector3();
    for (const e of this.eagles) {
      let bank = 0;
      if (e.mode === "road") {
        e.d = (e.d + e.speed * dt) % L;
        const f = (e.d / L) * n;
        const k0 = Math.floor(f) % n;
        const a = sp.samples[k0];
        const b = sp.samples[(k0 + 1) % n];
        const w = f - Math.floor(f);
        const pos = Vector3.Lerp(v3(a.pos), v3(b.pos), w);
        const right = new Vector3(a.right.x, 0, a.right.z).normalize();
        e.root.position.copyFrom(pos.addInPlace(right.scaleInPlace(e.lat + Math.sin(t * 0.5 + e.phase) * 3)));
        e.root.position.y += e.height + Math.sin(t * 0.7 + e.phase) * 2;
        dir.set(a.tangent.x, 0, a.tangent.z);
        bank = -a.curvature * 60;
      } else {
        e.d += (e.speed / e.lat) * dt;
        e.root.position.set(e.cx + Math.cos(e.d) * e.lat, e.height + Math.sin(t * 0.3 + e.phase) * 6, e.cz + Math.sin(e.d) * e.lat);
        const s = Math.sign(e.speed);
        dir.set(-Math.sin(e.d) * s, 0, Math.cos(e.d) * s);
        bank = s * 0.45;
      }
      // Roll about its own length first, then turn to the heading: banks into the turn.
      Quaternion.RotationYawPitchRollToRef(Math.atan2(dir.x, dir.z), 0, Math.max(-0.6, Math.min(0.6, bank)), e.root.rotationQuaternion!);
      // Glides mostly, a few strong beats now and then.
      e.flapIn -= dt;
      if (e.flapIn <= 0) {
        e.flapping = 1.2 + Math.random();
        e.flapIn = e.flapping + 4 + Math.random() * 5;
      }
      e.flapping = Math.max(0, e.flapping - dt);
      const beat = e.flapping > 0 ? Math.sin(t * 9 + e.phase) * 0.6 : 0;
      const wingZ = 0.14 + beat;
      e.wingR.rotation.z = wingZ;
      e.wingL.rotation.z = -wingZ;
    }
    this.sandCentre.set(camera.x, camera.y - 2, camera.z);
  }

  dispose(): void {
    this.sand.dispose();
    for (const e of this.eagles) e.root.dispose(false, false);
    for (const m of this.meshes) m.dispose(false, false);
    for (const m of this.mats) m.dispose(false, false);
    for (const tx of this.textures) tx.dispose();
  }
}
