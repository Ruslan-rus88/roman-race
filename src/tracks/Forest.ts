import {
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeCapsule,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from "@babylonjs/core";
import { fbm, mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { BuiltTerrain } from "./Terrain";
import type { QualityPreset } from "../graphics/Quality";
import type { Clearing } from "./Decorator";
import type { SpeciesId } from "./Vegetation";
import { colorize, merge, place, type Rgb } from "./Antarctica";
import { distanceToTrunk, roadPoint, type FallenTree, type ForestLayout } from "./ForestLayout";

// ------------------------------------------------------------------ Sites

export interface CabinSite {
  x: number;
  y: number;
  z: number;
  /** Facing the road */
  yaw: number;
  /** 0 = big log cabin, 1 = small red one */
  kind: number;
}

export interface ForestSites {
  cabins: CabinSite[];
  /** Kept free of trees (decorate) */
  clearings: Clearing[];
}

/**
 * Where the log cabins stand: beside the road on flat ground, spread round
 * the lap, the door towards the road. Worked out before the plants so the
 * forest leaves a clearing round each one.
 */
export function forestSites(def: TrackDef, spline: TrackSpline, terrain: BuiltTerrain): ForestSites {
  const rnd = mulberry32(5151);
  const cabins: CabinSite[] = [];
  const count = 11;
  for (let i = 0; i < count; i++) {
    for (let tries = 0; tries < 12; tries++) {
      const f = (i + 0.15 + rnd() * 0.7) / count;
      const k = Math.floor(f * spline.count);
      const s = spline.sample(k);
      const side = rnd() < 0.5 ? -1 : 1;
      const flat = Math.hypot(s.right.x, s.right.z) || 1;
      const rx = s.right.x / flat;
      const rz = s.right.z / flat;
      const d = s.width / 2 + def.runoff + 10 + rnd() * 6;
      const x = s.pos.x + rx * d * side;
      const z = s.pos.z + rz * d * side;
      // Clear of every part of the road (also where it comes back close by).
      if (spline.distanceToCenter(x, z, d + 10).d < d - 1) continue;
      if (terrain.slopeAt(x, z) > 0.22) continue;
      if (cabins.some((c) => Math.hypot(c.x - x, c.z - z) < 40)) continue;
      cabins.push({ x, y: terrain.heightAt(x, z), z, yaw: Math.atan2(-rx * side, -rz * side) + (rnd() - 0.5) * 0.4, kind: rnd() < 0.55 ? 0 : 1 });
      break;
    }
  }
  return { cabins, clearings: cabins.map((c) => ({ x: c.x, z: c.z, r: 10 })) };
}

// ------------------------------------------------------------------ Geometry helpers

/** A triangular prism: a gable `w` wide, `h` high, `d` deep, its base at y = 0 (flat shaded). */
function gable(scene: Scene, w: number, h: number, d: number): Mesh {
  const a = [-w / 2, 0];
  const b = [w / 2, 0];
  const c = [0, h];
  const zf = d / 2;
  const zb = -d / 2;
  const tri = (p: number[][], z: number) => p.map(([x, y]) => [x, y, z]);
  const faces: number[][][] = [
    tri([a, b, c], zf),
    tri([b, a, c], zb),
    [
      [a[0], a[1], zb],
      [a[0], a[1], zf],
      [c[0], c[1], zf],
      [c[0], c[1], zb],
    ],
    [
      [b[0], b[1], zf],
      [b[0], b[1], zb],
      [c[0], c[1], zb],
      [c[0], c[1], zf],
    ],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const f of faces) {
    const base = positions.length / 3;
    for (const p of f) positions.push(...p);
    indices.push(base, base + 1, base + 2);
    if (f.length === 4) indices.push(base, base + 2, base + 3);
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  // (UVs only so it merges with the box parts.)
  vd.uvs = Array.from({ length: (positions.length / 3) * 2 }, (_, i) => (i % 2 ? positions[Math.floor(i / 2) * 3 + 1] : positions[Math.floor(i / 2) * 3]) / 3);
  const m = new Mesh("gable", scene);
  vd.applyToMesh(m, true);
  return m;
}

/** Orients a Y-axis mesh along `dir` and moves it to `pos` (baked). */
function alongAxis(mesh: Mesh, pos: Vector3, dir: Vector3): Mesh {
  const q = new Quaternion();
  Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalizeToNew(), q);
  mesh.rotationQuaternion = q;
  mesh.position.copyFrom(pos);
  mesh.bakeCurrentTransformIntoVertices();
  return mesh;
}

const shade = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

// ------------------------------------------------------------------ Cabins

/**
 * A log cabin, door facing +z, ground at y = 0: log walls on a stone
 * footing, a shingle gable roof, a porch, a chimney and a woodpile. Kind 1
 * is a smaller cabin painted red with white corners. The window panes are a
 * separate mesh (they glow at night).
 */
function buildCabin(scene: Scene, kind: number): { body: Mesh; panes: Mesh } {
  const big = kind === 0;
  const W = big ? 7 : 5.2;
  const D = big ? 5.6 : 4.4;
  const H = big ? 2.9 : 2.6;
  const G = big ? 2.1 : 1.8;
  const foot = 0.5;
  const wood: Rgb = big ? [0.46, 0.3, 0.17] : [0.55, 0.11, 0.08];
  const trim: Rgb = big ? [0.36, 0.23, 0.13] : [0.92, 0.9, 0.86];
  const roof: Rgb = big ? [0.24, 0.22, 0.2] : [0.3, 0.31, 0.33];
  const stone: Rgb = [0.46, 0.45, 0.42];
  const dark: Rgb = [0.16, 0.11, 0.08];
  const parts: Mesh[] = [];
  const logs = (p: Vector3) => {
    // Horizontal logs: bands of light and shade up the wall.
    const band = Math.abs(Math.sin(((p.y - foot) / 0.3) * Math.PI));
    const v = (0.72 + 0.28 * band) * (0.92 + fbm(p.x * 2, p.y * 6 + p.z * 2, 2, 17) * 0.16);
    return shade(wood, v);
  };
  // Stone footing (deep enough to sit on a slope).
  parts.push(colorize(place(MeshBuilder.CreateBox("foot", { width: W + 0.3, height: foot + 1.2, depth: D + 0.3 }, scene), [0, foot / 2 - 0.6, 0]), (p) => shade(stone, 0.85 + fbm(p.x * 3, p.z * 3 + p.y * 3, 2, 3) * 0.3)));
  // Walls and the gables above them.
  parts.push(colorize(place(MeshBuilder.CreateBox("walls", { width: W, height: H, depth: D }, scene), [0, foot + H / 2, 0]), (p) => (big ? logs(p) : shade(wood, 0.85 + 0.15 * Math.abs(Math.sin(p.x * 9)) ))));
  parts.push(colorize(place(gable(scene, W, G, D), [0, foot + H, 0]), (p) => (big ? logs(p) : shade(wood, 0.85 + 0.15 * Math.abs(Math.sin(p.x * 9))))));
  // Corner posts (log ends on the big one, white boards on the small one).
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(colorize(place(MeshBuilder.CreateBox("corner", { width: 0.32, height: H, depth: 0.32 }, scene), [sx * (W / 2 + 0.02), foot + H / 2, sz * (D / 2 + 0.02)]), () => trim));
    }
  }
  // Roof: two slabs meeting at the ridge, overhanging all round.
  const slope = Math.atan2(G, W / 2);
  const len = Math.hypot(W / 2, G) + 0.7;
  for (const s of [-1, 1]) {
    const cx = s * (Math.cos(slope) * (len / 2 - 0.12));
    const cy = foot + H + G - Math.sin(slope) * (len / 2 - 0.12) + 0.12;
    parts.push(
      colorize(place(MeshBuilder.CreateBox("roof", { width: len, height: 0.16, depth: D + 1.1 }, scene), [cx, cy, 0], [0, 0, -s * slope]), (p) => {
        // Rows of shingles.
        const row = Math.abs(Math.sin(p.y * 14 + p.x * 0.5));
        return shade(roof, (0.8 + 0.2 * row) * (0.9 + fbm(p.x * 2, p.z * 2, 2, 9) * 0.2));
      }),
    );
  }
  parts.push(colorize(place(MeshBuilder.CreateBox("ridge", { width: 0.3, height: 0.2, depth: D + 1.15 }, scene), [0, foot + H + G + 0.16, 0]), () => shade(roof, 0.7)));
  // Chimney.
  parts.push(colorize(place(MeshBuilder.CreateBox("chimney", { width: 0.7, height: G + 1.6, depth: 0.7 }, scene), [W * 0.22, foot + H + (G + 1.6) / 2 - 0.1, -D * 0.18]), (p) => shade(stone, 0.75 + fbm(p.y * 5, p.x * 5, 2, 5) * 0.35)));
  // Door, window frames and shutters on the front, windows on the sides.
  const front = D / 2 + 0.04;
  parts.push(colorize(place(MeshBuilder.CreateBox("door", { width: 1.0, height: 2.0, depth: 0.08 }, scene), [0, foot + 1.0, front]), (p) => shade(dark, 0.9 + 0.3 * Math.abs(Math.sin(p.x * 18)))));
  const winY = foot + 1.55;
  const frames: [number, number, number, number][] = [
    [-W * 0.3, front, 0, 1],
    [W * 0.3, front, 0, 1],
  ];
  for (const sx of [-1, 1]) frames.push([sx * (W / 2 + 0.04), 0, Math.PI / 2, sx]);
  for (const [x, z, rot] of frames) {
    parts.push(colorize(place(MeshBuilder.CreateBox("frame", { width: 1.05, height: 1.05, depth: 0.06 }, scene), [x, winY, z], [0, rot, 0]), () => (big ? [0.85, 0.8, 0.7] : [0.95, 0.95, 0.93])));
  }
  // Porch: a deck and two posts.
  parts.push(colorize(place(MeshBuilder.CreateBox("deck", { width: W * 0.7, height: 0.16, depth: 1.5 }, scene), [0, foot - 0.05, D / 2 + 0.75]), (p) => shade(trim, 0.85 + 0.15 * Math.abs(Math.sin(p.x * 12)))));
  for (const sx of [-1, 1]) parts.push(colorize(place(MeshBuilder.CreateBox("post", { width: 0.16, height: H, depth: 0.16 }, scene), [sx * W * 0.32, foot + H / 2, D / 2 + 1.4]), () => trim));
  // Woodpile against the side wall: log ends showing.
  const pileX = W / 2 + 0.55;
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 6 - (row % 2); i++) {
      const log = MeshBuilder.CreateCylinder("log", { diameter: 0.3, height: 1.1, tessellation: 7 }, scene);
      place(log, [pileX, foot - 0.25 + 0.16 + row * 0.27, -D * 0.4 + (i + (row % 2) * 0.5) * 0.31], [Math.PI / 2, 0, 0]);
      colorize(log, (_p, n) => (Math.abs(n.z) > 0.7 ? [0.78, 0.62, 0.4] : [0.34, 0.24, 0.16]));
      parts.push(log);
    }
  }
  const body = merge(parts, big ? "cabin" : "cabinRed");

  // Window panes (the glass), just in front of the frames.
  const panes: Mesh[] = [];
  for (const [x, z, rot, sx] of frames) {
    const pane = MeshBuilder.CreatePlane("pane", { width: 0.8, height: 0.8, sideOrientation: Mesh.DOUBLESIDE }, scene);
    const off = rot ? [sx * 0.05, 0] : [0, 0.05];
    place(pane, [x + off[0], winY, z + off[1]], [0, rot, 0]);
    panes.push(pane);
  }
  const glass = Mesh.MergeMeshes(panes, true, true, undefined, false, false)!;
  glass.name = big ? "cabinPanes" : "cabinRedPanes";
  return { body, panes: glass };
}

