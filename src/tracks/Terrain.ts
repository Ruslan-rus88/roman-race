import { Mesh, PBRMaterial, PhysicsAggregate, PhysicsBody, PhysicsShapeType, Scene, VertexData } from "@babylonjs/core";
import { fbm, ridged, smoothstep, lerp, clamp } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import { detailTexture } from "../graphics/Textures";

export interface BuiltTerrain {
  mesh: Mesh;
  body: PhysicsBody;
  /** Height of the terrain surface at (x, z) */
  heightAt: (x: number, z: number) => number;
  /** Slope 0 (flat) .. 1 (vertical) at (x, z) */
  slopeAt: (x: number, z: number) => number;
  size: number;
}

/** Natural ground height before the track is cut into it, per landscape style. */
function naturalHeight(style: TrackDef["environment"]["terrain"], x: number, z: number): number {
  if (style === "alpine") return alpineHeight(x, z);
  if (style === "desert") return desertHeight(x, z);
  if (style === "hills") return hillsHeight(x, z);
  if (style === "antarctic") return antarcticHeight(x, z);
  if (style === "volcano") return volcanoHeight(x, z);
  if (style === "ocean") return oceanHeight(x, z);
  if (style === "forest") return forestHeight(x, z);
  if (style === "pyramids") return pyramidsHeight(x, z);
  return coastalHeight(x, z);
}

/**
 * The sea bed: rippled sand with reef mounds, rocky outcrops, a drop-off
 * into the abyss to the east and underwater cliffs far away.
 */
function oceanHeight(x: number, z: number): number {
  let h = 2 + fbm(x / 160, z / 160, 4, 701) * 7;
  // Ripples in the sand, bent by the current.
  h += Math.sin(x / 7 + z / 23 + fbm(x / 50, z / 50, 2, 703) * 6) * 0.3;
  // Reef mounds.
  h += smoothstep(0.56, 0.76, fbm(x / 85, z / 85, 4, 705)) * 10;
  // The drop-off.
  h -= smoothstep(520, 720, x + z * 0.3) * 45;
  // Cliffs at the edge of sight.
  const r = Math.hypot(x, z);
  h += smoothstep(620, 900, r) * (25 + ridged(x / 130, z / 130, 4, 707) * 70);
  return h;
}

/**
 * Pyramids: where they stand (centre, base side and height in m). Square,
 * facing the four points of the compass; the ground under each is levelled
 * to PYRAMID_PLATEAU. One great pyramid in the infield, the rest in groups
 * out in the desert.
 */
export const PYRAMID_SITES: { x: number; z: number; base: number; height: number }[] = [
  { x: 30, z: -70, base: 136, height: 88 },
  { x: -130, z: 700, base: 230, height: 146 },
  { x: 175, z: 770, base: 200, height: 128 },
  { x: 390, z: 835, base: 104, height: 66 },
  { x: 470, z: 700, base: 46, height: 30 },
  { x: 530, z: 700, base: 46, height: 30 },
  { x: 760, z: -380, base: 150, height: 96 },
  { x: -720, z: -330, base: 120, height: 76 },
  { x: -640, z: -470, base: 48, height: 31 },
];
export const PYRAMID_PLATEAU = 15;

/**
 * Golden dunes: long wavy ridges with a gentle windward side and a steep lee,
 * high sand seas on the horizon, flat stony ground under the pyramids.
 */
function pyramidsHeight(x: number, z: number): number {
  let h = 13 + fbm(x / 260, z / 260, 4, 901) * 12;
  const w = x * 0.8 + z * 0.6 + fbm(x / 140, z / 140, 3, 903) * 90;
  const f = w / 72 - Math.floor(w / 72);
  const ridge = f < 0.72 ? f / 0.72 : (1 - f) / 0.28;
  h += smoothstep(0, 1, ridge) * (1.5 + fbm(x / 110, z / 110, 2, 905) * 6);
  const r = Math.hypot(x, z);
  h += smoothstep(560, 920, r) * (25 + fbm(x / 190, z / 190, 4, 907) * 95);
  for (const p of PYRAMID_SITES) {
    const d = Math.max(Math.abs(x - p.x), Math.abs(z - p.z));
    h = lerp(PYRAMID_PLATEAU, h, smoothstep(p.base / 2 + 12, p.base / 2 + 75, d));
  }
  return h;
}

