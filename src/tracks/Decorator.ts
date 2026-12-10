import { Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, Vector3, VertexBuffer } from "@babylonjs/core";
import { fbm, mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { BuiltTerrain } from "./Terrain";
import type { QualityPreset } from "../graphics/Quality";
import { createVegetation, type SpeciesId } from "./Vegetation";

type Rgb = [number, number, number];

function paint(mesh: Mesh, color: Rgb, variation = 0.12, seed = 1): Mesh {
  const count = mesh.getTotalVertices();
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const v = 1 - variation / 2 + fbm(pos[i * 3] * 1.3, pos[i * 3 + 2] * 1.3 + pos[i * 3 + 1], 2, seed) * variation;
    colors[i * 4] = color[0] * v;
    colors[i * 4 + 1] = color[1] * v;
    colors[i * 4 + 2] = color[2] * v;
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  return mesh;
}

/** Noise-displaced sphere for foliage and rocks. */
function blob(scene: Scene, radius: number, subdiv: number, roughness: number, scale: Vector3, seed: number): Mesh {
  const m = MeshBuilder.CreateIcoSphere("blob", { radius, subdivisions: subdiv, updatable: true, flat: false }, scene);
  const pos = m.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n = fbm(x * 1.7 + seed, z * 1.7 + y * 1.3, 3, seed) - 0.5;
    const k = 1 + n * roughness;
    pos[i] = x * k * scale.x;
    pos[i + 1] = y * k * scale.y;
    pos[i + 2] = z * k * scale.z;
  }
  m.updateVerticesData(VertexBuffer.PositionKind, pos);
  m.createNormals(true);
  return m;
}

function merge(parts: Mesh[], name: string): Mesh {
  const m = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  m.name = name;
  return m;
}

function makeRock(scene: Scene, color: Rgb): Mesh {
  const r = paint(blob(scene, 1, 2, 0.9, new Vector3(1.6, 0.9, 1.3), 23), color, 0.3, 24);
  r.position.y = 0.2;
  r.bakeCurrentTransformIntoVertices();
  return r;
}

function makeColumn(scene: Scene, height: number): Mesh {
  const stone: Rgb = [0.84, 0.79, 0.68];
  const base = paint(MeshBuilder.CreateBox("b", { width: 1.3, height: 0.4, depth: 1.3 }, scene), stone, 0.15);
  base.position.y = 0.2;
  base.bakeCurrentTransformIntoVertices();
  const shaft = paint(MeshBuilder.CreateCylinder("s", { height, diameterBottom: 0.95, diameterTop: 0.82, tessellation: 14 }, scene), stone, 0.2, 5);
  shaft.position.y = 0.4 + height / 2;
  shaft.bakeCurrentTransformIntoVertices();
  const parts = [base, shaft];
  if (height > 5) {
    const cap = paint(MeshBuilder.CreateBox("c", { width: 1.35, height: 0.45, depth: 1.35 }, scene), stone, 0.15);
    cap.position.y = 0.4 + height + 0.22;
    cap.bakeCurrentTransformIntoVertices();
    parts.push(cap);
  }
  return merge(parts, "column");
}

export interface DecorResult {
  meshes: Mesh[];
  /** Meshes that should cast shadows (big trees and ruins) */
  casters: Mesh[];
  /** The plant meshes by species (to add more instances of one, e.g. grass on the road) */
  species: Partial<Record<SpeciesId, Mesh>>;
}

/** A round spot kept free of plants and rocks (a clearing for a house). */
export interface Clearing {
  x: number;
  z: number;
  r: number;
}

/**
 * Scatters vegetation, rocks and Roman ruins over the terrain using thin
 * instances (one draw call per object type).
 */