// ------------------------------------------------------------------ Fallen trees

/**
 * A fallen tree lying across part of the road: an uprooted root plate on the
 * verge, the trunk (bark, moss on top), branches sticking up with a little
 * foliage left on them, and the broken top on the road.
 */
function buildFallenTree(scene: Scene, t: FallenTree, seed: number): Mesh {
  const rnd = mulberry32(seed);
  const parts: Mesh[] = [];
  const base = new Vector3(t.base.x, t.base.y, t.base.z);
  const tip = new Vector3(t.tip.x, t.tip.y, t.tip.z);
  const axis = tip.subtract(base);
  const len = axis.length();
  const dir = axis.scale(1 / len);
  const bark: Rgb = [0.27, 0.2, 0.14];
  const trunk = MeshBuilder.CreateCylinder("trunk", { height: len, diameterBottom: t.rBase * 2, diameterTop: t.rTip * 2, tessellation: 14, subdivisions: 8 }, scene);
  trunk.position.y = len / 2;
  trunk.bakeCurrentTransformIntoVertices();
  colorize(trunk, (p, n) => {
    // Bark ridges along the trunk, moss on the upper side (+x here becomes "up" below).
    const ridge = 0.8 + 0.2 * Math.abs(Math.sin(Math.atan2(p.z, p.x) * 9 + p.y * 0.4));
    const v = ridge * (0.85 + fbm(p.y * 1.5, Math.atan2(p.z, p.x) * 2, 3, seed) * 0.3);
    const moss = Math.max(0, n.x - 0.3) * (fbm(p.y * 0.8, p.z * 2, 2, seed + 3) > 0.58 ? 0.8 : 0);
    return [bark[0] * v * (1 - moss * 0.35), bark[1] * v * (1 - moss * 0.1) + moss * 0.07, bark[2] * v * (1 - moss * 0.5)];
  });
  // Orient: cylinder +y along the trunk, its +x up (the moss side), +z = x × y.
  const up = Vector3.Up();
  const side = Vector3.Cross(dir, up).normalize();
  const top = Vector3.Cross(side, dir).normalize();
  const zAxis = Vector3.Cross(top, dir).normalize();
  const m = Matrix.FromValues(top.x, top.y, top.z, 0, dir.x, dir.y, dir.z, 0, zAxis.x, zAxis.y, zAxis.z, 0, base.x, base.y, base.z, 1);
  trunk.bakeTransformIntoVertices(m);
  parts.push(trunk);
  // Broken top: a jagged break, pale splintered wood inside the bark.
  const end = MeshBuilder.CreateCylinder("broken", { height: 0.3, diameterBottom: t.rTip * 2, diameterTop: t.rTip * 1.9, tessellation: 14, subdivisions: 1 }, scene);
  {
    const pos = end.getVerticesData(VertexBuffer.PositionKind)!;
    const jag: number[] = [];
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i + 1] <= 0) continue;
      // Splinters: the same angle gets the same height on the side and the cap.
      const a = Math.round(((Math.atan2(pos[i + 2], pos[i]) + Math.PI) / (Math.PI * 2)) * 14) % 14;
      jag[a] ??= rnd() * rnd() * 0.75;
      const r = Math.hypot(pos[i], pos[i + 2]);
      pos[i + 1] += r > 0.01 ? jag[a] : 0.12;
    }
    end.setVerticesData(VertexBuffer.PositionKind, pos);
    end.createNormals(true);
  }
  colorize(end, (p, n) => (n.y > 0.5 || p.y > 0.2 ? [0.74, 0.62, 0.42] : shade(bark, 0.95)));
  alongAxis(end, tip.add(dir.scale(0.12)), dir);
  parts.push(end);
  // Root plate standing up at the base: earth, stones and roots.
  const plate = MeshBuilder.CreateCylinder("roots", { height: 0.7, diameter: 3.4, tessellation: 16, subdivisions: 2, updatable: true }, scene);
  {
    const pos = plate.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < pos.length; i += 3) {
      const a = Math.atan2(pos[i + 2], pos[i]);
      const k = 0.75 + fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2, 3, seed) * 0.5;
      pos[i] *= k;
      pos[i + 2] *= k;
    }
    plate.updateVerticesData(VertexBuffer.PositionKind, pos);
    plate.createNormals(true);
  }
  alongAxis(plate, base.subtract(dir.scale(0.35)).add(new Vector3(0, 0.5, 0)), dir);
  colorize(plate, (p) => {
    const v = 0.7 + fbm(p.x * 3, p.z * 3 + p.y * 2, 3, seed + 7) * 0.6;
    return v > 1.12 ? [0.5, 0.48, 0.44] : [0.26 * v, 0.19 * v, 0.12 * v];
  });
  parts.push(plate);
  for (let r = 0; r < 9; r++) {
    const a = (r / 9) * Math.PI * 2 + rnd() * 0.4;
    const out = side.scale(Math.cos(a)).add(top.scale(Math.sin(a)));
    const root = MeshBuilder.CreateCylinder("root", { height: 1.4 + rnd() * 0.8, diameterBottom: 0.14, diameterTop: 0.03, tessellation: 5 }, scene);
    root.position.y = 0.7;
    root.bakeCurrentTransformIntoVertices();
    alongAxis(root, base.subtract(dir.scale(0.6)).add(out.scale(1.1)).add(new Vector3(0, 0.5, 0)), out.add(dir.scale(-0.6)));
    colorize(root, () => [0.3, 0.22, 0.15]);
    parts.push(root);
  }
  // Branches sticking up out of the trunk, a few with leaves still on them.
  const leaf: Rgb = [0.17, 0.28, 0.09];
  for (let b = 0; b < 7; b++) {
    const f = 0.18 + (b / 7) * 0.75 + rnd() * 0.05;
    const r = t.rBase + (t.rTip - t.rBase) * f;
    const at = base.add(dir.scale(f * len)).add(top.scale(r * 0.6));
    const lean = side.scale((rnd() - 0.5) * 1.4).add(dir.scale(0.3 + rnd() * 0.4));
    const bdir = top.add(lean).normalize();
    const blen = 1.4 + rnd() * 1.6;
    const branch = MeshBuilder.CreateCylinder("branch", { height: blen, diameterBottom: 0.16, diameterTop: 0.04, tessellation: 6 }, scene);
    branch.position.y = blen / 2;
    branch.bakeCurrentTransformIntoVertices();
    alongAxis(branch, at, bdir);
    colorize(branch, () => shade(bark, 1.1));
    parts.push(branch);
    if (rnd() < 0.7) {
      const tuft = MeshBuilder.CreateIcoSphere("leaves", { radius: 0.55 + rnd() * 0.35, subdivisions: 3, flat: false, updatable: true }, scene);
      const pos = tuft.getVerticesData(VertexBuffer.PositionKind)!;
      for (let i = 0; i < pos.length; i += 3) {
        const k = 0.7 + fbm(pos[i] * 4 + b, pos[i + 2] * 4 + pos[i + 1] * 3, 3, seed + b) * 0.65;
        pos[i] *= k;
        pos[i + 1] *= k * 0.8;
        pos[i + 2] *= k;
      }
      tuft.updateVerticesData(VertexBuffer.PositionKind, pos);
      tuft.createNormals(true);
      const c = at.add(bdir.scale(blen * 0.9));
      place(tuft, [c.x, c.y, c.z]);
      colorize(tuft, (p, n) => {
        const v = 0.65 + 0.4 * Math.max(0, n.y) + fbm(p.x * 6, p.z * 6 + p.y * 4, 2, 41) * 0.35;
        // A few leaves already turning yellow.
        return fbm(p.x * 3, p.z * 3, 2, 43) > 0.68 ? [0.42 * v, 0.38 * v, 0.1 * v] : shade(leaf, v);
      });
      parts.push(tuft);
    }
  }
  return merge(parts, "fallenTree");
}

