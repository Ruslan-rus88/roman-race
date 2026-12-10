import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsAggregate,
  PhysicsBody,
  PhysicsShapeType,
  Quaternion,
  Scene,
  Texture,
  Vector3,
  VertexData,
  DynamicTexture,
} from "@babylonjs/core";
import type { SurfaceId } from "../physics/Surfaces";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSample, TrackSpline } from "./TrackSpline";
import { asphaltTexture, bannerTexture, curbTexture, grassTexture, iceRoadTexture } from "../graphics/Textures";
import type { QualityPreset } from "../graphics/Quality";
import { lookRotation } from "../core/MathUtil";

/** One cross-section vertex: lateral offset (m, + = right), height (m), texture u. */
export interface ProfilePoint {
  lat: number;
  h: number;
  u: number;
  /** "road" follows the banked road surface, "world" uses the flat world up for the height */
  frame?: "road" | "world";
}

export interface BuiltTrack {
  meshes: Mesh[];
  surfaceOf: (body: PhysicsBody | undefined) => SurfaceId;
  /** Ground meshes that receive shadows */
  shadowReceivers: Mesh[];
  /** Meshes that cast shadows */
  shadowCasters: Mesh[];
  /** Grid slot transforms (position on the road surface + rotation) */
  grid: { pos: Vector3; rot: Quaternion }[];
}