export function decorate(scene: Scene, def: TrackDef, spline: TrackSpline, terrain: BuiltTerrain, q: QualityPreset, clearings: Clearing[] = []): DecorResult {
  const rnd = mulberry32(1234);
  const env = def.environment;
  const sea = env.seaLevel ?? -1000;
  // The forest comes right up to the road (a strip behind the barrier stays
  // open: the deer run there).
  const forest = !!env.forest;
  const keepOut = def.width / 2 + def.runoff + (forest ? 2.5 : 4) + (def.environment.decorKeepOut ?? 0);
  const inClearing = (x: number, z: number) => clearings.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r);

  const flora = env.flora;
  const speciesBase: { id: SpeciesId; count: number; minH: number; maxSlope: number; scale: [number, number]; caster: boolean; near: number; minD: number; maxD: number; clump: boolean }[] = [
    { id: "pine", count: 650, minH: 4, maxSlope: 0.35, scale: [0.8, 1.25], caster: true, near: 0.6, minD: 4, maxD: 160, clump: true },
    { id: "cypress", count: 550, minH: 6, maxSlope: 0.3, scale: [0.8, 1.2], caster: true, near: 0.5, minD: 4, maxD: 160, clump: true },
    { id: "olive", count: 850, minH: 5, maxSlope: 0.3, scale: [0.75, 1.2], caster: true, near: 0.7, minD: 2, maxD: 160, clump: true },
    { id: "fir", count: 1100, minH: 4, maxSlope: 0.5, scale: [0.7, 1.3], caster: true, near: 0.55, minD: 4, maxD: 180, clump: true },
    { id: "palm", count: 260, minH: 2, maxSlope: 0.25, scale: [0.8, 1.25], caster: true, near: 0.8, minD: 3, maxD: 120, clump: true },
    { id: "shrub", count: 1300, minH: 2, maxSlope: 0.45, scale: [0.6, 1.4], caster: false, near: 1, minD: 2, maxD: 160, clump: true },
    { id: "oleander", count: 350, minH: 2, maxSlope: 0.35, scale: [0.8, 1.3], caster: false, near: 1, minD: 1, maxD: 50, clump: true },
    { id: "oak", count: 700, minH: 4, maxSlope: 0.35, scale: [0.75, 1.25], caster: true, near: 0.6, minD: 3, maxD: 170, clump: true },
    { id: "birch", count: 700, minH: 4, maxSlope: 0.4, scale: [0.75, 1.2], caster: true, near: 0.6, minD: 3, maxD: 160, clump: true },
    { id: "fern", count: 2400, minH: 2, maxSlope: 0.5, scale: [0.7, 1.5], caster: false, near: 1, minD: 0.5, maxD: 70, clump: false },
    { id: "grass", count: 9000, minH: 1.5, maxSlope: 0.6, scale: [0.7, 1.5], caster: false, near: 1, minD: -def.runoff + 1.5, maxD: 70, clump: false },
  ];
  const used = speciesBase.filter((k) => (flora[k.id] ?? 0) > 0);
  const veg = createVegetation(scene, used.map((k) => k.id), env.grassColor, env.dryness);
  const foliageMat = veg.material;
  const stoneMat = new PBRMaterial("stone", scene);
  stoneMat.albedoColor = Color3.White();
  stoneMat.metallic = 0;
  stoneMat.roughness = 0.95;

  // The forest: trees packed in along the road (where they are seen) and up
  // the slopes; further away the terrain's canopy colour stands in for them.
  const dense = (k: (typeof speciesBase)[number]) => (forest && k.caster ? { near: 0.9, maxD: Math.min(k.maxD, 80), maxSlope: Math.max(k.maxSlope, 0.55) } : {});
  const kinds = [
    ...used.map((k) => ({ ...k, ...dense(k), mesh: veg.meshes[k.id]!, mat: foliageMat as PBRMaterial, count: k.count * (flora[k.id] ?? 0), minH: sea + k.minH })),
    // (Forest: off the open strip behind the fence where the deer run.)
    { mesh: makeRock(scene, env.rockColor), mat: stoneMat, count: 500 * (flora.rock ?? 1), minH: sea - 2, maxSlope: 1, scale: [0.6, 3] as [number, number], caster: false, near: 0.8, minD: forest ? 12 : 2, maxD: 160, clump: false },
  ];

  const meshes: Mesh[] = [];
  const casters: Mesh[] = [];
  const range = 820;
  for (const kind of kinds) {
    const mats: Matrix[] = [];
    const target = Math.round(kind.count * env.vegetation * q.vegetationScale);
    let tries = 0;
    while (mats.length < target && tries < target * 12) {
      tries++;
      // Bias placement toward the track so the scenery is dense where it is seen.
      const nearTrack = rnd() < kind.near;
      let x: number;
      let z: number;
      if (nearTrack) {
        const s = spline.samples[Math.floor(rnd() * spline.count)];
        const side = rnd() < 0.5 ? -1 : 1;
        const d = keepOut + kind.minD + rnd() ** 1.6 * (kind.maxD - kind.minD);
        const flat = Math.hypot(s.right.x, s.right.z) || 1;
        x = s.pos.x + (s.right.x / flat) * d * side + (rnd() - 0.5) * 12;
        z = s.pos.z + (s.right.z / flat) * d * side + (rnd() - 0.5) * 12;
      } else {
        x = (rnd() * 2 - 1) * range;
        z = (rnd() * 2 - 1) * range;
      }
      const h = terrain.heightAt(x, z);
      if (h < kind.minH || h > (kind.mat === foliageMat ? Math.min(220, env.snowLine - 20) : 400)) continue;
      if (terrain.slopeAt(x, z) > kind.maxSlope) continue;
      if (spline.distanceToCenter(x, z, keepOut + 30).d < keepOut + Math.min(kind.minD, kind.caster ? (forest ? 1 : 4) : forest ? kind.minD : 0)) continue;
      if (clearings.length && inClearing(x, z)) continue;
      // Clumping: vegetation grows in patches (the forest has only a few clearings).
      if (kind.clump && kind.mat === foliageMat && fbm(x / 90, z / 90, 2, 300) < (forest ? 0.3 : 0.42)) continue;
      const sc = kind.scale[0] + rnd() * (kind.scale[1] - kind.scale[0]);
      const rot = Quaternion.RotationYawPitchRoll(rnd() * Math.PI * 2, (rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.08);
      mats.push(Matrix.Compose(new Vector3(sc, sc * (0.85 + rnd() * 0.3), sc), rot, new Vector3(x, h - 0.15, z)));
    }
    kind.mesh.material = kind.mat;
    if (mats.length) kind.mesh.thinInstanceAdd(mats);
    else kind.mesh.isVisible = false;
    kind.mesh.isPickable = false;
    kind.mesh.alwaysSelectAsActiveMesh = true;
    kind.mesh.receiveShadows = true;
    meshes.push(kind.mesh);
    if (kind.caster && q.shadows === "cascaded") casters.push(kind.mesh);
  }

  if (env.ruins) {
    for (const ruin of buildRuins(scene, spline, terrain, keepOut, rnd, sea)) {
      ruin.material = stoneMat;
      meshes.push(ruin);
      casters.push(ruin);
    }
  }
  return { meshes, casters, species: veg.meshes };
}