/**
 * The fallen trees as solid bodies (capsules along the trunks): a car cannot
 * drive through one. Also used by the headless driving simulation.
 */
export function buildFallenTreeBodies(scene: Scene, trees: FallenTree[]): { node: TransformNode; bodies: PhysicsBody[] } {
  const node = new TransformNode("fallenTreeBodies", scene);
  const bodies: PhysicsBody[] = [];
  for (const t of trees) {
    const r = (t.rBase + t.rTip) / 2;
    const n = new TransformNode("fallenTreeBody", scene);
    n.parent = node;
    const shape = new PhysicsShapeCapsule(new Vector3(t.base.x, t.base.y - t.rBase + r, t.base.z), new Vector3(t.tip.x, t.tip.y - t.rTip + r, t.tip.z), r, scene);
    shape.material = { friction: 0.5, restitution: 0.15 };
    const body = new PhysicsBody(n, PhysicsMotionType.STATIC, false, scene);
    body.shape = shape;
    bodies.push(body);
  }
  return { node, bodies };
}

// ------------------------------------------------------------------ Deer

/** Shoulder height of a deer (m) at scale 1 */
const HIP_FRONT = new Vector3(0.15, 1.0, 0.45);
const HIP_BACK = new Vector3(0.15, 1.04, -0.5);
const LEG_LENGTH = 1.0;

