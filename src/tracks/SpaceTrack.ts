import {
  Color3,
  DynamicTexture,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsAggregate,
  PhysicsBody,
  PhysicsShapeType,
  Quaternion,
  Scene,
  StandardMaterial,
  Texture,
  Vector3,
  VertexData,
} from "@babylonjs/core";
import type { SurfaceId } from "../physics/Surfaces";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSample, TrackSpline } from "./TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { runs, type BuiltTrack, type ProfilePoint } from "./TrackBuilder";
import { lookRotation } from "../core/MathUtil";

export interface SpaceTrack extends BuiltTrack {
  /** Materials changed every frame (never frozen) */
  animated: Material[];
  update(time: number): void;
  /** First and last samples with road: the back of the launch pad and the Moon base */
  firstRoad: number;
  lastRoad: number;
}

/** Height of the light rail on top of the barriers (m) */
export const RAIL_HEIGHT = 1.25;
/** Metres of road per repeat of the road texture */
const TILE = 24;

const v3 = (s: { x: number; y: number; z: number }) => new Vector3(s.x, s.y, s.z);

/**
 * Sweeps a cross-section along a run of samples. `face`: which way the
 * normals should point on the whole ("up" for the road, "down" for the
 * underside), so the lighting is right whatever the profile's direction.
 */
export function sweep(name: string, scene: Scene, S: TrackSample[], ks: number[], spacing: number, profile: (s: TrackSample) => ProfilePoint[], vPerMetre: number, face: "up" | "down"): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let cols = 0;
  ks.forEach((k, r) => {
    const s = S[k];
    const prof = profile(s);
    cols = prof.length;
    for (const p of prof) {
      positions.push(s.pos.x + s.right.x * p.lat + s.up.x * p.h, s.pos.y + s.right.y * p.lat + s.up.y * p.h, s.pos.z + s.right.z * p.lat + s.up.z * p.h);
      uvs.push(p.u, r * spacing * vPerMetre);
    }
  });
  for (let r = 0; r < ks.length - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  let ySum = 0;
  for (let i = 1; i < normals.length; i += 3) ySum += normals[i];
  if ((face === "up" && ySum < 0) || (face === "down" && ySum > 0)) {
    for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.uvs = uvs;
  vd.normals = normals;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

export function canvasTexture(scene: Scene, name: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, alpha = false): DynamicTexture {
  const tex = new DynamicTexture(name, { width: w, height: h }, scene, true);
  const c = tex.getContext() as unknown as CanvasRenderingContext2D;
  draw(c);
  tex.hasAlpha = alpha;
  // Dynamic textures clamp by default: these repeat along the road.
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.update(true);
  return tex;
}

/** Road panels: dark glossy plates with fine seams, shoulders a shade lighter. `edge`: u of the lane edges. */
function roadAlbedo(scene: Scene, edge: number): DynamicTexture {
  const W = 512;
  const H = 512;
  return canvasTexture(scene, "spaceRoadAlbedo", W, H, (c) => {
    c.fillStyle = "#10131f";
    c.fillRect(0, 0, W, H);
    // Plates: slightly different shades.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const cols = 6;
    const rows = 4;
    const x0 = edge * W;
    const x1 = (1 - edge) * W;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const g = 20 + Math.round(rnd() * 9);
        c.fillStyle = `rgb(${g - 4},${g},${g + 14})`;
        c.fillRect(x0 + ((x1 - x0) * i) / cols + 2, (H * j) / rows + 2, (x1 - x0) / cols - 4, H / rows - 4);
      }
    }
    // Shoulders.
    c.fillStyle = "#1d2236";
    c.fillRect(0, 0, x0, H);
    c.fillRect(x1, 0, W - x1, H);
    for (let y = 0; y < H; y += 32) {
      c.fillStyle = "#262c45";
      c.fillRect(0, y, x0, 3);
      c.fillRect(x1, y, W - x1, 3);
    }
  });
}

/**
 * What glows on the road: lines along the lane edges and the outer edges,
 * lane dashes, and chevrons pointing the way (it is a one-way road).
 * Scrolled forward every frame, so the chevrons run with the traffic.
 */