/** A few clusters of ancient columns on flat ground beside the track. */
function buildRuins(scene: Scene, spline: TrackSpline, terrain: BuiltTerrain, keepOut: number, rnd: () => number, sea: number): Mesh[] {
  const tall = makeColumn(scene, 6.5);
  const mats: Matrix[] = [];
  const brokenMats: Matrix[] = [];
  const broken = makeColumn(scene, 2.2);
  const sites = [0.04, 0.3, 0.55, 0.8];
  for (const f of sites) {
    const s = spline.samples[Math.floor(f * spline.count)];
    const side = rnd() < 0.5 ? -1 : 1;
    const flat = Math.hypot(s.right.x, s.right.z) || 1;
    const rx = (s.right.x / flat) * side;
    const rz = (s.right.z / flat) * side;
    const cx = s.pos.x + rx * (keepOut + 22);
    const cz = s.pos.z + rz * (keepOut + 22);
    if (terrain.heightAt(cx, cz) < sea + 3) continue;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 5; i++) {
        const lx = (i - 2) * 3.4;
        const lz = row * 7;
        const x = cx + Math.cos(yaw) * lz + Math.sin(yaw) * lx;
        const z = cz - Math.sin(yaw) * lz + Math.cos(yaw) * lx;
        if (spline.distanceToCenter(x, z, keepOut + 10).d < keepOut + 3) continue;
        const h = terrain.heightAt(x, z);
        const m = Matrix.Compose(new Vector3(1, 1, 1), Quaternion.RotationYawPitchRoll(rnd() * 6, 0, 0), new Vector3(x, h - 0.2, z));
        (rnd() < 0.4 ? brokenMats : mats).push(m);
      }
    }
  }
  const out: Mesh[] = [];
  for (const [mesh, list] of [[tall, mats], [broken, brokenMats]] as [Mesh, Matrix[]][]) {
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    if (list.length) {
      mesh.thinInstanceAdd(list);
      out.push(mesh);
    } else mesh.dispose();
  }
  return out;
}
