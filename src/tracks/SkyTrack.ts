import {
  Color3,
  DynamicTexture,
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
} from "@babylonjs/core";
import type { SurfaceId } from "../physics/Surfaces";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSample, TrackSpline } from "./TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import type { BuiltTrack } from "./TrackBuilder";
import { lookRotation } from "../core/MathUtil";
import { canvasTexture, sweep } from "./SpaceTrack";

/**
 * Unicorns: the road in the sky. A pearly deck with rainbow shoulders, laid
 * on a bed of clouds, pink glass barriers with a glowing rail, and a rainbow
 * arch over the start line rising out of two clouds.
 */

/** Height of the rail on top of the barriers (m) */
const RAIL_HEIGHT = 1.2;
/** Metres of road per repeat of the road texture */
const TILE = 24;
export const RAINBOW = ["#ff3b3b", "#ff9a1f", "#ffe23d", "#4fdc4a", "#3fa9ff", "#5b5bff", "#b05cff"];

const v3 = (s: { x: number; y: number; z: number }) => new Vector3(s.x, s.y, s.z);

/** Pearly road plates with rainbow stripes on the shoulders. `edge`: u of the lane edges. */
function roadAlbedo(scene: Scene, edge: number): DynamicTexture {
  const W = 512;
  const H = 512;
  return canvasTexture(scene, "skyRoadAlbedo", W, H, (c) => {
    c.fillStyle = "#e9e1f2";
    c.fillRect(0, 0, W, H);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const x0 = edge * W;
    const x1 = (1 - edge) * W;
    const cols = 6;
    const rows = 4;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const g = 226 + Math.round(rnd() * 16);
        c.fillStyle = `rgb(${g},${g - 10},${Math.min(255, g + 8)})`;
        c.fillRect(x0 + ((x1 - x0) * i) / cols + 2, (H * j) / rows + 2, (x1 - x0) / cols - 4, H / rows - 4);
      }
    }
    // Shoulders: the rainbow, red on the outside.
    const band = x0 / RAINBOW.length;
    RAINBOW.forEach((col, i) => {
      c.fillStyle = col;
      c.fillRect(i * band, 0, band + 1, H);
      c.fillRect(W - (i + 1) * band, 0, band + 1, H);
    });
  });
}

/** What glows: the rainbow shoulders softly, white lane edges and dashes. */
function roadGlow(scene: Scene, edge: number): DynamicTexture {
  const W = 512;
  const H = 512;
  return canvasTexture(scene, "skyRoadGlow", W, H, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    const x0 = edge * W;
    const x1 = (1 - edge) * W;
    const band = x0 / RAINBOW.length;
    c.globalAlpha = 0.45;
    RAINBOW.forEach((col, i) => {
      c.fillStyle = col;
      c.fillRect(i * band, 0, band + 1, H);
      c.fillRect(W - (i + 1) * band, 0, band + 1, H);
    });
    c.globalAlpha = 1;
    c.shadowColor = "#ffffff";
    c.shadowBlur = 10;
    c.fillStyle = "#fff6ff";
    c.fillRect(x0 - 3, 0, 6, H);
    c.fillRect(x1 - 3, 0, 6, H);
    c.fillStyle = "rgba(255,210,250,0.6)";
    for (const f of [1 / 3, 2 / 3]) {
      const x = x0 + (x1 - x0) * f;
      for (let y = 0; y < H; y += 128) c.fillRect(x - 2, y + 10, 4, 54);
    }
  });
}

/** The rainbow's colours across a band: red at v = 1 (outside), violet at v = 0, soft edges. */
export function rainbowTexture(scene: Scene, name: string): DynamicTexture {
  const tex = new DynamicTexture(name, { width: 4, height: 128 }, scene, true);
  const c = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = c.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, "rgba(255,59,59,0)");
  g.addColorStop(0.07, "rgba(255,59,59,1)");
  RAINBOW.forEach((col, i) => g.addColorStop(0.1 + (0.8 * i) / (RAINBOW.length - 1), col));
  g.addColorStop(0.93, "rgba(176,92,255,1)");
  g.addColorStop(1, "rgba(176,92,255,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 4, 128);
  tex.hasAlpha = true;
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.update(true);
  return tex;
}