/** Builds a strip mesh by sweeping a cross-section along the track samples. */
export function buildStrip(
  name: string,
  scene: Scene,
  samples: TrackSample[],
  profile: (s: TrackSample, k: number) => ProfilePoint[],
  vScale: (dist: number) => number,
  closed: boolean,
): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rows = closed ? samples.length + 1 : samples.length;
  let cols = 0;
  for (let r = 0; r < rows; r++) {
    const k = r % samples.length;
    const s = samples[k];
    const dist = r === samples.length ? samples[samples.length - 1].dist + (samples[1].dist - samples[0].dist) : s.dist;
    const prof = profile(s, k);
    cols = prof.length;
    const flatLen = Math.hypot(s.right.x, s.right.z) || 1;
    for (const p of prof) {
      if (p.frame === "world") {
        positions.push(
          s.pos.x + (s.right.x / flatLen) * p.lat,
          s.pos.y + (s.right.y / flatLen) * Math.sign(p.lat) * Math.min(Math.abs(p.lat), s.width / 2) + p.h,
          s.pos.z + (s.right.z / flatLen) * p.lat,
        );
      } else {
        positions.push(
          s.pos.x + s.right.x * p.lat + s.up.x * p.h,
          s.pos.y + s.right.y * p.lat + s.up.y * p.h,
          s.pos.z + s.right.z * p.lat + s.up.z * p.h,
        );
      }
      uvs.push(p.u, vScale(dist));
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  // Make normals point up (winding depends on the profile direction).
  let upSum = 0;
  for (let i = 1; i < normals.length; i += 3) upSum += normals[i];
  if (upSum < 0) {
    for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  vd.normals = normals;
  vd.applyToMesh(mesh);
  return mesh;
}

/** Splits sample indices into contiguous runs where `pred` holds (handles wrap-around). */
export function runs(n: number, pred: (k: number) => boolean): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let start = 0;
  while (start < n && pred(start)) start++; // begin outside a run so wrap-around joins correctly
  if (start === n) return [Array.from({ length: n }, (_, i) => i)];
  for (let o = 1; o <= n; o++) {
    const k = (start + o) % n;
    if (pred(k)) cur.push(k);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

function dilate(n: number, flags: boolean[], amount: number): boolean[] {
  const out = new Array<boolean>(n).fill(false);
  for (let k = 0; k < n; k++) {
    if (!flags[k]) continue;
    for (let o = -amount; o <= amount; o++) out[(k + o + n) % n] = true;
  }
  return out;
}

export function buildTrack(scene: Scene, def: TrackDef, spline: TrackSpline, q: QualityPreset): BuiltTrack {
  const S = spline.samples;
  const n = S.length;
  const meshes: Mesh[] = [];
  const surfaceMap = new Map<PhysicsBody, SurfaceId>();
  const env = def.environment;

  const addPhysics = (mesh: Mesh, surface: SurfaceId | null, friction = 0.8) => {
    const agg = new PhysicsAggregate(mesh, PhysicsShapeType.MESH, { mass: 0, friction, restitution: 0.05 }, scene);
    if (surface) surfaceMap.set(agg.body, surface);
    return agg;
  };

  // ---------- Materials
  const icy = !!env.icyRoad;
  const asphalt = icy ? iceRoadTexture(scene, q.textureSize) : asphaltTexture(scene, q.textureSize);
  const roadMat = new PBRMaterial("road", scene);
  roadMat.albedoTexture = asphalt.albedo;
  roadMat.bumpTexture = asphalt.normal!;
  roadMat.bumpTexture.level = icy ? 0.35 : 0.6;
  roadMat.metallic = 0;
  // Ice is glossy: it mirrors the sky.
  roadMat.roughness = icy ? 0.16 : 0.82;
  roadMat.environmentIntensity = icy ? 1.05 : 0.6;

  const curb = curbTexture(scene);
  const curbMat = new PBRMaterial("curb", scene);
  curbMat.albedoTexture = curb.albedo;
  curbMat.bumpTexture = curb.normal!;
  curbMat.metallic = 0;
  curbMat.roughness = 0.6;
  if (icy) {
    // Frosted over.
    curbMat.albedoColor = new Color3(0.9, 0.95, 1.05);
    curbMat.roughness = 0.25;
  }

  const grass = grassTexture(scene, env.grassColor, Math.min(512, q.textureSize));
  const grassMat = new PBRMaterial("verge", scene);
  grassMat.albedoTexture = grass.albedo;
  grassMat.bumpTexture = grass.normal!;
  grassMat.metallic = 0;
  grassMat.roughness = 0.95;
  grassMat.environmentIntensity = 0.4;

  const sand = grassTexture(scene, env.sandColor, 256);
  const sandMat = new PBRMaterial("sandTrap", scene);
  sandMat.albedoTexture = sand.albedo;
  sandMat.bumpTexture = sand.normal!;
  sandMat.metallic = 0;
  sandMat.roughness = 1;

  const steelMat = new PBRMaterial("armco", scene);
  steelMat.albedoColor = new Color3(0.72, 0.74, 0.76);
  steelMat.metallic = 0.85;
  steelMat.roughness = 0.35;
  steelMat.backFaceCulling = false;
  if (env.forest) {
    // A wooden fence in the forest.
    steelMat.albedoColor = new Color3(0.36, 0.25, 0.15);
    steelMat.metallic = 0;
    steelMat.roughness = 0.85;
  }

  // ---------- Road
  const roadRepeats = Math.max(1, Math.round(spline.length / def.width));
  const vRoad = (d: number) => (d / spline.length) * roadRepeats;
  const road = buildStrip(
    "road",
    scene,
    S,
    (s) => {
      const w = s.width / 2;
      return [-1, -0.5, 0, 0.5, 1].map((f) => ({ lat: f * w, h: 0, u: (f + 1) / 2 }));
    },
    vRoad,
    true,
  );
  road.material = roadMat;
  meshes.push(road);
  addPhysics(road, "asphalt");

  // ---------- Grass run-off + skirt down to the terrain
  const runoff = def.runoff;
  const vGrass = (d: number) => d / 8;
  for (const side of [-1, 1]) {
    const verge = buildStrip(
      `verge${side}`,
      scene,
      S,
      (s) => {
        const w = s.width / 2;
        const pts: ProfilePoint[] = [
          { lat: w - 0.05, h: -0.03, u: 0 },
          { lat: w + runoff * 0.5, h: -0.06, u: runoff * 0.0625 },
          { lat: w + runoff, h: -0.1, u: runoff * 0.125 },
          { lat: w + runoff + 2.5, h: -0.9, u: (runoff + 2.5) * 0.125, frame: "world" },
          { lat: w + runoff + 6, h: -2.2, u: (runoff + 6) * 0.125, frame: "world" },
        ];
        return side < 0 ? pts.map((p) => ({ ...p, lat: -p.lat })).reverse() : pts;
      },
      vGrass,
      true,
    );
    verge.material = grassMat;
    meshes.push(verge);
    addPhysics(verge, env.terrain === "antarctic" ? "snow" : "grass", 0.7);
  }

  // ---------- Curbs on corners (both sides)
  const cornerFlags = dilate(
    n,
    S.map((s) => Math.abs(s.curvature) > 1 / 240),
    10,
  );
  const curbRuns = runs(n, (k) => cornerFlags[k]);
  const curbWidth = 1.2;
  let curbIndex = 0;
  for (const run of curbRuns) {
    if (run.length < 6) continue;
    const runSamples = run.map((k) => S[k]);
    for (const side of [-1, 1]) {
      const curbMesh = buildStrip(
        `curb${curbIndex++}`,
        scene,
        runSamples,
        (s) => {
          const w = s.width / 2;
          const pts: ProfilePoint[] = [
            { lat: w - 0.1, h: 0.005, u: 0 },
            { lat: w + curbWidth * 0.5, h: 0.05, u: 0.5 },
            { lat: w + curbWidth, h: 0.01, u: 1 },
          ];
          return side < 0 ? pts.map((p) => ({ ...p, lat: -p.lat })).reverse() : pts;
        },
        (d) => d / 3,
        false,
      );
      curbMesh.material = curbMat;
      meshes.push(curbMesh);
      addPhysics(curbMesh, "curb");
    }
  }

  // ---------- Sand traps on the outside of fast corners
  const trapFlags = dilate(
    n,
    S.map((s) => Math.abs(s.curvature) > 1 / 130),
    14,
  );
  let trapIndex = 0;
  // Room between the curb and the barrier: a narrow verge has none for sand.
  const trapWidth = runoff - curbWidth - 1.2;
  for (const run of runs(n, (k) => trapFlags[k])) {
    if (run.length < 10 || trapWidth < 0.6) continue;
    const mid = S[run[Math.floor(run.length / 2)]];
    const outside = mid.curvature < 0 ? 1 : -1; // left turn -> outside is right
    const trap = buildStrip(
      `sand${trapIndex++}`,
      scene,
      run.map((k) => S[k]),
      (s, k) => {
        const w = s.width / 2;
        // taper in and out at the run ends
        const idx = run.indexOf(k);
        const t = Math.min(1, Math.min(idx, run.length - 1 - idx) / 6);
        const inner = w + curbWidth + 0.4;
        const outer = inner + trapWidth * t;
        const pts: ProfilePoint[] = [
          { lat: inner, h: -0.02, u: 0 },
          { lat: (inner + outer) / 2, h: -0.035, u: 0.5 },
          { lat: outer, h: -0.06, u: 1 },
        ];
        return outside < 0 ? pts.map((p) => ({ ...p, lat: -p.lat })).reverse() : pts;
      },
      (d) => d / 6,
      false,
    );
    trap.material = sandMat;
    meshes.push(trap);
    addPhysics(trap, "sand", 0.9);
  }

  // ---------- Armco barriers (visual) + invisible collision walls
  const wallLat = (s: TrackSample) => s.width / 2 + runoff - 0.2;
  for (const side of [-1, 1]) {
    const rail = buildStrip(
      `armco${side}`,
      scene,
      S,
      (s) => {
        const l = wallLat(s) * side;
        return [
          { lat: l, h: 0.35, u: 0 },
          { lat: l, h: 0.55, u: 0.5 },
          { lat: l, h: 0.75, u: 1 },
        ];
      },
      (d) => d / 4,
      true,
    );
    rail.material = steelMat;
    meshes.push(rail);

    const wall = buildStrip(
      `wall${side}`,
      scene,
      S,
      (s) => {
        const l = wallLat(s) * side;
        return [
          { lat: l, h: -1.5, u: 0 },
          { lat: l, h: 1.6, u: 1 },
        ];
      },
      (d) => d,
      true,
    );
    wall.isVisible = false;
    addPhysics(wall, null, 0.05);
    meshes.push(wall);

    // Posts every 4 m (thin instances of one box).
    const post = MeshBuilder.CreateBox(`post${side}`, { width: 0.12, height: 0.85, depth: 0.12 }, scene);
    post.material = steelMat;
    const step = Math.max(1, Math.round(4 / spline.spacing));
    const mats: Matrix[] = [];
    for (let k = 0; k < n; k += step) {
      const s = S[k];
      const l = wallLat(s) * side + side * 0.08;
      const p = new Vector3(s.pos.x + s.right.x * l, s.pos.y + s.right.y * l + 0.4, s.pos.z + s.right.z * l);
      mats.push(Matrix.Translation(p.x, p.y, p.z));
    }
    post.thinInstanceAdd(mats);
    meshes.push(post);
  }

  // ---------- Start line, grid boxes and the triumphal arch
  const gridTex = new DynamicTexture("startline", { width: 512, height: 64 }, scene, true);
  const g = gridTex.getContext() as CanvasRenderingContext2D;
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? "#111" : "#eee";
      g.fillRect(x * 32, y * 32, 32, 32);
    }
  }
  gridTex.update();
  const lineMat = new PBRMaterial("startLineMat", scene);
  lineMat.albedoTexture = gridTex;
  lineMat.metallic = 0;
  lineMat.roughness = 0.7;
  lineMat.zOffset = -2;
  const startLine = buildStrip(
    "startLine",
    scene,
    [S[0], S[1]],
    (s) => [-1, 1].map((f) => ({ lat: (f * s.width) / 2, h: 0.01, u: (f + 1) / 2 })),
    (d) => (d > 0 ? 1 : 0),
    false,
  );
  startLine.material = lineMat;
  meshes.push(startLine);

  const grid: { pos: Vector3; rot: Quaternion }[] = [];
  const spacingSamples = Math.round(8 / spline.spacing);
  const paintMat = new PBRMaterial("gridPaint", scene);
  paintMat.albedoColor = new Color3(0.85, 0.85, 0.85);
  paintMat.metallic = 0;
  paintMat.roughness = 0.7;
  paintMat.zOffset = -2;
  for (let slot = 0; slot < 8; slot++) {
    const k = (n - 4 - slot * spacingSamples) % n;
    const s = S[(k + n) % n];
    const lat = (slot % 2 === 0 ? -1 : 1) * s.width * 0.22;
    const pos = new Vector3(s.pos.x + s.right.x * lat, s.pos.y + s.right.y * lat, s.pos.z + s.right.z * lat);
    const rot = lookRotation(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z), new Vector3(s.up.x, s.up.y, s.up.z));
    grid.push({ pos, rot });
    const mark = MeshBuilder.CreateGround(`gridMark${slot}`, { width: 2.4, height: 0.25 }, scene);
    mark.position = pos.add(new Vector3(s.up.x, s.up.y, s.up.z).scale(0.015)).add(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z).scale(2.6));
    mark.rotationQuaternion = rot;
    mark.material = paintMat;
    meshes.push(mark);
  }

  const shadowCasters: Mesh[] = [];
  {
    // Pillars stand just outside the barriers so they are never in the way.
    const arch = buildArch(scene, S[Math.round(6 / spline.spacing) % n], def.width + 2 * def.runoff + 1.5);
    meshes.push(...arch);
    shadowCasters.push(...arch);
  }

  for (const m of meshes) {
    m.freezeWorldMatrix();
    m.isPickable = false;
    m.doNotSyncBoundingInfo = true;
  }
  const roadSet = new Set<Mesh>([road]);
  return {
    meshes,
    surfaceOf: (body) => (body ? surfaceMap.get(body) ?? "grass" : "asphalt"),
    shadowReceivers: meshes.filter((m) => roadSet.has(m) || m.name.startsWith("verge") || m.name.startsWith("curb") || m.name.startsWith("sand")),
    shadowCasters,
    grid,
  };
}