/**
 * A red deer without its legs, 1.1 m at the shoulder, facing +z, hooves on
 * y = 0: a reddish-brown body with a pale belly and rump patch, long neck,
 * head with big ears, and on stags branching antlers.
 */
function buildDeer(scene: Scene, stag: boolean): Mesh {
  const coat: Rgb = stag ? [0.3, 0.16, 0.08] : [0.37, 0.2, 0.1];
  const pale: Rgb = [0.62, 0.52, 0.38];
  const white: Rgb = [0.9, 0.87, 0.8];
  const dark: Rgb = [0.1, 0.08, 0.07];
  const antler: Rgb = [0.62, 0.54, 0.42];
  const parts: Mesh[] = [];
  const fur = (p: Vector3, n: Vector3): Rgb => {
    const v = 0.9 + fbm(p.x * 6, p.z * 6 + p.y * 5, 2, 61) * 0.2;
    if (p.z < -0.62 && n.z < -0.2) return white; // rump patch
    if (n.y < -0.55) return shade(pale, v); // belly
    return shade(coat, v * (0.92 + 0.1 * Math.max(0, n.y)));
  };
  const sphere = (pos: [number, number, number], s: [number, number, number], rot: [number, number, number] = [0, 0, 0]) =>
    parts.push(colorize(place(MeshBuilder.CreateSphere("b", { segments: 12, diameter: 1 }, scene), pos, rot, s), fur));
  sphere([0, 1.12, 0], [0.46, 0.52, 1.3]);
  sphere([0, 1.14, 0.38], [0.48, 0.58, 0.62]);
  sphere([0, 1.14, -0.42], [0.46, 0.54, 0.6]);
  // Neck, up and forward; a shaggy mane on stags.
  const neck = MeshBuilder.CreateCylinder("neck", { height: 0.75, diameterTop: 0.22, diameterBottom: stag ? 0.4 : 0.32, tessellation: 10 }, scene);
  parts.push(colorize(place(neck, [0, 1.52, 0.68], [0.62, 0, 0]), (p, n) => (stag && n.y < 0.2 && n.z > 0 ? shade(coat, 0.7) : fur(p, n))));
  // Head: skull and a tapering muzzle with a dark nose.
  parts.push(colorize(place(MeshBuilder.CreateSphere("head", { segments: 10, diameter: 1 }, scene), [0, 1.86, 0.92], [0.35, 0, 0], [0.24, 0.26, 0.36]), fur));
  parts.push(
    colorize(place(MeshBuilder.CreateCylinder("muzzle", { height: 0.34, diameterTop: 0.11, diameterBottom: 0.19, tessellation: 9 }, scene), [0, 1.76, 1.12], [1.95, 0, 0]), (p) => (p.z > 1.24 ? dark : shade(coat, 0.95))),
  );
  for (const s of [-1, 1]) {
    // Ears and eyes.
    parts.push(colorize(place(MeshBuilder.CreateSphere("ear", { segments: 6, diameter: 1 }, scene), [s * 0.14, 2.02, 0.84], [0.3, 0, s * 0.9], [0.07, 0.24, 0.12]), () => shade(coat, 0.85)));
    parts.push(colorize(place(MeshBuilder.CreateSphere("eye", { segments: 5, diameter: 0.05 }, scene), [s * 0.1, 1.9, 1.02]), () => dark));
  }
  // Short tail.
  parts.push(colorize(place(MeshBuilder.CreateSphere("tail", { segments: 6, diameter: 1 }, scene), [0, 1.26, -0.76], [0.5, 0, 0], [0.1, 0.18, 0.08]), () => shade(coat, 0.8)));
  if (stag) {
    for (const s of [-1, 1]) {
      // Main beam sweeping up and back, with tines forward and up.
      const beam = [new Vector3(s * 0.08, 2.0, 0.86), new Vector3(s * 0.22, 2.3, 0.8), new Vector3(s * 0.34, 2.62, 0.66), new Vector3(s * 0.38, 2.92, 0.5)];
      for (let i = 0; i < beam.length - 1; i++) {
        const a = beam[i];
        const b = beam[i + 1];
        const seg = MeshBuilder.CreateCylinder("beam", { height: Vector3.Distance(a, b), diameterBottom: 0.07 - i * 0.012, diameterTop: 0.055 - i * 0.012, tessellation: 5 }, scene);
        seg.position.y = Vector3.Distance(a, b) / 2;
        seg.bakeCurrentTransformIntoVertices();
        parts.push(colorize(alongAxis(seg, a, b.subtract(a)), () => antler));
        const tine = MeshBuilder.CreateCylinder("tine", { height: 0.24 - i * 0.03, diameterBottom: 0.04, diameterTop: 0.01, tessellation: 4 }, scene);
        tine.position.y = 0.12;
        tine.bakeCurrentTransformIntoVertices();
        parts.push(colorize(alongAxis(tine, b, new Vector3(s * 0.15, 0.5, 1)), () => antler));
      }
    }
  }
  return merge(parts, stag ? "stag" : "doe");
}