function roadGlow(scene: Scene, edge: number): DynamicTexture {
  const W = 512;
  const H = 512;
  return canvasTexture(scene, "spaceRoadGlow", W, H, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    const x0 = edge * W;
    const x1 = (1 - edge) * W;
    c.shadowColor = "#2ee6ff";
    c.shadowBlur = 14;
    // Lane edges: cyan.
    c.fillStyle = "#3ef0ff";
    c.fillRect(x0 - 3, 0, 6, H);
    c.fillRect(x1 - 3, 0, 6, H);
    // Outer edges: violet.
    c.shadowColor = "#b04dff";
    c.fillStyle = "#b866ff";
    c.fillRect(0, 0, 5, H);
    c.fillRect(W - 5, 0, 5, H);
    // Lane dashes.
    c.shadowColor = "#7fd8ff";
    c.fillStyle = "rgba(150,225,255,0.55)";
    for (const f of [1 / 3, 2 / 3]) {
      const x = x0 + (x1 - x0) * f;
      for (let y = 0; y < H; y += 128) c.fillRect(x - 2, y + 10, 4, 54);
    }
    // Chevrons (pointing to the top of the canvas = the driving direction).
    c.shadowColor = "#26d9ff";
    c.shadowBlur = 18;
    c.strokeStyle = "rgba(90,235,255,0.9)";
    c.lineWidth = 9;
    c.lineCap = "round";
    c.lineJoin = "round";
    for (const y of [H * 0.25, H * 0.75]) {
      for (const f of [1 / 6, 1 / 2, 5 / 6]) {
        const x = x0 + (x1 - x0) * f;
        c.beginPath();
        c.moveTo(x - 26, y + 22);
        c.lineTo(x, y - 6);
        c.lineTo(x + 26, y + 22);
        c.stroke();
      }
    }
  });
}

