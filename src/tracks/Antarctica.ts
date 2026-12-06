import { Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, Vector3, VertexBuffer } from "@babylonjs/core";
import { fbm, mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { BuiltTerrain } from "./Terrain";
import type { QualityPreset } from "../graphics/Quality";

export type Rgb = [number, number, number];

/** Paints every vertex from its position and normal (vertex colours). */
export function colorize(mesh: Mesh, fn: (p: Vector3, n: Vector3) => Rgb): Mesh {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const nrm = mesh.getVerticesData(VertexBuffer.NormalKind)!;
  const count = pos.length / 3;
  const colors = new Float32Array(count * 4);
  const p = new Vector3();
  const n = new Vector3();
  for (let i = 0; i < count; i++) {
    p.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    n.set(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
    const c = fn(p, n);
    colors.set([c[0], c[1], c[2], 1], i * 4);
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  return mesh;
}

/** Bakes position/rotation/scale into the vertices so parts can be merged. */
export function place(mesh: Mesh, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]): Mesh {
  mesh.scaling.set(...scale);
  mesh.rotation.set(...rot);
  mesh.position.set(...pos);
  mesh.bakeCurrentTransformIntoVertices();
  return mesh;
}

export function merge(parts: Mesh[], name: string): Mesh {
  const m = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  m.name = name;
  return m;
}

const BLACK: Rgb = [0.035, 0.037, 0.045];
const WHITE: Rgb = [0.93, 0.93, 0.9];

export type PenguinKind = "emperor" | "king" | "adelie" | "chick";

/** Height of each kind (m) before the per-bird variation. */
export const PENGUIN_HEIGHT: Record<PenguinKind, number> = { emperor: 1.15, king: 0.95, adelie: 0.66, chick: 0.48 };

/**
 * One penguin, 1 unit tall, feet at the origin, facing +z: an upright body
 * with a white belly, black back and head, flippers, beak and feet. Emperor
 * and king penguins get their golden ear patches and a coloured bill; the
 * chick is a fluffy grey ball with the emperor chick's white face.
 */
export function buildPenguin(scene: Scene, kind: PenguinKind): Mesh {
  const parts: Mesh[] = [];
  const seg = 12;
  if (kind === "chick") {
    const down: Rgb = [0.56, 0.55, 0.53];
    parts.push(
      colorize(place(MeshBuilder.CreateSphere("b", { segments: seg, diameter: 1 }, scene), [0, 0.34, 0], [0, 0, 0], [0.56, 0.66, 0.52]), (p) => {
        const v = 0.92 + fbm(p.x * 9, p.y * 9 + p.z * 7, 2, 71) * 0.16;
        return [down[0] * v, down[1] * v, down[2] * v];
      }),
    );
    parts.push(
      colorize(place(MeshBuilder.CreateSphere("h", { segments: seg, diameter: 1 }, scene), [0, 0.74, 0.02], [0, 0, 0], [0.33, 0.3, 0.31]), (_p, n) =>
        n.z > 0.15 && n.y < 0.75 ? WHITE : BLACK,
      ),
    );
    parts.push(colorize(place(MeshBuilder.CreateCylinder("k", { diameterTop: 0, diameterBottom: 0.05, height: 0.1, tessellation: 6 }, scene), [0, 0.74, 0.19], [Math.PI / 2, 0, 0]), () => BLACK));
    for (const s of [-1, 1]) {
      parts.push(colorize(place(MeshBuilder.CreateSphere("f", { segments: 6, diameter: 1 }, scene), [s * 0.27, 0.36, 0], [0, 0, s * 0.35], [0.07, 0.28, 0.14]), () => down));
      parts.push(colorize(place(MeshBuilder.CreateSphere("ft", { segments: 6, diameter: 1 }, scene), [s * 0.09, 0.02, 0.1], [0, 0, 0], [0.12, 0.04, 0.16]), () => BLACK));
    }
    return merge(parts, "penguin_chick");
  }

  const patch: Rgb | null = kind === "emperor" ? [1, 0.78, 0.22] : kind === "king" ? [1, 0.5, 0.08] : null;
  const slim = kind === "adelie" ? 1.08 : 1;
  // Body: belly white, back black; emperor and king have a golden upper chest.
  parts.push(
    colorize(place(MeshBuilder.CreateSphere("b", { segments: seg, diameter: 1 }, scene), [0, 0.43, 0], [0.05, 0, 0], [0.42 * slim, 0.8, 0.36 * slim]), (p, n) => {
      const belly = n.z > 0.18 - Math.abs(n.x) * 0.1 && p.y < 0.78;
      if (!belly) return BLACK;
      if (patch && p.y > 0.6) {
        const k = Math.min(1, (p.y - 0.6) / 0.15) * 0.55;
        return [WHITE[0] + (patch[0] - WHITE[0]) * k, WHITE[1] + (patch[1] - WHITE[1]) * k, WHITE[2] + (patch[2] - WHITE[2]) * k];
      }
      return WHITE;
    }),
  );
  // Head with ear patches.
  parts.push(
    colorize(place(MeshBuilder.CreateSphere("h", { segments: seg, diameter: 1 }, scene), [0, 0.87, 0.03], [0, 0, 0], [0.25, 0.24, 0.26]), (_p, n) => {
      if (patch && Math.abs(n.x) > 0.55 && n.y < 0.35 && n.z > -0.4) return patch;
      // Adélie: the white eye ring.
      if (kind === "adelie" && Math.abs(n.x) > 0.5 && Math.abs(n.y - 0.35) < 0.12 && n.z > 0.25) return WHITE;
      return BLACK;
    }),
  );
  // Beak, pointing forward; the lower edge is coloured on emperor and king.
  const bill: Rgb = kind === "king" ? [1, 0.42, 0.12] : kind === "emperor" ? [0.95, 0.55, 0.3] : BLACK;
  const beakLen = kind === "adelie" ? 0.09 : 0.16;
  parts.push(
    colorize(place(MeshBuilder.CreateCylinder("k", { diameterTop: 0, diameterBottom: 0.055, height: beakLen, tessellation: 8 }, scene), [0, 0.85, 0.14 + beakLen / 2], [Math.PI / 2 + 0.25, 0, 0]), (p) =>
      p.y < 0.84 ? bill : BLACK,
    ),
  );
  // Flippers (black outside, white inside) and feet.
  for (const s of [-1, 1]) {
    parts.push(
      colorize(place(MeshBuilder.CreateSphere("f", { segments: 8, diameter: 1 }, scene), [s * 0.22 * slim, 0.5, -0.01], [0.1, 0, s * 0.22], [0.045, 0.36, 0.13]), (_p, n) =>
        n.x * s < -0.2 ? WHITE : BLACK,
      ),
    );
    const foot: Rgb = kind === "adelie" ? [0.85, 0.55, 0.55] : BLACK;
    parts.push(colorize(place(MeshBuilder.CreateSphere("ft", { segments: 6, diameter: 1 }, scene), [s * 0.08, 0.02, 0.08], [0, 0, 0], [0.1, 0.04, 0.16]), () => foot));
  }
  return merge(parts, `penguin_${kind}`);
}

interface Bird {
  kind: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  phase: number;
  /** Waddling walkers go back and forth along a short path */
  walk: { dx: number; dz: number; len: number; speed: number } | null;
}

/** An irregular flat-topped (tabular) iceberg, or a jagged pinnacle one. */
function buildIceberg(scene: Scene, seed: number, tabular: boolean): Mesh {
  const m = tabular
    ? MeshBuilder.CreateCylinder("berg", { diameterTop: 1.8, diameterBottom: 2, height: 1, tessellation: 14, subdivisions: 4, updatable: true }, scene)
    : MeshBuilder.CreateIcoSphere("berg", { radius: 1, subdivisions: 3, flat: false, updatable: true }, scene);
  const pos = m.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const a = Math.atan2(z, x);
    const n = fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + y * 1.5, 3, seed) - 0.5;
    if (tabular) {
      const k = 1 + n * 0.7;
      pos[i] = x * k;
      pos[i + 2] = z * k;
    } else {
      const k = 1 + n * 1.1;
      pos[i] = x * k;
      pos[i + 1] = Math.max(-0.6, y * k * (y > 0 ? 1.4 : 0.6));
      pos[i + 2] = z * k;
    }
  }
  m.updateVerticesData(VertexBuffer.PositionKind, pos);
  m.createNormals(true);
  // White above, glacier blue below and in the crevices.
  colorize(m, (p, n) => {
    const blue = Math.max(0, Math.min(1, 0.55 - p.y * 0.9 + (1 - Math.abs(n.y)) * 0.25));
    const v = 0.9 + fbm(p.x * 3, p.z * 3 + p.y * 4, 2, seed + 9) * 0.18;
    return [(0.95 - blue * 0.35) * v, (0.97 - blue * 0.2) * v, 1.0 * v];
  });
  return m;
}