/** The smoking cone in the middle of the crater (the track loops round it). */
export const VOLCANO_CONE = { x: 0, z: -10, radius: 125, height: 105, vent: 22 };

/**
 * Inside a crater: the floor lies under the lava lake (lava at 11 m) with
 * rocky islands breaking the surface, a cone rises in the middle with a
 * glowing vent on top, and sheer walls close the world in on every side.
 */
function volcanoHeight(x: number, z: number): number {
  const r = Math.hypot(x, z * 0.92);
  // Floor 2–8 m under the lava, a few basalt islands poking out.
  let h = 3 + fbm(x / 90, z / 90, 4, 601) * 5 + smoothstep(0.64, 0.78, fbm(x / 75, z / 75, 3, 603)) * 15;
  // The cone: steep sides, a crater bowl on top.
  const c = VOLCANO_CONE;
  const rc = Math.hypot(x - c.x, z - c.z);
  const cone = Math.max(0, 1 - rc / c.radius);
  h += cone ** 1.25 * c.height * (0.9 + fbm(x / 30, z / 30, 3, 605) * 0.2);
  h -= smoothstep(c.vent, 0, rc) * 28;
  // Crater walls: jagged cliffs rising 300–450 m.
  const wall = smoothstep(560, 760, r);
  h += wall * (260 + ridged(x / 140, z / 140, 5, 607) * 170 + fbm(x / 60, z / 60, 3, 609) * 40);
  return h;
}

/** A green valley closed in by jagged snowy peaks. */
function alpineHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const valley = 45 + fbm(x / 300, z / 300, 4, 201) * 70 + ridged(x / 200, z / 200, 4, 203) * 40;
  const peaks = smoothstep(380, 820, r) * (260 + ridged(x / 160, z / 160, 5, 207) * 260 + fbm(x / 90, z / 90, 3, 209) * 60);
  return valley + peaks;
}

/** Flat sand with sheer-sided red mesas and terraces, buttes on the horizon. */
function desertHeight(x: number, z: number): number {
  const base = 10 + fbm(x / 250, z / 250, 3, 301) * 14;
  const m = fbm(x / 210, z / 210, 4, 303);
  // Stepped plateaus: steep walls where the noise crosses each level.
  const mesa = smoothstep(0.55, 0.585, m) * 38 + smoothstep(0.66, 0.69, m) * 26;
  const r = Math.hypot(x, z * 0.9);
  const butte = smoothstep(600, 900, r) * (smoothstep(0.45, 0.5, fbm(x / 150, z / 150, 3, 307)) * 140 + 30);
  const dunes = Math.sin(x / 23 + fbm(x / 60, z / 60, 2, 309) * 6) * 0.8;
  return base + mesa + butte + dunes;
}

/**
 * An ice shelf: rolling snowfields with wind-carved ridges that end in a
 * sheer ice cliff over the sea to the south; dark nunataks and a mountain
 * range on the horizon.
 */
function antarcticHeight(x: number, z: number): number {
  const coastZ = -385 + Math.sin(x / 120) * 24 + (fbm(x / 180, 5.1, 3, 501) - 0.5) * 50;
  const fromCoast = z - coastZ;
  // Rolling white hills and wind-carved snow ridges.
  const plain = fbm(x / 240, z / 240, 5, 503) * 75 + smoothstep(0.5, 0.85, ridged(x / 170, z / 170, 3, 505)) * 38 + Math.sin(x / 140) * Math.cos(z / 170) * 10;
  let land = 12 + fromCoast * 0.03 + plain * smoothstep(0, 240, fromCoast);
  // The shelf ends in an ice cliff ~14 m above the water.
  land = lerp(-5, land, smoothstep(-3, 5, fromCoast));
  if (fromCoast < 0) land = lerp(-5, -24, smoothstep(0, 120, -fromCoast));
  const r = Math.hypot(x, z * 0.8);
  land += smoothstep(620, 940, r) * smoothstep(-150, 250, z) * (180 + ridged(x / 150, z / 150, 5, 507) * 240);
  return land;
}