/** Roman triumphal arch over the start/finish straight, with the game's name on it. */
function buildArch(scene: Scene, s: TrackSample, span: number): Mesh[] {
  const stone = new PBRMaterial("travertine", scene);
  stone.albedoColor = new Color3(0.86, 0.8, 0.68);
  stone.metallic = 0;
  stone.roughness = 0.9;
  const t = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
  const r = new Vector3(s.right.x, 0, s.right.z).normalize();
  const base = new Vector3(s.pos.x, s.pos.y, s.pos.z);
  const rot = lookRotation(t);
  const parts: Mesh[] = [];
  const pillarW = 3;
  const height = 9.5;
  for (const side of [-1, 1]) {
    const pillar = MeshBuilder.CreateBox("archPillar", { width: pillarW, height, depth: 3.2 }, scene);
    pillar.position = base.add(r.scale(side * (span / 2 + pillarW / 2))).add(new Vector3(0, height / 2 - 0.5, 0));
    pillar.rotationQuaternion = rot;
    pillar.material = stone;
    parts.push(pillar);
    // Columns on the face of each pillar
    for (const face of [-1, 1]) {
      const col = MeshBuilder.CreateCylinder("archColumn", { diameter: 0.7, height: height - 1.6, tessellation: 16 }, scene);
      col.position = pillar.position.add(t.scale(face * 1.75)).add(new Vector3(0, -0.3, 0));
      col.material = stone;
      parts.push(col);
    }
  }
  const beam = MeshBuilder.CreateBox("archBeam", { width: span + pillarW * 2 + 0.6, height: 2.6, depth: 3.6 }, scene);
  beam.position = base.add(new Vector3(0, height + 0.3, 0));
  beam.rotationQuaternion = rot;
  beam.material = stone;
  parts.push(beam);
  const cornice = MeshBuilder.CreateBox("archCornice", { width: span + pillarW * 2 + 1.4, height: 0.4, depth: 4.2 }, scene);
  cornice.position = beam.position.add(new Vector3(0, 1.5, 0));
  cornice.rotationQuaternion = rot;
  cornice.material = stone;
  parts.push(cornice);

  const bannerMat = new PBRMaterial("bannerMat", scene);
  const tex = bannerTexture(scene, "ROMAN RACE");
  bannerMat.albedoTexture = tex;
  bannerMat.emissiveTexture = tex;
  bannerMat.emissiveColor = new Color3(0.35, 0.3, 0.25);
  bannerMat.metallic = 0;
  bannerMat.roughness = 0.6;
  for (const face of [-1, 1]) {
    const banner = MeshBuilder.CreatePlane("archBanner", { width: span * 0.85, height: 1.6 }, scene);
    banner.position = beam.position.add(t.scale(face * 1.82));
    // A plane's visible side faces local -Z: point local +Z inward so the text faces out.
    banner.rotationQuaternion = lookRotation(t.scale(-face));
    banner.material = bannerMat;
    parts.push(banner);
  }
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  return parts;
}
