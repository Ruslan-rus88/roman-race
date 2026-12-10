/**
 * Forest map: where the fallen trees lie across the road and where grass has
 * grown over the asphalt. Pure math (no engine types) so the racing line, the
 * pick-ups and the tests can use it without a scene.
 */
import type { TrackSpline, V3 } from "./TrackSpline";

/** A tree that fell from one side of the road and blocks part of it. */
export interface FallenTree {
  /** The side its roots are on: +1 right, -1 left (drive round it on the other side) */
  side: 1 | -1;
  /** Root end, on the verge beside the road, and the broken top, on the road (centre of the trunk) */
  base: V3;
  tip: V3;
  /** Trunk radius at the root end and at the top (m) */
  rBase: number;
  rTip: number;
  /** Samples it covers along the road */
  k0: number;
  k1: number;
  /** Lateral range it blocks on the road (m, + = right): from the top to the road edge */
  lat0: number;
  lat1: number;
}

/** A patch of grass grown over the road (looks only: the asphalt is still under it). */
export interface RoadGrass {
  k0: number;
  k1: number;
  /** Lateral centre (m, + = right) and half width */
  lat: number;
  halfWidth: number;
}

/** Part of the road a car cannot drive through (for the racing line). */
export interface RoadBlock {
  k0: number;
  k1: number;
  lat0: number;
  lat1: number;
}

export interface ForestLayout {
  trees: FallenTree[];
  grass: RoadGrass[];
  /** The trees as blocked road, for the racing line */
  blocks: RoadBlock[];
  /** Spline sample ranges kept free of boost pads, coins and puddles */
  reserved: [number, number][];
}

/** Share of the road width a fallen tree covers (from its side) */
export const TREE_REACH: [number, number] = [0.5, 0.58];
/** Distance between two fallen trees along the road (m) */
const TREE_GAP = 330;