/**
 * Wooded hills: a ridge through the middle, small valleys and hollows, and
 * higher forested mountains all round.
 */
function forestHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills = 30 + fbm(x / 230, z / 230, 5, 801) * 42 + Math.sin(x / 130 + 1.3) * Math.cos(z / 160) * 7;
  const hollows = -smoothstep(0.55, 0.8, fbm(x / 70, z / 70, 3, 803)) * 5;
  const mountains = smoothstep(520, 900, r) * (70 + ridged(x / 170, z / 170, 4, 805) * 90);
  return hills + hollows + mountains;
}

/** Soft rolling farmland hills. */
function hillsHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  return 30 + fbm(x / 340, z / 340, 5, 401) * 70 + Math.sin(x / 170) * Math.cos(z / 210) * 12 + smoothstep(600, 950, r) * (90 + fbm(x / 140, z / 140, 4, 403) * 120);
}

function coastalHeight(x: number, z: number): number {
  // Wavy coastline south of the track; land rises to the north.
  const coastZ = -372 + Math.sin(x / 95) * 22 + (fbm(x / 160, 3.7, 3, 101) - 0.5) * 50;
  const fromCoast = z - coastZ;
  const hills = fbm(x / 260, z / 260, 5, 7) * 70 + ridged(x / 180, z / 180, 4, 13) * 30;
  const inland = smoothstep(0, 260, fromCoast);
  let land = 9 + fromCoast * 0.05 + hills * inland;
  // Sheer cliffs near the shore with a narrow beach at their foot.
  const cliff = smoothstep(-4, 26, fromCoast);
  land = lerp(-1.2, land, cliff);
  // Sea bed falls away offshore.
  if (fromCoast < 0) land = lerp(-1.2, -18, smoothstep(0, 140, -fromCoast));
  // Mountains on the far horizon frame the scene.
  const r = Math.hypot(x, z * 0.8);
  land += smoothstep(650, 950, r) * smoothstep(-200, 200, z) * (160 + fbm(x / 120, z / 120, 4, 19) * 140);
  return land;
}