/** One leg, hanging down from the hip at the origin: thigh, slim shank, dark hoof. */
function buildLeg(scene: Scene): Mesh {
  const coat: Rgb = [0.33, 0.19, 0.1];
  const parts = [
    colorize(place(MeshBuilder.CreateCylinder("thigh", { height: 0.42, diameterTop: 0.2, diameterBottom: 0.1, tessellation: 7 }, scene), [0, -0.18, 0]), () => coat),
    colorize(place(MeshBuilder.CreateCylinder("shank", { height: 0.6, diameterTop: 0.08, diameterBottom: 0.055, tessellation: 6 }, scene), [0, -0.66, 0]), () => shade(coat, 1.15)),
    colorize(place(MeshBuilder.CreateCylinder("hoof", { height: 0.08, diameterTop: 0.06, diameterBottom: 0.08, tessellation: 6 }, scene), [0, -LEG_LENGTH + 0.04, 0.01]), () => [0.08, 0.07, 0.06]),
  ];
  return merge(parts, "deerLeg");
}

interface Deer {
  stag: boolean;
  scale: number;
  /** Running: a loop beside the road (along it, a turn, back further out, a turn) */
  run: { k0: number; side: number; d0: number; d1: number; len: number; speed: number; offset: number } | null;
  /** Standing still: place and heading */
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
  /** Slot in its body mesh's buffer and its first leg slot */
  slot: number;
  legSlot: number;
}

// ------------------------------------------------------------------ The forest

/**
 * Forest scenery and its obstacles: the fallen trees (solid, see
 * buildFallenTreeBodies), grass grown over the road, log cabins in their
 * clearings, and deer: herds running beside the road and a few standing
 * near the cabins. The deer run when the camera is near.
 */
export class Forest {
  readonly meshes: Mesh[] = [];
  readonly casters: Mesh[] = [];
  private readonly bodies: { node: TransformNode; bodies: PhysicsBody[] };
  private readonly deer: Deer[] = [];
  private readonly deerMeshes: { mesh: Mesh; buffer: Float32Array }[] = [];
  private readonly legMesh: Mesh;
  private readonly legBuffer: Float32Array;
  private time = 0;
  private readonly tmpM = new Matrix();
  private readonly tmpL = new Matrix();
  private readonly tmpR = new Matrix();
  private readonly tmpA = new Matrix();
  private readonly tmpV = new Vector3();
  private readonly tmpQ = new Quaternion();
  private readonly tmpS = new Vector3();
  private readonly tmpP = new Vector3();