/** Small deterministic RNG (a track always has the same layout). */
function rng(seed: string): () => number {
  let h = 2166136261 ^ 0x2f6a91c3;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/** World point at sample k, `lat` metres to the right of the centre line (on the road surface). */
export function roadPoint(spline: TrackSpline, k: number, lat: number): V3 {
  const s = spline.sample(k);
  return { x: s.pos.x + s.right.x * lat, y: s.pos.y + s.right.y * lat, z: s.pos.z + s.right.z * lat };
}

export function forestLayout(spline: TrackSpline, seed: string): ForestLayout {
  const n = spline.count;
  const sp = spline.spacing;
  const rand = rng(seed);
  const S = (k: number) => spline.sample(k);
  const first = spline.startIndex + Math.round(180 / sp);
  const last = n - Math.round(140 / sp);
  // How much the road turns over the next `len` metres from k (max |curvature|).
  const bend = (k: number, from: number, to: number) => {
    let c = 0;
    for (let d = from; d <= to; d += sp) c = Math.max(c, Math.abs(S(k + Math.round(d / sp)).curvature));
    return c;
  };

  // ---- Fallen trees: where the driver can see them coming (nearly straight
  // for 70 m before) and has room to go round, alternating sides.
  // Not in the first few hundred metres: the field is still bunched up there.
  const firstTree = spline.startIndex + Math.round(320 / sp);
  const trees: FallenTree[] = [];
  const wanted = Math.max(3, Math.min(6, Math.round(spline.length / 550)));
  // In a bend a tree only lies on the inside: the way round is on the
  // outside, where a fast car runs wide anyway. On a straight, either side.
  // (Curvature > 0 is a right turn: its inside is the right, side +1.)
  type Candidate = { k: number; score: number; sides: (1 | -1)[] };
  const candidates: Candidate[] = [];
  for (let k = firstTree; k < last; k += 3) {
    const before = bend(k, -70, 0);
    const at = bend(k, 0, 25);
    if (before > 1 / 160 || at > 1 / 120) continue;
    let turn = 0;
    for (let d = -50; d <= 20; d += sp) turn += S(k + Math.round(d / sp)).curvature;
    turn /= 70 / sp + 1;
    const sides: (1 | -1)[] = Math.abs(turn) <= 1 / 700 ? [1, -1] : [turn > 0 ? 1 : -1];
    candidates.push({ k, score: before * 300 + at * 200 + rand() * 0.8, sides });
  }
  candidates.sort((a, b) => a.score - b.score);
  const free = (list: Candidate[], c: Candidate) => list.every((p) => Math.abs(spline.delta(p.k * sp, c.k * sp)) >= TREE_GAP);
  const picked: Candidate[] = [];
  for (const c of candidates) {
    if (picked.length >= wanted) break;
    if (free(picked, c)) picked.push(c);
  }
  // Trees from both sides: if every pick allows only one side, swap the
  // weakest for the best spot that allows the other.
  for (const other of [1, -1] as const) {
    if (picked.length < 2 || picked.some((c) => c.sides.includes(other))) continue;
    const swap = candidates.find((c) => c.sides.includes(other) && free(picked.slice(0, -1), c));
    if (swap) picked[picked.length - 1] = swap;
  }
  picked.sort((a, b) => a.k - b.k);
  let alternate: 1 | -1 = 1;
  picked.forEach(({ k, sides }) => {
    // Alternate where the road allows it.
    const side: 1 | -1 = sides.includes(alternate) ? alternate : sides[0];
    alternate = side > 0 ? -1 : 1;
    const s = S(k);
    const half = s.width / 2;
    const reach = s.width * (TREE_REACH[0] + rand() * (TREE_REACH[1] - TREE_REACH[0]));
    // Roots on the verge just past the road edge, the trunk slanting a little along the road.
    const outside = 2.4;
    const slant = (rand() < 0.5 ? -1 : 1) * (0.12 + rand() * 0.3);
    const along = Math.round(((reach + outside) * Math.tan(slant)) / sp);
    const kb = k - Math.round(along / 2);
    const kt = kb + along;
    const latBase = side * (half + outside);
    const latTip = side * (half - reach);
    const rBase = 0.42 + rand() * 0.1;
    const rTip = 0.26 + rand() * 0.06;
    const base = roadPoint(spline, kb, latBase);
    const tip = roadPoint(spline, kt, latTip);
    base.y += rBase;
    tip.y += rTip;
    const pad = Math.ceil(rBase / sp) + 1;
    const k0 = Math.min(kb, kt) - pad;
    const k1 = Math.max(kb, kt) + pad;
    const lat0 = side > 0 ? latTip - rTip : -half - 0.5;
    const lat1 = side > 0 ? half + 0.5 : latTip + rTip;
    trees.push({ side, base, tip, rBase, rTip, k0, k1, lat0, lat1 });
  });

  // ---- Grass over the road: creeping in from the verges, a few islands in the middle.
  const grass: RoadGrass[] = [];
  const nearTree = (k: number, m: number) => trees.some((t) => k > t.k0 - m / sp && k < t.k1 + m / sp);
  for (let tries = 0; tries < 400 && grass.length < 9; tries++) {
    const k = first + Math.floor(rand() * (last - first));
    const len = Math.round((14 + rand() * 22) / sp);
    if (nearTree(k, 25) || nearTree(k + len, 25)) continue;
    if (grass.some((g) => k < g.k1 + 70 / sp && k + len > g.k0 - 70 / sp)) continue;
    const w = S(k).width;
    const edge = rand() < 0.7;
    const halfWidth = edge ? 2 + rand() * 1.6 : 2 + rand() * 1.8;
    const lat = edge ? (rand() < 0.5 ? -1 : 1) * (w / 2 - halfWidth + 0.8) : (rand() - 0.5) * w * 0.3;
    grass.push({ k0: k, k1: k + len, lat, halfWidth });
  }

  const blocks = trees.map((t) => ({ k0: t.k0, k1: t.k1, lat0: t.lat0, lat1: t.lat1 }));
  const reserved = trees.map((t): [number, number] => [t.k0 - Math.round(35 / sp), t.k1 + Math.round(15 / sp)]);
  return { trees, grass, blocks, reserved };
}

/** Horizontal distance from point p to the trunk's axis, and where along it (0 = roots, 1 = top). */
export function distanceToTrunk(t: FallenTree, x: number, z: number): { d: number; f: number } {
  const ax = t.tip.x - t.base.x;
  const az = t.tip.z - t.base.z;
  const len2 = ax * ax + az * az || 1;
  const f = Math.max(0, Math.min(1, ((x - t.base.x) * ax + (z - t.base.z) * az) / len2));
  return { d: Math.hypot(x - (t.base.x + ax * f), z - (t.base.z + az * f)), f };
}