/** A sign for the gates: glowing text on a dark panel. */
function signTexture(scene: Scene, text: string, finish: boolean): DynamicTexture {
  const W = 1024;
  const H = 160;
  return canvasTexture(scene, `spaceSign_${text}`, W, H, (c) => {
    if (finish) {
      for (let x = 0; x < W / 40; x++) {
        for (let y = 0; y < 4; y++) {
          c.fillStyle = (x + y) % 2 ? "#0c0c14" : "#e8e8f0";
          c.fillRect(x * 40, y * 40, 40, 40);
        }
      }
      c.fillStyle = "rgba(6,8,20,0.82)";
      c.fillRect(W * 0.2, 14, W * 0.6, H - 28);
    } else {
      const g = c.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, "#0b0f2a");
      g.addColorStop(0.5, "#182060");
      g.addColorStop(1, "#0b0f2a");
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
    c.strokeStyle = finish ? "#ffd75a" : "#3ef0ff";
    c.lineWidth = 6;
    c.strokeRect(5, 5, W - 10, H - 10);
    c.font = `bold ${Math.round(H * 0.5)}px 'Trebuchet MS', Arial, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.shadowColor = finish ? "#ffb02e" : "#2ee6ff";
    c.shadowBlur = 22;
    c.fillStyle = finish ? "#fff1b8" : "#d8fbff";
    c.fillText(text, W / 2, H / 2 + 4);
  });
}

export function buildSpaceTrack(scene: Scene, def: TrackDef, spline: TrackSpline, _q: QualityPreset): SpaceTrack {
  const S = spline.samples;
  const n = S.length;
  const sp = spline.spacing;
  const meshes: Mesh[] = [];
  const surfaceMap = new Map<PhysicsBody, SurfaceId>();
  const animated: Material[] = [];
  const addPhysics = (mesh: Mesh, surface: SurfaceId | null, friction = 0.8) => {
    const agg = new PhysicsAggregate(mesh, PhysicsShapeType.MESH, { mass: 0, friction, restitution: 0.05 }, scene);
    if (surface) surfaceMap.set(agg.body, surface);
    return agg;
  };
  const wallLat = (s: TrackSample) => s.width / 2 + def.runoff - 0.2;

  // The road: one run of samples from the back of the pad to the Moon base.
  const roadRuns = runs(n, (k) => !S[k].gap);
  const run = roadRuns.reduce((a, b) => (b.length > a.length ? b : a), roadRuns[0]);
  const firstRoad = run[0];
  const lastRoad = run[run.length - 1];

  // ---------- Road deck
  const half = def.width / 2 + def.runoff - 0.2;
  const edge = def.runoff / (2 * half);
  const albedo = roadAlbedo(scene, edge);
  const glow = roadGlow(scene, edge);
  const roadMat = new PBRMaterial("road", scene);
  roadMat.albedoTexture = albedo;
  roadMat.emissiveTexture = glow;
  roadMat.emissiveColor = new Color3(1, 1, 1);
  roadMat.metallic = 0.3;
  roadMat.roughness = 0.55;
  roadMat.environmentIntensity = 0.8;
  animated.push(roadMat);
  const road = sweep(
    "road",
    scene,
    S,
    run,
    sp,
    (s) => {
      const w = wallLat(s);
      return [-1, -s.width / 2 / w, -0.5 * (s.width / 2 / w), 0, 0.5 * (s.width / 2 / w), s.width / 2 / w, 1].map((f) => ({ lat: f * w, h: 0, u: (f + 1) / 2 }));
    },
    1 / TILE,
    "up",
  );
  road.material = roadMat;
  meshes.push(road);
  addPhysics(road, "asphalt");

  // ---------- The underside: a dark hull with light strips.
  const hullTex = canvasTexture(scene, "spaceHullGlow", 256, 16, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, 256, 16);
    c.fillStyle = "#3ef0ff";
    for (const u of [0.1, 0.9]) c.fillRect(u * 256 - 3, 0, 6, 16);
    c.fillStyle = "#8a4dff";
    c.fillRect(128 - 5, 0, 10, 16);
  });
  const hullMat = new PBRMaterial("spaceHull", scene);
  hullMat.albedoColor = new Color3(0.08, 0.09, 0.13);
  hullMat.metallic = 0.85;
  hullMat.roughness = 0.38;
  hullMat.emissiveTexture = hullTex;
  hullMat.emissiveColor = new Color3(1, 1, 1);
  hullMat.backFaceCulling = false;
  const hull = sweep(
    "spaceHull",
    scene,
    S,
    run,
    sp,
    (s) => {
      const w = wallLat(s) + 0.25;
      return [
        { lat: w, h: 0.02, u: 0 },
        { lat: w, h: -0.75, u: 0.2 },
        { lat: w - 0.9, h: -1.6, u: 0.4 },
        { lat: -(w - 0.9), h: -1.6, u: 0.6 },
        { lat: -w, h: -0.75, u: 0.8 },
        { lat: -w, h: 0.02, u: 1 },
      ];
    },
    1 / 8,
    "down",
  );
  hull.material = hullMat;
  meshes.push(hull);

  // ---------- Barriers: a curtain of light, a glowing rail on top, posts; invisible walls for collisions.
  const curtainTex = canvasTexture(
    scene,
    "spaceCurtain",
    64,
    64,
    (c) => {
      const g = c.createLinearGradient(0, 0, 64, 0);
      g.addColorStop(0, "rgba(255,255,255,0.75)");
      g.addColorStop(0.12, "rgba(255,255,255,0.22)");
      g.addColorStop(0.6, "rgba(255,255,255,0.08)");
      g.addColorStop(0.92, "rgba(255,255,255,0.3)");
      g.addColorStop(1, "rgba(255,255,255,0.8)");
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    },
    true,
  );
  const curtainMat = new StandardMaterial("spaceCurtain", scene);
  curtainMat.disableLighting = true;
  curtainMat.emissiveColor = new Color3(0.25, 0.85, 1);
  curtainMat.opacityTexture = curtainTex;
  curtainMat.backFaceCulling = false;
  curtainMat.disableDepthWrite = true;
  const railMat = new StandardMaterial("spaceRail", scene);
  railMat.disableLighting = true;
  railMat.emissiveColor = new Color3(0.45, 0.95, 1);
  const postMat = new PBRMaterial("spacePost", scene);
  postMat.albedoColor = new Color3(0.55, 0.58, 0.66);
  postMat.metallic = 0.9;
  postMat.roughness = 0.3;
  for (const side of [-1, 1]) {
    const curtain = sweep(`spaceCurtain${side}`, scene, S, run, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l, h: 0.05, u: 0 },
        { lat: l, h: RAIL_HEIGHT - 0.05, u: 1 },
      ];
    }, 1 / 4, "up");
    curtain.material = curtainMat;
    meshes.push(curtain);

    const rail = sweep(`spaceRail${side}`, scene, S, run, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l - 0.1, h: RAIL_HEIGHT, u: 0 },
        { lat: l + 0.1, h: RAIL_HEIGHT, u: 1 },
      ];
    }, 1 / 4, "up");
    rail.material = railMat;
    meshes.push(rail);

    const wall = sweep(`wall${side}`, scene, S, run, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l, h: -1.5, u: 0 },
        { lat: l, h: 3.2, u: 1 },
      ];
    }, 1, "up");
    wall.isVisible = false;
    addPhysics(wall, null, 0.05);
    meshes.push(wall);

    const post = MeshBuilder.CreateBox(`spacePost${side}`, { width: 0.14, height: RAIL_HEIGHT + 0.1, depth: 0.14 }, scene);
    post.material = postMat;
    const mats: Matrix[] = [];
    const every = Math.max(1, Math.round(6 / sp));
    for (let i = 0; i < run.length; i += every) {
      const s = S[run[i]];
      const l = (wallLat(s) + 0.1) * side;
      const p = v3(s.pos).add(v3(s.right).scale(l)).add(v3(s.up).scale((RAIL_HEIGHT + 0.1) / 2));
      mats.push(Matrix.Compose(Vector3.One(), lookRotation(v3(s.tangent), v3(s.up)), p));
    }
    post.thinInstanceAdd(mats);
    meshes.push(post);
  }

  // ---------- Walls across both ends of the road: nobody drives off into space.
  const shieldMat = new StandardMaterial("spaceShield", scene);
  shieldMat.disableLighting = true;
  shieldMat.emissiveColor = new Color3(0.9, 0.35, 1);
  shieldMat.opacityTexture = curtainTex;
  shieldMat.backFaceCulling = false;
  shieldMat.disableDepthWrite = true;
  for (const [k, dir] of [
    [firstRoad, -1],
    [lastRoad, 1],
  ] as const) {
    const s = S[k];
    const w = wallLat(s) * 2 + 0.6;
    const fwd = v3(s.tangent);
    const rot = lookRotation(fwd, v3(s.up));
    const box = MeshBuilder.CreateBox(`endWall${k}`, { width: w, height: 4.5, depth: 1 }, scene);
    box.position = v3(s.pos).add(fwd.scale(dir * 0.5)).add(v3(s.up).scale(1.2));
    box.rotationQuaternion = rot;
    box.isVisible = false;
    new PhysicsAggregate(box, PhysicsShapeType.BOX, { mass: 0, friction: 0.05, restitution: 0.1 }, scene);
    meshes.push(box);
    const panel = MeshBuilder.CreatePlane(`endPanel${k}`, { width: w, height: 3 }, scene);
    panel.position = v3(s.pos).add(v3(s.up).scale(1.5));
    panel.rotationQuaternion = rot;
    panel.material = shieldMat;
    meshes.push(panel);
  }

  // ---------- Start line (on the Earth) and finish line (on the Moon).
  const checker = canvasTexture(scene, "spaceChecker", 512, 64, (c) => {
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 2; y++) {
        c.fillStyle = (x + y) % 2 ? "#111" : "#eee";
        c.fillRect(x * 32, y * 32, 32, 32);
      }
    }
  });
  const lineMat = new PBRMaterial("startLineMat", scene);
  lineMat.albedoTexture = checker;
  lineMat.emissiveTexture = checker;
  lineMat.emissiveColor = new Color3(0.35, 0.35, 0.35);
  lineMat.metallic = 0;
  lineMat.roughness = 0.7;
  lineMat.zOffset = -2;
  for (const k of [spline.startIndex, 0]) {
    const line = sweep(`line${k}`, scene, S, [k, (k + 1) % n], sp, (s) => [-1, 1].map((f) => ({ lat: (f * s.width) / 2, h: 0.015, u: (f + 1) / 2 })), 1 / sp, "up");
    line.material = lineMat;
    meshes.push(line);
  }

  // ---------- Grid: behind the start line on the launch pad.
  const grid: { pos: Vector3; rot: Quaternion }[] = [];
  const spacingSamples = Math.round(8 / sp);
  const paintMat = new StandardMaterial("gridPaint", scene);
  paintMat.disableLighting = true;
  paintMat.emissiveColor = new Color3(0.55, 0.9, 1);
  paintMat.zOffset = -2;
  for (let slot = 0; slot < 8; slot++) {
    const k = (((spline.startIndex - 4 - slot * spacingSamples) % n) + n) % n;
    const s = S[k];
    const lat = (slot % 2 === 0 ? -1 : 1) * s.width * 0.22;
    const pos = v3(s.pos).add(v3(s.right).scale(lat));
    const rot = lookRotation(v3(s.tangent), v3(s.up));
    grid.push({ pos, rot });
    const mark = MeshBuilder.CreateGround(`gridMark${slot}`, { width: 2.4, height: 0.25 }, scene);
    mark.position = pos.add(v3(s.up).scale(0.02)).add(v3(s.tangent).scale(2.6));
    mark.rotationQuaternion = rot;
    mark.material = paintMat;
    meshes.push(mark);
  }

  // ---------- Gates: "launch" over the start, "finish" on the Moon.
  const shadowCasters: Mesh[] = [];
  const gateMetal = new PBRMaterial("spaceGateMetal", scene);
  gateMetal.albedoColor = new Color3(0.2, 0.22, 0.3);
  gateMetal.metallic = 0.9;
  gateMetal.roughness = 0.35;
  const gateGlow = new StandardMaterial("spaceGateGlow", scene);
  gateGlow.disableLighting = true;
  gateGlow.emissiveColor = new Color3(0.3, 0.95, 1);
  const gate = (k: number, text: string, finish: boolean) => {
    const s = S[k];
    const t = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
    const r = new Vector3(s.right.x, 0, s.right.z).normalize();
    const base = v3(s.pos);
    const rot = lookRotation(t);
    const span = wallLat(s) * 2 + 2.4;
    const height = 10;
    for (const side of [-1, 1]) {
      const pylon = MeshBuilder.CreateBox("gatePylon", { width: 1.4, height: height + 4, depth: 1.8 }, scene);
      pylon.position = base.add(r.scale(side * (span / 2 + 0.7))).add(new Vector3(0, height / 2 - 2, 0));
      pylon.rotationQuaternion = rot;
      pylon.material = gateMetal;
      meshes.push(pylon);
      shadowCasters.push(pylon);
      const strip = MeshBuilder.CreateBox("gateStrip", { width: 0.2, height: height + 3, depth: 1.9 }, scene);
      strip.position = pylon.position.add(r.scale(-side * 0.62));
      strip.rotationQuaternion = rot;
      strip.material = gateGlow;
      meshes.push(strip);
    }
    const beam = MeshBuilder.CreateBox("gateBeam", { width: span + 2.8, height: 2.2, depth: 1.9 }, scene);
    beam.position = base.add(new Vector3(0, height + 0.6, 0));
    beam.rotationQuaternion = rot;
    beam.material = gateMetal;
    meshes.push(beam);
    shadowCasters.push(beam);
    const tex = signTexture(scene, text, finish);
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    const signMat = new StandardMaterial(`sign_${text}`, scene);
    signMat.disableLighting = true;
    signMat.emissiveTexture = tex;
    signMat.diffuseTexture = tex;
    for (const face of [-1, 1]) {
      const sign = MeshBuilder.CreatePlane("gateSign", { width: span * 0.9, height: 1.8 }, scene);
      sign.position = beam.position.add(t.scale(face * 0.97));
      sign.rotationQuaternion = lookRotation(t.scale(-face));
      sign.material = signMat;
      meshes.push(sign);
    }
  };
  gate((spline.startIndex + Math.round(6 / sp)) % n, "ROMAN RACE  ·  LAUNCH", false);
  gate(Math.round(2 / sp) % n, "FINISH", true);

  for (const m of meshes) {
    m.freezeWorldMatrix();
    m.isPickable = false;
    m.doNotSyncBoundingInfo = true;
  }
  const scroll = glow as Texture;
  return {
    meshes,
    surfaceOf: (body) => (body ? surfaceMap.get(body) ?? "asphalt" : "asphalt"),
    shadowReceivers: [road],
    shadowCasters,
    grid,
    animated,
    firstRoad,
    lastRoad,
    update(time: number) {
      // The chevrons run forward at 9 m/s.
      scroll.vOffset = -((time * 9) / TILE) % 1;
    },
  };
}