  constructor(
    scene: Scene,
    readonly def: TrackDef,
    readonly spline: TrackSpline,
    readonly terrain: BuiltTerrain,
    q: QualityPreset,
    readonly layout: ForestLayout,
    sites: ForestSites,
    species: Partial<Record<SpeciesId, Mesh>>,
    night: boolean,
  ) {
    const rnd = mulberry32(777);
    const propsMat = new PBRMaterial("forestProps", scene);
    propsMat.albedoColor = Color3.White();
    propsMat.metallic = 0;
    propsMat.roughness = 0.85;
    propsMat.environmentIntensity = 0.55;
    const shadows = q.shadows === "cascaded";

    // ---- Fallen trees (looks) and their bodies.
    if (layout.trees.length) {
      const trees = merge(
        layout.trees.map((t, i) => buildFallenTree(scene, t, 900 + i * 17)),
        "fallenTrees",
      );
      trees.material = propsMat;
      trees.receiveShadows = true;
      trees.isPickable = false;
      trees.freezeWorldMatrix();
      this.meshes.push(trees);
      this.casters.push(trees);
    }
    this.bodies = buildFallenTreeBodies(scene, layout.trees);

    // ---- The forest beyond: simple solid trees filling the hills.
    this.buildBackdrop(scene, q, sites.clearings);

    // ---- Grass grown over the road: a mossy layer and tufts on it.
    this.buildRoadGrass(scene, species.grass ?? null, rnd);

    // ---- Log cabins.
    const glass = new PBRMaterial("cabinGlass", scene);
    glass.albedoColor = night ? new Color3(0.9, 0.7, 0.35) : new Color3(0.12, 0.16, 0.2);
    glass.emissiveColor = night ? new Color3(1, 0.7, 0.32) : new Color3(0.02, 0.025, 0.03);
    glass.metallic = 0.1;
    glass.roughness = 0.08;
    glass.environmentIntensity = 1.2;
    for (const kind of [0, 1]) {
      const list = sites.cabins.filter((c) => c.kind === kind);
      const { body, panes } = buildCabin(scene, kind);
      body.material = propsMat;
      panes.material = glass;
      for (const m of [body, panes]) {
        m.isPickable = false;
        m.receiveShadows = m === body;
        if (list.length) {
          m.thinInstanceAdd(list.map((c) => Matrix.Compose(new Vector3(1, 1, 1), Quaternion.RotationYawPitchRoll(c.yaw, 0, 0), new Vector3(c.x, c.y - 0.15, c.z))));
          m.alwaysSelectAsActiveMesh = true;
        } else m.isVisible = false;
        this.meshes.push(m);
      }
      if (list.length) this.casters.push(body);
    }

    // ---- Deer.
    const density = Math.max(0.5, Math.min(1, q.vegetationScale + 0.3));
    const n = spline.count;
    // Herds running beside the road, on the open strip behind the fence.
    const herds = Math.round(9 * density);
    for (let h = 0; h < herds; h++) {
      const k0 = Math.floor(((h + 0.2 + rnd() * 0.6) / herds) * n);
      const s = spline.sample(k0);
      const side = rnd() < 0.5 ? -1 : 1;
      const d0 = s.width / 2 + def.runoff + 1.2;
      const len = 110 + rnd() * 80;
      const speed = 9.5 + rnd() * 3.5;
      const size = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < size; i++) {
        this.deer.push({
          stag: i === 0 && rnd() < 0.7,
          scale: 1.1 + rnd() * 0.25,
          run: { k0, side, d0: d0 + (rnd() - 0.5) * 0.8, d1: d0 + 5 + rnd(), len, speed, offset: -i * (2.6 + rnd() * 1.4) - rnd() * 0.6 },
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          phase: rnd() * 10,
          slot: 0,
          legSlot: 0,
        });
      }
    }
    // A few standing by the cabins, watching the road.
    for (const c of sites.cabins) {
      if (rnd() < 0.4) continue;
      const count = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < count; i++) {
        const a = c.yaw + Math.PI / 2 + (rnd() - 0.5) * 1.5;
        const x = c.x + Math.sin(a) * (6 + rnd() * 3);
        const z = c.z + Math.cos(a) * (6 + rnd() * 3);
        this.deer.push({ stag: i === 0 && rnd() < 0.5, scale: 1.05 + rnd() * 0.25, run: null, x, y: terrain.heightAt(x, z), z, yaw: c.yaw + (rnd() - 0.5) * 1.2, phase: rnd() * 10, slot: 0, legSlot: 0 });
      }
    }
    const deerMat = new PBRMaterial("deerMat", scene);
    deerMat.albedoColor = Color3.White();
    deerMat.metallic = 0;
    deerMat.roughness = 0.75;
    deerMat.environmentIntensity = 0.55;
    for (const stag of [false, true]) {
      const list = this.deer.filter((d) => d.stag === stag);
      list.forEach((d, i) => (d.slot = i));
      const mesh = buildDeer(scene, stag);
      mesh.material = deerMat;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.alwaysSelectAsActiveMesh = true;
      const buffer = new Float32Array(Math.max(1, list.length) * 16);
      this.deerMeshes.push({ mesh, buffer });
      this.meshes.push(mesh);
      if (shadows) this.casters.push(mesh);
    }
    this.deer.forEach((d, i) => (d.legSlot = i * 4));
    this.legMesh = buildLeg(scene);
    this.legMesh.material = deerMat;
    this.legMesh.isPickable = false;
    this.legMesh.alwaysSelectAsActiveMesh = true;
    this.legBuffer = new Float32Array(Math.max(1, this.deer.length * 4) * 16);
    this.meshes.push(this.legMesh);
    if (shadows) this.casters.push(this.legMesh);
    this.poseAll(0, null);
    this.deerMeshes.forEach(({ mesh, buffer }, i) => {
      if (this.deer.some((d) => d.stag === (i === 1))) mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
      else mesh.isVisible = false;
    });
    if (this.deer.length) this.legMesh.thinInstanceSetBuffer("matrix", this.legBuffer, 16, false);
    else this.legMesh.isVisible = false;
  }

  /** Ground height beside the road: the verge and the bank below it, or the terrain. */
  private groundAt(k: number, lat: number): number {
    const s = this.spline.sample(k);
    const half = s.width / 2;
    const a = Math.abs(lat);
    const edge = half + this.def.runoff;
    const sign = Math.sign(lat) || 1;
    const atEdge = roadPoint(this.spline, k, sign * Math.min(a, edge)).y;
    let drop: number;
    if (a <= half) drop = 0;
    else if (a <= edge) drop = -0.1 * ((a - half) / Math.max(0.1, edge - half));
    else if (a <= edge + 2.5) drop = -0.1 - 0.8 * ((a - edge) / 2.5);
    else drop = -0.9 - 1.3 * Math.min(1, (a - edge - 2.5) / 3.5);
    const p = roadPoint(this.spline, k, lat);
    return Math.max(atEdge + drop, this.terrain.heightAt(p.x, p.z));
  }

  /** A running deer's place on its loop at path position u (m): along the road from k0, and out from the centre line. */
  private onLoop(r: NonNullable<Deer["run"]>, u: number): { along: number; lat: number } {
    const turnR = (r.d1 - r.d0) / 2;
    const arc = Math.PI * turnR;
    const P = 2 * r.len + 2 * arc;
    let s = ((u % P) + P) % P;
    if (s < r.len) return { along: s, lat: r.d0 };
    s -= r.len;
    if (s < arc) {
      const th = s / turnR;
      return { along: r.len + Math.sin(th) * turnR, lat: r.d0 + turnR - Math.cos(th) * turnR };
    }
    s -= arc;
    if (s < r.len) return { along: r.len - s, lat: r.d1 };
    s -= r.len;
    const th = s / turnR;
    return { along: -Math.sin(th) * turnR, lat: r.d1 - turnR + Math.cos(th) * turnR };
  }

  private worldOnLoop(r: NonNullable<Deer["run"]>, u: number, out: Vector3): Vector3 {
    const { along, lat } = this.onLoop(r, u);
    const sp = this.spline.spacing;
    const fk = r.k0 + along / sp;
    const k = Math.floor(fk);
    const f = fk - k;
    const a = roadPoint(this.spline, k, lat * r.side);
    const b = roadPoint(this.spline, k + 1, lat * r.side);
    out.set(a.x + (b.x - a.x) * f, 0, a.z + (b.z - a.z) * f);
    out.y = this.groundAt(Math.round(fk), lat * r.side);
    return out;
  }

  /** Writes deer d's body and leg matrices for time t. */
  private pose(d: Deer, t: number): void {
    let x = d.x;
    let y = d.y;
    let z = d.z;
    let yaw = d.yaw;
    let pitch = 0;
    let lift = 0;
    let gait = 0;
    if (d.run) {
      const u = t * d.run.speed + d.run.offset + d.phase;
      const p = this.worldOnLoop(d.run, u, this.tmpP);
      x = p.x;
      y = p.y;
      z = p.z;
      const q = this.worldOnLoop(d.run, u + 0.6, this.tmpV);
      yaw = Math.atan2(q.x - x, q.z - z);
      // Bounding gallop: about two strides a second, a leap and a nod each stride.
      gait = t * (1.8 + d.run.speed * 0.04) * Math.PI * 2 + d.phase;
      lift = Math.max(0, Math.sin(gait)) * 0.28 * d.scale;
      pitch = Math.cos(gait) * 0.12;
    }
    this.tmpS.set(d.scale, d.scale, d.scale);
    Quaternion.RotationYawPitchRollToRef(yaw, pitch, 0, this.tmpQ);
    this.tmpP.set(x, y - 0.04 + lift, z);
    Matrix.ComposeToRef(this.tmpS, this.tmpQ, this.tmpP, this.tmpM);
    const body = this.deerMeshes[d.stag ? 1 : 0];
    this.tmpM.copyToArray(body.buffer, d.slot * 16);
    // Legs: front pair and hind pair swing in turn (a bound), a little apart left and right.
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const sx = i % 2 ? 1 : -1;
      const hip = front ? HIP_FRONT : HIP_BACK;
      let swing = 0;
      if (d.run) swing = Math.sin(gait + (front ? 0 : Math.PI) + sx * 0.35) * (front ? 0.75 : 0.65);
      Matrix.RotationXToRef(swing, this.tmpR);
      Matrix.TranslationToRef(hip.x * sx, hip.y, hip.z, this.tmpL);
      this.tmpR.multiplyToRef(this.tmpL, this.tmpA);
      this.tmpA.multiplyToRef(this.tmpM, this.tmpL);
      this.tmpL.copyToArray(this.legBuffer, (d.legSlot + i) * 16);
    }
  }

  private poseAll(t: number, camera: Vector3 | null): boolean {
    let changed = false;
    for (const d of this.deer) {
      if (camera && !d.run) continue;
      if (camera && d.run) {
        const s = this.spline.sample(d.run.k0 + Math.round(d.run.len / 2 / this.spline.spacing));
        if ((s.pos.x - camera.x) ** 2 + (s.pos.z - camera.z) ** 2 > 320 * 320) continue;
      }
      this.pose(d, t);
      changed = true;
    }
    return changed;
  }

  update(dt: number, camera: Vector3): void {
    this.time += dt;
    if (!this.poseAll(this.time, camera)) return;
    for (const { mesh } of this.deerMeshes) if (mesh.isVisible) mesh.thinInstanceBufferUpdated("matrix");
    this.legMesh.thinInstanceBufferUpdated("matrix");
  }

  /**
   * The fallen tree a car's body is touching, if any: tested at its corners,
   * the middle of its sides and its nose, against each trunk (with its radius
   * at that point), and only below the top of the trunk.
   */
  treeHit(pos: Vector3, fwd: Vector3, right: Vector3, halfLength: number, halfWidth: number, bottom: number, index: number): FallenTree | null {
    const n = this.spline.count;
    for (const t of this.layout.trees) {
      // Only trees near this stretch of road.
      const dk = (((index - (t.k0 + t.k1) / 2) % n) + n * 1.5) % n - n / 2;
      if (Math.abs(dk) > 20) continue;
      for (const [a, b] of [
        [1, 0],
        [1, 1],
        [1, -1],
        [0, 1],
        [0, -1],
        [-1, 1],
        [-1, -1],
      ]) {
        const x = pos.x + fwd.x * halfLength * a + right.x * halfWidth * b;
        const z = pos.z + fwd.z * halfLength * a + right.z * halfWidth * b;
        const { d, f } = distanceToTrunk(t, x, z);
        const r = t.rBase + (t.rTip - t.rBase) * f;
        const topY = t.base.y + (t.tip.y - t.base.y) * f + r;
        if (d < r + 0.12 && bottom < topY) return t;
      }
    }
    return null;
  }

  /**
   * The forest away from the road, where the detailed trees stop: thousands
   * of cheap solid trees (a cone fir, a round broadleaf crown) so the hills
   * read as one forest. No alpha, one draw call per shape.
   */
  private buildBackdrop(scene: Scene, q: QualityPreset, clearings: Clearing[]): void {
    const rnd = mulberry32(2024);
    const firParts = [
      colorize(place(MeshBuilder.CreateCylinder("t", { height: 3, diameterTop: 0.25, diameterBottom: 0.4, tessellation: 5 }, scene), [0, 1.2, 0]), () => [0.25, 0.18, 0.12]),
      colorize(place(MeshBuilder.CreateCylinder("c", { height: 9, diameterTop: 0, diameterBottom: 4.6, tessellation: 7 }, scene), [0, 6, 0]), (p) => shade([0.1, 0.19, 0.11], 0.7 + 0.35 * (p.y - 1.5) / 9)),
      colorize(place(MeshBuilder.CreateCylinder("c2", { height: 7, diameterTop: 0, diameterBottom: 3.4, tessellation: 7 }, scene), [0, 10, 0]), (p) => shade([0.11, 0.2, 0.12], 0.75 + 0.3 * (p.y - 6.5) / 7)),
    ];
    const fir = merge(firParts, "backdropFir");
    const leafy = MeshBuilder.CreateIcoSphere("crown", { radius: 1, subdivisions: 2, flat: false, updatable: true }, scene);
    {
      const pos = leafy.getVerticesData(VertexBuffer.PositionKind)!;
      for (let i = 0; i < pos.length; i += 3) {
        const k = 0.85 + fbm(pos[i] * 2, pos[i + 2] * 2 + pos[i + 1], 2, 7) * 0.3;
        pos[i] *= 4.2 * k;
        pos[i + 1] *= 3.4 * k;
        pos[i + 2] *= 4.2 * k;
      }
      leafy.updateVerticesData(VertexBuffer.PositionKind, pos);
      leafy.createNormals(true);
    }
    place(leafy, [0, 7.5, 0]);
    colorize(leafy, (p, n) => shade([0.15, 0.25, 0.09], 0.6 + 0.45 * Math.max(0, n.y) + (p.y - 7.5) * 0.04));
    const oak = merge([leafy, colorize(place(MeshBuilder.CreateCylinder("t", { height: 5, diameterTop: 0.3, diameterBottom: 0.55, tessellation: 5 }, scene), [0, 2.2, 0]), () => [0.24, 0.18, 0.12])], "backdropOak");
    const mat = new PBRMaterial("backdropTrees", scene);
    mat.albedoColor = Color3.White();
    mat.metallic = 0;
    mat.roughness = 0.95;
    mat.environmentIntensity = 0.35;
    const target = Math.round(7000 * Math.max(0.35, Math.min(1.2, q.vegetationScale)));
    const firs: Matrix[] = [];
    const oaks: Matrix[] = [];
    const range = 950;
    for (let tries = 0; tries < target * 4 && firs.length + oaks.length < target; tries++) {
      // Mostly on the slopes seen from the road, a few further off.
      let x: number;
      let z: number;
      if (rnd() < 0.8) {
        const s = this.spline.samples[Math.floor(rnd() * this.spline.count)];
        const flat = Math.hypot(s.right.x, s.right.z) || 1;
        const d = (rnd() < 0.5 ? -1 : 1) * (75 + rnd() ** 1.4 * 260);
        x = s.pos.x + (s.right.x / flat) * d + (rnd() - 0.5) * 30;
        z = s.pos.z + (s.right.z / flat) * d + (rnd() - 0.5) * 30;
      } else {
        x = (rnd() * 2 - 1) * range;
        z = (rnd() * 2 - 1) * range;
      }
      if (this.spline.distanceToCenter(x, z, 80).d < 75) continue;
      if (clearings.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 6) ** 2)) continue;
      if (this.terrain.slopeAt(x, z) > 0.65) continue;
      // Thick stands with a few gaps.
      if (fbm(x / 70, z / 70, 2, 517) < 0.3) continue;
      const h = this.terrain.heightAt(x, z);
      const sc = 0.8 + rnd() * 0.6;
      const m = Matrix.Compose(new Vector3(sc * (0.9 + rnd() * 0.2), sc * (0.85 + rnd() * 0.35), sc * (0.9 + rnd() * 0.2)), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0, 0), new Vector3(x, h - 0.3, z));
      // Firs on the high ground, broadleaves lower down, mixed in between.
      (rnd() < 0.35 + Math.min(0.5, Math.max(0, (h - 45) / 80)) ? firs : oaks).push(m);
    }
    for (const [mesh, list] of [
      [fir, firs],
      [oak, oaks],
    ] as [Mesh, Matrix[]][]) {
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      if (list.length) mesh.thinInstanceAdd(list);
      else mesh.isVisible = false;
      this.meshes.push(mesh);
    }
  }

  /** Grass over the asphalt: a mossy layer following the road with a ragged edge, and tufts on it. */
  private buildRoadGrass(scene: Scene, tuft: Mesh | null, rnd: () => number): void {
    const patches = this.layout.grass;
    if (!patches.length) return;
    const tex = new DynamicTexture("roadGrassTex", { width: 256, height: 256 }, scene, true);
    const g = tex.getContext() as CanvasRenderingContext2D;
    const r2 = mulberry32(313);
    g.fillStyle = "#5b8a2c";
    g.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 2600; k++) {
      const x = r2() * 256;
      const y = r2() * 256;
      const c = ["#4b7524", "#6a9a34", "#78a83e", "#3d6020", "#8ab04e", "#5f7a2e"][Math.floor(r2() * 6)];
      g.strokeStyle = c;
      g.lineWidth = 1 + r2() * 1.5;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r2() - 0.5) * 6, y - 3 - r2() * 7);
      g.stroke();
    }
    tex.update();
    tex.wrapU = tex.wrapV = 1;
    const mat = new PBRMaterial("roadGrass", scene);
    mat.albedoTexture = tex;
    mat.metallic = 0;
    mat.roughness = 0.95;
    mat.environmentIntensity = 0.4;
    mat.zOffset = -2;
    mat.useAlphaFromAlbedoTexture = false;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const tufts: Matrix[] = [];
    const cols = 7;
    for (const p of patches) {
      const base = positions.length / 3;
      const rows = p.k1 - p.k0 + 1;
      const seed = p.k0;
      for (let j = 0; j < rows; j++) {
        const k = p.k0 + j;
        const s = this.spline.sample(k);
        const along = j / (rows - 1);
        for (let i = 0; i < cols; i++) {
          const across = i / (cols - 1);
          const lat = p.lat + (across * 2 - 1) * p.halfWidth;
          const half = s.width / 2;
          const latC = Math.max(-half - 0.6, Math.min(half + 0.6, lat));
          const pt = roadPoint(this.spline, k, latC);
          positions.push(pt.x + s.up.x * 0.02, pt.y + s.up.y * 0.02, pt.z + s.up.z * 0.02);
          uvs.push(latC / 2.5, (s.dist % 1000) / 2.5);
          // Ragged soft edge: fades out at the patch's ends and sides, with noise.
          const edge = Math.min(1, Math.min(along, 1 - along) * 5, Math.min(across, 1 - across) * 3.2);
          const ragged = fbm(k * 0.35, i * 0.9, 2, seed) - 0.35;
          const a = Math.max(0, Math.min(1, edge * 2.2 + ragged * 1.1 - 0.2));
          colors.push(1, 1, 1, a);
        }
      }
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const a = base + j * cols + i;
          indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
        }
      }
      // Tufts: thick in the middle of the patch.
      const area = (p.k1 - p.k0) * this.spline.spacing * p.halfWidth * 2;
      for (let t = 0; t < area * 2.2; t++) {
        const fj = rnd();
        const fi = (rnd() + rnd()) / 2;
        const k = p.k0 + Math.round(fj * (p.k1 - p.k0));
        const middle = Math.min(fj, 1 - fj) * 2 * (1 - Math.abs(fi * 2 - 1));
        if (rnd() > middle * 2.2) continue;
        const lat = p.lat + (fi * 2 - 1) * p.halfWidth * 0.85;
        const pt = roadPoint(this.spline, k, lat);
        const sc = 0.5 + rnd() * 0.6;
        tufts.push(Matrix.Compose(new Vector3(sc, sc * (0.7 + rnd() * 0.5), sc), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0, 0), new Vector3(pt.x, pt.y - 0.02, pt.z)));
      }
    }
    const mesh = new Mesh("roadGrass", scene);
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    // Face up whatever the winding came out as.
    for (let i = 1; i < normals.length; i += 3) {
      if (normals[i] < 0) {
        normals[i - 1] *= -1;
        normals[i] *= -1;
        normals[i + 1] *= -1;
      }
    }
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.colors = colors;
    vd.applyToMesh(mesh);
    mesh.hasVertexAlpha = true;
    mesh.material = mat;
    mat.backFaceCulling = false;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    this.meshes.push(mesh);
    if (tuft && tufts.length) tuft.thinInstanceAdd(tufts);
  }

  dispose(): void {
    for (const b of this.bodies.bodies) b.dispose();
    this.bodies.node.dispose();
    for (const m of this.meshes) m.dispose();
  }
}