/**
 * A rainbow arch: a flat band from radius r0 to r1 over half a circle in the
 * local x-y plane (feet at ±x, top at +y), seen from both sides.
 */
export function rainbowArch(scene: Scene, name: string, r0: number, r1: number, mat: StandardMaterial, segments = 48): Mesh {
  const inner: Vector3[] = [];
  const outer: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI;
    inner.push(new Vector3(Math.cos(a) * r0, Math.sin(a) * r0, 0));
    outer.push(new Vector3(Math.cos(a) * r1, Math.sin(a) * r1, 0));
  }
  const m = MeshBuilder.CreateRibbon(name, { pathArray: [inner, outer], sideOrientation: Mesh.DOUBLESIDE }, scene);
  m.material = mat;
  m.isPickable = false;
  return m;
}

export function rainbowMaterial(scene: Scene, name: string, tex: Texture, alpha = 1): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true;
  m.emissiveTexture = tex;
  m.opacityTexture = tex;
  m.alpha = alpha;
  m.backFaceCulling = false;
  m.disableDepthWrite = true;
  return m;
}

/** A soft lumpy cloud puff (unit size): reused by the road bed and the cloud islands. */
export function cloudPuff(scene: Scene, name: string): Mesh {
  const m = MeshBuilder.CreateIcoSphere(name, { radius: 1, subdivisions: 2 }, scene);
  m.scaling.y = 0.62;
  m.bakeCurrentTransformIntoVertices();
  return m;
}

export function cloudMaterial(scene: Scene, name: string): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = new Color3(1, 0.93, 0.96);
  m.emissiveColor = new Color3(0.42, 0.3, 0.36);
  m.metallic = 0;
  m.roughness = 1;
  m.environmentIntensity = 0.6;
  return m;
}