/** Red research huts, a radome and an antenna mast (one mesh). */
function buildStation(scene: Scene): Mesh {
  const red: Rgb = [0.72, 0.1, 0.08];
  const parts: Mesh[] = [];
  for (const [x, z, l] of [
    [0, 0, 9],
    [11, 2, 6],
    [-9, 4, 6],
  ] as [number, number, number][]) {
    parts.push(colorize(place(MeshBuilder.CreateBox("hut", { width: l, height: 3, depth: 3.4 }, scene), [x, 1.6, z]), (p) => (p.y > 2.9 ? WHITE : red)));
    parts.push(colorize(place(MeshBuilder.CreateBox("legs", { width: l - 0.4, height: 0.3, depth: 3 }, scene), [x, 0.1, z]), () => [0.3, 0.3, 0.32]));
  }
  parts.push(colorize(place(MeshBuilder.CreateSphere("dome", { segments: 14, diameter: 4.4, slice: 0.55 }, scene), [-4, 3, -4.5]), () => WHITE));
  parts.push(colorize(place(MeshBuilder.CreateCylinder("base", { diameter: 2.6, height: 3, tessellation: 12 }, scene), [-4, 1.5, -4.5]), () => red));
  parts.push(colorize(place(MeshBuilder.CreateCylinder("mast", { diameter: 0.18, height: 14, tessellation: 6 }, scene), [6, 7, -3]), () => [0.8, 0.8, 0.82]));
  for (let k = 0; k < 4; k++) {
    parts.push(colorize(place(MeshBuilder.CreateBox("arm", { width: 1.6, height: 0.08, depth: 0.08 }, scene), [6, 8 + k * 1.6, -3], [0, k * 0.8, 0]), () => (k % 2 ? red : WHITE)));
  }
  return merge(parts, "station");
}