export function buildTerrain(scene: Scene, def: TrackDef, spline: TrackSpline, resolution: number): BuiltTerrain {
  const size = 2000;
  const res = resolution;
  const step = size / res;
  const half = size / 2;
  const heights = new Float32Array((res + 1) * (res + 1));
  // The flattened corridor is one grid cell wider than the track so that the
  // linear interpolation between terrain vertices never pokes through the
  // grass verge (cars would hit an invisible bump).
  const corridor = def.width / 2 + def.runoff + 3 + step;
  // Volcano: the causeway drops steeply into the lava beside the road.
  const blend = def.environment.lavaLevel !== undefined ? 14 : def.environment.waterSurface !== undefined ? 30 : 55;

  // ---- Heights: natural terrain, flattened into a corridor around the road
  for (let j = 0; j <= res; j++) {
    for (let i = 0; i <= res; i++) {
      const x = -half + i * step;
      const z = -half + j * step;
      let h = naturalHeight(def.environment.terrain, x, z);
      const near = spline.distanceToCenter(x, z, corridor + blend);
      if (near.index >= 0) {
        const s = spline.samples[near.index];
        const flat = Math.hypot(s.right.x, s.right.z) || 1;
        const lateral = ((x - s.pos.x) * s.right.x + (z - s.pos.z) * s.right.z) / flat;
        const edge = clamp(lateral, -s.width / 2, s.width / 2);
        const roadY = s.pos.y + edge * (s.right.y / flat);
        const under = roadY - 1.0;
        const t = smoothstep(corridor, corridor + blend, near.d);
        // Embankments and cuttings: a straight slope from the corridor to the natural ground
        h = lerp(under, h, t);
      }
      heights[j * (res + 1) + i] = h;
    }
  }

  const heightAt = (x: number, z: number): number => {
    const fx = clamp((x + half) / step, 0, res - 1e-4);
    const fz = clamp((z + half) / step, 0, res - 1e-4);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const h00 = heights[j * (res + 1) + i];
    const h10 = heights[j * (res + 1) + i + 1];
    const h01 = heights[(j + 1) * (res + 1) + i];
    const h11 = heights[(j + 1) * (res + 1) + i + 1];
    return lerp(lerp(h00, h10, u), lerp(h01, h11, u), v);
  };
  const slopeAt = (x: number, z: number): number => {
    const dx = heightAt(x + 2, z) - heightAt(x - 2, z);
    const dz = heightAt(x, z + 2) - heightAt(x, z - 2);
    return 1 - 1 / Math.sqrt(1 + (dx * dx + dz * dz) / 16);
  };

  // ---- Mesh
  const positions = new Float32Array((res + 1) * (res + 1) * 3);
  const uvs = new Float32Array((res + 1) * (res + 1) * 2);
  const indices = new Uint32Array(res * res * 6);
  for (let j = 0; j <= res; j++) {
    for (let i = 0; i <= res; i++) {
      const k = j * (res + 1) + i;
      positions[k * 3] = -half + i * step;
      positions[k * 3 + 1] = heights[k];
      positions[k * 3 + 2] = -half + j * step;
      uvs[k * 2] = (i * step) / 7;
      uvs[k * 2 + 1] = (j * step) / 7;
    }
  }
  let p = 0;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const a = j * (res + 1) + i;
      const b = a + 1;
      const c = a + res + 1;
      const d = c + 1;
      // Counter-clockwise seen from above, so normals point up (Babylon front faces).
      indices[p++] = a;
      indices[p++] = b;
      indices[p++] = c;
      indices[p++] = b;
      indices[p++] = d;
      indices[p++] = c;
    }
  }
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);

  // ---- Vertex colors by height, slope and noise
  const env = def.environment;
  const colors = new Float32Array((res + 1) * (res + 1) * 4);
  const polar = env.terrain === "antarctic";
  // Patches of another colour: bare snow, ash, dry grass, or the brown floor of the forest (needles and leaves).
  const dry: [number, number, number] = polar ? [0.74, 0.84, 0.94] : env.terrain === "volcano" ? [0.08, 0.07, 0.065] : env.terrain === "forest" ? [0.3, 0.22, 0.12] : env.terrain === "pyramids" ? [0.88, 0.71, 0.46] : [0.62, 0.55, 0.34];
  for (let k = 0; k < (res + 1) * (res + 1); k++) {
    const x = positions[k * 3];
    const y = positions[k * 3 + 1];
    const z = positions[k * 3 + 2];
    const ny = normals[k * 3 + 1];
    const n = fbm(x / 40, z / 40, 3, 55);
    const patch = fbm(x / 120, z / 120, 3, 66);
    let c: [number, number, number] = [
      lerp(env.grassColor[0], dry[0], smoothstep(0.45, 0.75, patch)),
      lerp(env.grassColor[1], dry[1], smoothstep(0.45, 0.75, patch)),
      lerp(env.grassColor[2], dry[2], smoothstep(0.45, 0.75, patch)),
    ];
    // Antarctica stays white: steep faces are blue ice by the sea and
    // wind-scoured snow inland, never bare rock.
    const rock = (smoothstep(0.86, 0.7, ny) + smoothstep(140, 260, y) * 0.8) * (polar ? 0.55 : 1);
    const rc: [number, number, number] = polar ? (y < 22 ? [0.55, 0.72, 0.84] : [0.74, 0.8, 0.88]) : env.rockColor;
    c = [lerp(c[0], rc[0], clamp(rock, 0, 1)), lerp(c[1], rc[1], clamp(rock, 0, 1)), lerp(c[2], rc[2], clamp(rock, 0, 1))];
    if (env.terrain === "volcano") {
      // Black basalt, rusty bands of scoria on the walls, scorched red at the lava's edge.
      const band = 0.8 + 0.35 * Math.sin(y * 0.35 + n * 3);
      const k = 1 + (band - 1) * clamp(rock, 0, 1);
      c = [c[0] * k * (1 + 0.5 * clamp(rock, 0, 1) * smoothstep(0.5, 0.8, patch)), c[1] * k, c[2] * k];
      const scorch = smoothstep((env.lavaLevel ?? 0) + 4, env.lavaLevel ?? 0, y);
      c = [lerp(c[0], 0.32, scorch), lerp(c[1], 0.07, scorch), lerp(c[2], 0.03, scorch)];
    }
    if (env.terrain === "desert") {
      // Sandstone strata: light and dark bands by height on the cliffs.
      const band = 0.85 + 0.25 * Math.sin(y * 0.9 + n * 2);
      const k = 1 + (band - 1) * clamp(rock, 0, 1);
      c = [c[0] * k, c[1] * k, c[2] * k];
    }
    if (env.terrain === "pyramids") {
      // Stony, darker ground under the pyramids; wind-blown streaks on the dunes.
      let stone = 0;
      for (const p of PYRAMID_SITES) stone = Math.max(stone, smoothstep(p.base / 2 + 40, p.base / 2 + 5, Math.max(Math.abs(x - p.x), Math.abs(z - p.z))));
      const streak = 0.94 + 0.1 * Math.sin((x * 0.8 + z * 0.6) / 9 + n * 4);
      c = [lerp(c[0] * streak, 0.66, stone * 0.6), lerp(c[1] * streak, 0.55, stone * 0.6), lerp(c[2] * streak, 0.4, stone * 0.6)];
    }
    if (env.terrain === "forest") {
      // Away from the road the hills are covered in forest: seen from the
      // track the canopy colour stands in for trees too far to draw.
      const near = spline.distanceToCenter(x, z, 140);
      const away = near.index < 0 ? 1 : smoothstep(30, 95, near.d);
      const crown = 0.75 + fbm(x / 18, z / 18, 3, 811) * 0.5;
      const canopy: [number, number, number] = fbm(x / 60, z / 60, 2, 813) > 0.55 ? [0.16 * crown, 0.24 * crown, 0.08 * crown] : [0.08 * crown, 0.15 * crown, 0.07 * crown];
      c = [lerp(c[0], canopy[0], away), lerp(c[1], canopy[1], away), lerp(c[2], canopy[2], away)];
    }
    const snow = smoothstep(env.snowLine, env.snowLine + 50, y + (n - 0.5) * 30) * smoothstep(0.5, 0.8, ny);
    c = [lerp(c[0], 0.95, snow), lerp(c[1], 0.96, snow), lerp(c[2], 0.98, snow)];
    if (env.seaLevel !== null) {
      const beach = smoothstep(env.seaLevel + 3.5, env.seaLevel + 1, y);
      c = [lerp(c[0], env.sandColor[0], beach), lerp(c[1], env.sandColor[1], beach), lerp(c[2], env.sandColor[2], beach)];
      const wet = smoothstep(env.seaLevel + 0.3, env.seaLevel - 1.5, y);
      c = [c[0] * (1 - wet * 0.45), c[1] * (1 - wet * 0.4), c[2] * (1 - wet * 0.3)];
    }
    const v = 0.88 + n * 0.24;
    colors[k * 4] = c[0] * v;
    colors[k * 4 + 1] = c[1] * v;
    colors[k * 4 + 2] = c[2] * v;
    colors[k * 4 + 3] = 1;
  }

  const mesh = new Mesh("terrain", scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.applyToMesh(mesh);

  const detail = detailTexture(scene, 256);
  const mat = new PBRMaterial("terrainMat", scene);
  mat.albedoTexture = detail.albedo;
  mat.bumpTexture = detail.normal!;
  mat.bumpTexture.level = 0.7;
  mat.metallic = 0;
  mat.roughness = 0.97;
  mat.environmentIntensity = 0.35;
  mesh.material = mat;
  mesh.receiveShadows = true;
  mesh.isPickable = false;
  mesh.freezeWorldMatrix();

  const agg = new PhysicsAggregate(mesh, PhysicsShapeType.MESH, { mass: 0, friction: 0.7, restitution: 0.05 }, scene);
  return { mesh, body: agg.body, heightAt, slopeAt, size };
}