export function buildSkyTrack(scene: Scene, def: TrackDef, spline: TrackSpline, q: QualityPreset): BuiltTrack {
  const S = spline.samples;
  const n = S.length;
  const sp = spline.spacing;
  const meshes: Mesh[] = [];
  const surfaceMap = new Map<PhysicsBody, SurfaceId>();
  const addPhysics = (mesh: Mesh, surface: SurfaceId | null, friction = 0.8) => {
    const agg = new PhysicsAggregate(mesh, PhysicsShapeType.MESH, { mass: 0, friction, restitution: 0.05 }, scene);
    if (surface) surfaceMap.set(agg.body, surface);
  };
  const wallLat = (s: TrackSample) => s.width / 2 + def.runoff - 0.2;
  // The whole loop, closed.
  const loop = [...Array.from({ length: n }, (_, k) => k), 0];

  // ---------- Road deck
  const half = def.width / 2 + def.runoff - 0.2;
  const edge = def.runoff / (2 * half);
  const roadMat = new PBRMaterial("road", scene);
  roadMat.albedoTexture = roadAlbedo(scene, edge);
  roadMat.emissiveTexture = roadGlow(scene, edge);
  roadMat.emissiveColor = new Color3(1, 1, 1);
  roadMat.metallic = 0.1;
  roadMat.roughness = 0.62;
  roadMat.environmentIntensity = 0.55;
  const road = sweep(
    "road",
    scene,
    S,
    loop,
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

  // ---------- Underside: a soft white hull, hidden in a bed of cloud puffs.
  const cloudMat = cloudMaterial(scene, "skyRoadCloud");
  const hull = sweep(
    "skyHull",
    scene,
    S,
    loop,
    sp,
    (s) => {
      const w = wallLat(s) + 0.25;
      return [
        { lat: w, h: 0.02, u: 0 },
        { lat: w, h: -0.8, u: 0.2 },
        { lat: w - 1.2, h: -1.9, u: 0.4 },
        { lat: -(w - 1.2), h: -1.9, u: 0.6 },
        { lat: -w, h: -0.8, u: 0.8 },
        { lat: -w, h: 0.02, u: 1 },
      ];
    },
    1 / 8,
    "down",
  );
  hull.material = cloudMat;
  meshes.push(hull);
  const puff = cloudPuff(scene, "skyRoadPuff");
  puff.material = cloudMat;
  const puffs: Matrix[] = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const step = Math.max(1, Math.round((q.tier === "low" ? 9 : 6.5) / sp));
  for (let k = 0; k < n; k += step) {
    const s = S[k];
    for (const side of [-1, 1]) {
      const r = 2.2 + rnd() * 1.6;
      const lat = side * (wallLat(s) + 0.8 + rnd() * 1.2);
      const p = v3(s.pos).add(v3(s.right).scale(lat)).add(v3(s.up).scale(-1.7 - rnd() * 0.7)).add(v3(s.tangent).scale((rnd() - 0.5) * 3));
      puffs.push(Matrix.Compose(new Vector3(r * 1.25, r, r * 1.1), Quaternion.RotationAxis(Vector3.Up(), rnd() * 6.28), p));
    }
    if (rnd() < 0.6) {
      // Under the deck: the top stays well below the road surface.
      const r = 2.6 + rnd() * 2;
      const p = v3(s.pos).add(v3(s.right).scale((rnd() - 0.5) * 6)).add(v3(s.up).scale(-0.6 - r * 0.62 - rnd()));
      puffs.push(Matrix.Compose(new Vector3(r * 1.3, r, r * 1.3), Quaternion.Identity(), p));
    }
  }
  puff.thinInstanceAdd(puffs);
  puff.alwaysSelectAsActiveMesh = true;
  meshes.push(puff);

  // ---------- Barriers: pink glass, a glowing rail, gold posts; invisible walls for collisions.
  const curtainTex = canvasTexture(
    scene,
    "skyCurtain",
    64,
    64,
    (c) => {
      const g = c.createLinearGradient(0, 0, 64, 0);
      g.addColorStop(0, "rgba(255,255,255,0.7)");
      g.addColorStop(0.15, "rgba(255,255,255,0.2)");
      g.addColorStop(0.6, "rgba(255,255,255,0.1)");
      g.addColorStop(0.9, "rgba(255,255,255,0.3)");
      g.addColorStop(1, "rgba(255,255,255,0.8)");
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    },
    true,
  );
  const curtainMat = new StandardMaterial("skyCurtain", scene);
  curtainMat.disableLighting = true;
  curtainMat.emissiveColor = new Color3(1, 0.55, 0.85);
  curtainMat.opacityTexture = curtainTex;
  curtainMat.backFaceCulling = false;
  curtainMat.disableDepthWrite = true;
  const railMat = new StandardMaterial("skyRail", scene);
  railMat.disableLighting = true;
  railMat.emissiveColor = new Color3(1, 0.85, 0.97);
  const postMat = new PBRMaterial("skyPost", scene);
  postMat.albedoColor = new Color3(1, 0.78, 0.35);
  postMat.metallic = 1;
  postMat.roughness = 0.25;
  for (const side of [-1, 1]) {
    const curtain = sweep(`skyCurtain${side}`, scene, S, loop, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l, h: 0.05, u: 0 },
        { lat: l, h: RAIL_HEIGHT - 0.05, u: 1 },
      ];
    }, 1 / 4, "up");
    curtain.material = curtainMat;
    meshes.push(curtain);
    const rail = sweep(`skyRail${side}`, scene, S, loop, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l - 0.1, h: RAIL_HEIGHT, u: 0 },
        { lat: l + 0.1, h: RAIL_HEIGHT, u: 1 },
      ];
    }, 1 / 4, "up");
    rail.material = railMat;
    meshes.push(rail);
    const wall = sweep(`wall${side}`, scene, S, loop, sp, (s) => {
      const l = wallLat(s) * side;
      return [
        { lat: l, h: -1.5, u: 0 },
        { lat: l, h: 3.2, u: 1 },
      ];
    }, 1, "up");
    wall.isVisible = false;
    addPhysics(wall, null, 0.05);
    meshes.push(wall);
    const post = MeshBuilder.CreateCylinder(`skyPost${side}`, { diameter: 0.14, height: RAIL_HEIGHT + 0.1, tessellation: 8 }, scene);
    post.material = postMat;
    const mats: Matrix[] = [];
    const every = Math.max(1, Math.round(6 / sp));
    for (let k = 0; k < n; k += every) {
      const s = S[k];
      const p = v3(s.pos).add(v3(s.right).scale((wallLat(s) + 0.1) * side)).add(v3(s.up).scale((RAIL_HEIGHT + 0.1) / 2));
      mats.push(Matrix.Compose(Vector3.One(), lookRotation(v3(s.tangent), v3(s.up)), p));
    }
    post.thinInstanceAdd(mats);
    post.alwaysSelectAsActiveMesh = true;
    meshes.push(post);
  }

  // ---------- Start line and grid.
  const checker = canvasTexture(scene, "skyChecker", 512, 64, (c) => {
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 2; y++) {
        c.fillStyle = (x + y) % 2 ? "#6a2c91" : "#fff4fd";
        c.fillRect(x * 32, y * 32, 32, 32);
      }
    }
  });
  const lineMat = new PBRMaterial("startLineMat", scene);
  lineMat.albedoTexture = checker;
  lineMat.emissiveTexture = checker;
  lineMat.emissiveColor = new Color3(0.3, 0.3, 0.3);
  lineMat.metallic = 0;
  lineMat.roughness = 0.7;
  lineMat.zOffset = -2;
  const line = sweep("startLine", scene, S, [0, 1], sp, (s) => [-1, 1].map((f) => ({ lat: (f * s.width) / 2, h: 0.015, u: (f + 1) / 2 })), 1 / sp, "up");
  line.material = lineMat;
  meshes.push(line);
  const grid: { pos: Vector3; rot: Quaternion }[] = [];
  const spacingSamples = Math.round(8 / sp);
  const paintMat = new StandardMaterial("gridPaint", scene);
  paintMat.disableLighting = true;
  paintMat.emissiveColor = new Color3(1, 0.6, 0.9);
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

  // ---------- A rainbow over the start line, its feet in two clouds.
  {
    const s = S[Math.round(6 / sp) % n];
    const t = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
    const r = new Vector3(s.right.x, 0, s.right.z).normalize();
    const span = wallLat(s) + 2.5;
    const tex = rainbowTexture(scene, "startRainbowTex");
    const arch = rainbowArch(scene, "startRainbow", span, span + 4.2, rainbowMaterial(scene, "startRainbow", tex, 0.95));
    arch.position = v3(s.pos).add(new Vector3(0, -0.6, 0));
    arch.rotationQuaternion = lookRotation(t);
    meshes.push(arch);
    const feet: Matrix[] = [];
    for (const side of [-1, 1]) {
      const base = v3(s.pos).add(r.scale(side * (span + 2.1)));
      feet.push(Matrix.Compose(new Vector3(4.2, 3.4, 4.2), Quaternion.Identity(), base.add(new Vector3(0, 0.4, 0))));
      feet.push(Matrix.Compose(new Vector3(3, 2.4, 3), Quaternion.Identity(), base.add(t.scale(2.6)).add(r.scale(side * 1.4)).add(new Vector3(0, 1.2, 0))));
      feet.push(Matrix.Compose(new Vector3(2.8, 2.2, 2.8), Quaternion.Identity(), base.add(t.scale(-2.4)).add(new Vector3(0, 1.6, 0))));
    }
    const footPuff = cloudPuff(scene, "startRainbowClouds");
    footPuff.material = cloudMat;
    footPuff.thinInstanceAdd(feet);
    footPuff.alwaysSelectAsActiveMesh = true;
    meshes.push(footPuff);
  }

  for (const m of meshes) {
    m.freezeWorldMatrix();
    m.isPickable = false;
    m.doNotSyncBoundingInfo = true;
  }
  return {
    meshes,
    surfaceOf: (body) => (body ? surfaceMap.get(body) ?? "asphalt" : "asphalt"),
    shadowReceivers: [road],
    shadowCasters: [],
    grid,
  };
}