/**
 * Antarctic scenery: penguin colonies watching the race (emperors with
 * chicks, kings, Adélies, each bird a slightly different size), a column of
 * penguins waddling across the snow, tabular icebergs and floes in the sea,
 * and a research station. Penguins waddle when the camera is near.
 */
export class Antarctica {
  readonly meshes: Mesh[] = [];
  readonly casters: Mesh[] = [];
  private readonly birds: Bird[] = [];
  private readonly kinds: { mesh: Mesh; buffer: Float32Array; birds: Bird[] }[] = [];
  private time = 0;
  private frame = 0;
  private readonly tmpM = new Matrix();
  private readonly tmpQ = new Quaternion();
  private readonly tmpS = new Vector3();
  private readonly tmpP = new Vector3();

  constructor(scene: Scene, def: TrackDef, spline: TrackSpline, terrain: BuiltTerrain, q: QualityPreset) {
    const rnd = mulberry32(4242);
    const wallLat = (w: number) => w / 2 + def.runoff - 0.2;
    const density = Math.max(0.5, q.vegetationScale);
    const kinds: PenguinKind[] = ["emperor", "king", "adelie", "chick"];

    const ground = (x: number, z: number) => {
      const h = terrain.heightAt(x, z);
      return h > 1.5 && terrain.slopeAt(x, z) < 0.4 ? h : null;
    };
    /** A point beside the track: fraction f of the lap, side ±1, distance beyond the barrier. */
    const beside = (f: number, side: number, extra: number) => {
      const s = spline.samples[Math.floor(f * spline.count) % spline.count];
      const flat = Math.hypot(s.right.x, s.right.z) || 1;
      const d = wallLat(s.width) + extra;
      return {
        x: s.pos.x + (s.right.x / flat) * d * side,
        z: s.pos.z + (s.right.z / flat) * d * side,
        // Facing the track
        yaw: Math.atan2(-(s.right.x / flat) * side, -(s.right.z / flat) * side),
        tx: s.tangent.x,
        tz: s.tangent.z,
      };
    };
    const tooClose = (x: number, z: number) => {
      const near = spline.distanceToCenter(x, z, 60);
      return near.index >= 0 && near.d < spline.samples[near.index].width / 2 + def.runoff + 2.5;
    };
    const addBird = (kind: PenguinKind, x: number, z: number, yaw: number, walk: Bird["walk"] = null) => {
      const h = ground(x, z);
      if (h === null || tooClose(x, z)) return;
      this.birds.push({ kind: kinds.indexOf(kind), x, y: h, z, yaw, scale: PENGUIN_HEIGHT[kind] * (0.86 + rnd() * 0.28), phase: rnd() * 100, walk });
    };

    // ---- Colonies along the track, each mostly one species.
    const colonies: { f: number; mix: [PenguinKind, number][] }[] = [
      { f: 0.06, mix: [["emperor", 0.65], ["chick", 0.35]] },
      { f: 0.2, mix: [["adelie", 1]] },
      { f: 0.34, mix: [["king", 0.85], ["chick", 0.15]] },
      { f: 0.5, mix: [["emperor", 0.6], ["chick", 0.4]] },
      { f: 0.64, mix: [["adelie", 0.7], ["king", 0.3]] },
      { f: 0.79, mix: [["emperor", 0.7], ["chick", 0.3]] },
      { f: 0.92, mix: [["king", 0.5], ["adelie", 0.5]] },
    ];
    colonies.forEach((c, i) => {
      const side = i % 2 ? 1 : -1;
      const centre = beside(c.f, side, 9 + rnd() * 8);
      const n = Math.round((22 + rnd() * 18) * density);
      for (let k = 0; k < n; k++) {
        let r = rnd();
        let kind = c.mix[0][0];
        for (const [kk, w] of c.mix) {
          if (r < w) {
            kind = kk;
            break;
          }
          r -= w;
        }
        const a = rnd() * Math.PI * 2;
        const d = Math.sqrt(rnd()) * 11;
        // Chicks huddle next to the adults; everyone mostly watches the road.
        addBird(kind, centre.x + Math.cos(a) * d, centre.z + Math.sin(a) * d * 0.7, centre.yaw + (rnd() - 0.5) * 1.6);
      }
    });
    // ---- Penguins instead of trees: small groups all over the snowfields,
    // thickest near the road, like the forests on the other maps.
    const keepOut = def.width / 2 + def.runoff + 4;
    const mixes: [PenguinKind, PenguinKind][] = [
      ["emperor", "chick"],
      ["king", "king"],
      ["adelie", "adelie"],
      ["emperor", "emperor"],
      ["king", "chick"],
    ];
    const groups = Math.round(120 * density);
    for (let g = 0; g < groups; g++) {
      let x: number;
      let z: number;
      let yaw: number;
      if (g < groups * 0.75) {
        const p = beside(rnd(), rnd() < 0.5 ? -1 : 1, keepOut - def.width / 2 - def.runoff + 2 + rnd() ** 1.6 * 150);
        x = p.x + (rnd() - 0.5) * 10;
        z = p.z + (rnd() - 0.5) * 10;
        yaw = p.yaw + (rnd() - 0.5) * 2.2;
      } else {
        x = (rnd() * 2 - 1) * 700;
        z = (rnd() * 2 - 1) * 700;
        yaw = rnd() * Math.PI * 2;
      }
      const mix = mixes[Math.floor(rnd() * mixes.length)];
      const size = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < size; k++) {
        const a = rnd() * Math.PI * 2;
        const d = rnd() * 2.5;
        addBird(k === 0 || rnd() < 0.6 ? mix[0] : mix[1], x + Math.cos(a) * d, z + Math.sin(a) * d, yaw + (rnd() - 0.5) * 1.2);
      }
    }
    // ---- A column of emperors waddling across the snow beside two straights.
    for (const f of [0.13, 0.57]) {
      const p = beside(f, f < 0.5 ? 1 : -1, 16);
      const len = Math.hypot(p.tx, p.tz) || 1;
      const dx = p.tx / len;
      const dz = p.tz / len;
      for (let k = 0; k < 9; k++) {
        addBird(k % 4 === 3 ? "chick" : "emperor", p.x - dx * k * 1.6, p.z - dz * k * 1.6, 0, { dx, dz, len: 26, speed: 0.55 });
      }
    }

    const mat = new PBRMaterial("penguinMat", scene);
    mat.albedoColor = Color3.White();
    mat.metallic = 0;
    mat.roughness = 0.55;
    mat.environmentIntensity = 0.6;
    kinds.forEach((kind, ki) => {
      const birds = this.birds.filter((b) => b.kind === ki);
      const mesh = buildPenguin(scene, kind);
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = true;
      const buffer = new Float32Array(Math.max(1, birds.length) * 16);
      this.kinds.push({ mesh, buffer, birds });
      birds.forEach((b, i) => this.pose(b, 0, buffer, i));
      if (birds.length) mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
      else mesh.isVisible = false;
      this.meshes.push(mesh);
      if (q.shadows === "cascaded") this.casters.push(mesh);
    });

    // ---- Icebergs and floes in the sea (south of the ice cliff).
    const iceMat = new PBRMaterial("iceMat", scene);
    iceMat.albedoColor = Color3.White();
    iceMat.metallic = 0;
    iceMat.roughness = 0.3;
    iceMat.environmentIntensity = 1.1;
    const bergs = [buildIceberg(scene, 11, true), buildIceberg(scene, 23, true), buildIceberg(scene, 37, false)];
    const bergMats: Matrix[][] = [[], [], []];
    const floes: Matrix[] = [];
    for (let tries = 0; tries < 900 && bergMats.flat().length < 22; tries++) {
      const x = (rnd() * 2 - 1) * 1400;
      const z = -480 - rnd() * 1100;
      if (terrain.heightAt(x, z) > -6) continue;
      const t = Math.floor(rnd() * 3);
      const size = t === 2 ? 12 + rnd() * 20 : 25 + rnd() * 55;
      const height = t === 2 ? size * (0.8 + rnd() * 0.6) : 9 + rnd() * 16;
      const yOff = t === 2 ? height * 0.25 : height * 0.35;
      bergMats[t].push(Matrix.Compose(new Vector3(size, t === 2 ? height / 2 : height, size * (0.6 + rnd() * 0.6)), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0, 0), new Vector3(x, yOff, z)));
    }
    for (let tries = 0; tries < 1500 && floes.length < Math.round(70 * density); tries++) {
      const x = (rnd() * 2 - 1) * 900;
      const z = -400 - rnd() * 300;
      const h = terrain.heightAt(x, z);
      if (h > -2.5) continue;
      const s = 2 + rnd() * 7;
      floes.push(Matrix.Compose(new Vector3(s, 0.5, s * (0.5 + rnd() * 0.7)), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0, 0), new Vector3(x, 0.05, z)));
    }
    const floe = buildIceberg(scene, 51, true);
    [...bergs, floe].forEach((m, i) => {
      const list = i < 3 ? bergMats[i] : floes;
      m.material = iceMat;
      m.isPickable = false;
      m.alwaysSelectAsActiveMesh = true;
      if (list.length) m.thinInstanceAdd(list);
      else m.isVisible = false;
      this.meshes.push(m);
    });

    // ---- Research station by the start, on the inland side.
    const station = buildStation(scene);
    const stationMat = new PBRMaterial("stationMat", scene);
    stationMat.albedoColor = Color3.White();
    stationMat.metallic = 0.1;
    stationMat.roughness = 0.6;
    station.material = stationMat;
    for (const side of [1, -1]) {
      const p = beside(0.97, side, 22);
      const h = ground(p.x, p.z);
      if (h === null || tooClose(p.x, p.z) || terrain.heightAt(p.x, p.z) < terrain.heightAt(beside(0.97, -side, 22).x, beside(0.97, -side, 22).z)) continue;
      station.position.set(p.x, h - 0.2, p.z);
      station.rotation.y = p.yaw;
      break;
    }
    if (station.position.lengthSquared() === 0) station.setEnabled(false);
    station.isPickable = false;
    station.receiveShadows = true;
    station.freezeWorldMatrix();
    this.meshes.push(station);
    this.casters.push(station);
  }

  /** Writes bird b's matrix at time t into slot i of the buffer. */
  private pose(b: Bird, t: number, buffer: Float32Array, i: number): void {
    let x = b.x;
    let z = b.z;
    let yaw = b.yaw;
    let roll = Math.sin(t * 1.3 + b.phase) * 0.03;
    let lift = 0;
    if (b.walk) {
      // Back and forth along the path, turning round at each end.
      const w = b.walk;
      const s = (t * w.speed + b.phase) % (w.len * 2);
      const fwd = s < w.len;
      const d = fwd ? s : w.len * 2 - s;
      x += w.dx * d;
      z += w.dz * d;
      yaw = Math.atan2(fwd ? w.dx : -w.dx, fwd ? w.dz : -w.dz);
      const step = t * 7 + b.phase;
      roll = Math.sin(step) * 0.17;
      lift = Math.abs(Math.cos(step)) * 0.025 * b.scale;
    } else if (b.kind === 3) {
      // Chicks bob about impatiently.
      lift = Math.max(0, Math.sin(t * 3 + b.phase)) * 0.03;
      roll = Math.sin(t * 2.1 + b.phase) * 0.07;
    }
    this.tmpS.set(b.scale, b.scale, b.scale);
    Quaternion.RotationYawPitchRollToRef(yaw, 0, roll, this.tmpQ);
    this.tmpP.set(x, b.y - 0.05 + lift, z);
    Matrix.ComposeToRef(this.tmpS, this.tmpQ, this.tmpP, this.tmpM);
    this.tmpM.copyToArray(buffer, i * 16);
  }

  /** Waddling: re-poses the birds near the camera (every other frame). */
  update(dt: number, camera: Vector3): void {
    this.time += dt;
    if (this.frame++ % 2) return;
    for (const k of this.kinds) {
      if (!k.birds.length) continue;
      let changed = false;
      k.birds.forEach((b, i) => {
        const dx = b.x - camera.x;
        const dz = b.z - camera.z;
        if (dx * dx + dz * dz > 260 * 260) return;
        this.pose(b, this.time, k.buffer, i);
        changed = true;
      });
      if (changed) k.mesh.thinInstanceBufferUpdated("matrix");
    }
  }

  get penguinCount(): number {
    return this.birds.length;
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.material?.dispose();
      m.dispose();
    }
  }
}
