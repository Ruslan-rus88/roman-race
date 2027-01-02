import { BaseTexture, Color3, Constants, DynamicTexture, Material, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import type { CarDef } from "./CarDefinitions";
import { findPaint } from "./Paints";
import type { Vehicle } from "../physics/Vehicle";
import { BodyFrame, buildBodyMesh, buildCabinMesh, buildRearLamp, buildSurfacePatch, endFaceZ, sideXAt } from "./CarBody";
import { brakeDiscTexture, cabinTexture, carbonTexture, grilleTexture, liveryTexture, plateTexture, tireTexture, ventTexture } from "./CarTextures";
import { HEAD_PATCH, LAMP_RED, NOSE_BAR, TAIL_LAYOUT, carLights, headlightTextures, taillightTextures } from "./CarLights";
import { GLASSES, factoryGlass, findGlass } from "./Glass";
import { rimFor, rimStyleOf, type RimStyle } from "./Rims";
import { findGlow, glowColorAt, type GlowDef } from "./Underglow";
import { batWingMesh, buildBigWing, buildKitParts, buildPopups, cannon, finMesh, sharkFace } from "./KitParts";
import { buildBed, buildCockpit } from "./OpenParts";
import { buildPartyParts } from "./PartyParts";
import { buildBladeParts } from "./BladeParts";
import { buildTigerParts, type TigerLook } from "./TigerParts";
import { NEXUS_FLAME, buildNexusParts, nexusRing, type NexusLook } from "./NexusParts";
import { buildTankParts } from "./TankParts";
import { buildTurboParts } from "./TurboParts";
import { buildSweptHeadlights } from "./SweptLights";
import { ROLLER_DRUM, TRACTOR_REAR, WORK_KINDS, buildWorkParts, type WorkContext, type WorkKind } from "./WorkParts";

/** Tail-light glow: lights on (day and night) and braking */
const TAIL_ON = 1.5;
const TAIL_BRAKE = 3.2;

/** Textures shared by every car in a scene. */
interface SharedTextures {
  grille: Texture;
  vent: Texture;
  tire: Texture;
  disc: Texture;
}
const shared = new WeakMap<Scene, SharedTextures>();
function sharedTextures(scene: Scene): SharedTextures {
  let s = shared.get(scene);
  if (!s) {
    s = { grille: grilleTexture(scene), vent: ventTexture(scene), tire: tireTexture(scene), disc: brakeDiscTexture(scene) };
    shared.set(scene, s);
    scene.onDisposeObservable.addOnce(() => shared.delete(scene));
  }
  return s;
}

/** Flat black for locked cars in the garage (no details visible). Shared by every car in a scene. */
const silhouetteMats = new WeakMap<Scene, StandardMaterial>();
function silhouetteMaterial(scene: Scene): StandardMaterial {
  let m = silhouetteMats.get(scene);
  if (m) return m;
  m = new StandardMaterial("silhouette", scene);
  m.disableLighting = true;
  m.diffuseColor = m.specularColor = m.emissiveColor = Color3.Black();
  m.backFaceCulling = false;
  m.fogEnabled = false;
  silhouetteMats.set(scene, m);
  return m;
}

/**
 * Light pool of a headlight beam on the road (night): an additive, unlit
 * quad in front of the car. Shared by every car in a scene.
 */
const beamMats = new WeakMap<Scene, StandardMaterial>();
function beamMaterial(scene: Scene): StandardMaterial {
  let m = beamMats.get(scene);
  if (m) return m;
  const W = 128;
  const H = 256;
  const tex = new DynamicTexture("headBeamTex", { width: W, height: H }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  // Canvas top = far end of the quad. Two overlapping lobes (left and right
  // lamp) that fade out with distance, brightest a few metres ahead.
  ctx.save();
  ctx.translate(W / 2, H * 0.8);
  ctx.scale(1, 2.2);
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, W * 0.5);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.5, "rgba(170,170,170,1)");
  g.addColorStop(1, "rgba(0,0,0,1)");
  ctx.fillStyle = g;
  ctx.fillRect(-W / 2, -H, W, H * 2);
  ctx.restore();
  // Fade in from the bumper so the pool does not start with a hard edge.
  const fade = ctx.createLinearGradient(0, H, 0, H * 0.9);
  fade.addColorStop(0, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, H * 0.9, W, H * 0.1);
  tex.update(true);
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  m = new StandardMaterial("headBeam", scene);
  m.disableLighting = true;
  m.emissiveTexture = tex;
  m.emissiveColor = new Color3(1, 0.93, 0.8);
  m.opacityTexture = tex;
  tex.getAlphaFromRGB = true;
  m.alphaMode = Constants.ALPHA_ADD;
  m.fogEnabled = false;
  m.disableDepthWrite = true;
  m.zOffset = -2;
  m.backFaceCulling = true;
  beamMats.set(scene, m);
  scene.onDisposeObservable.addOnce(() => beamMats.delete(scene));
  return m;
}

/**
 * Underglow light pool: white, soft round the car's footprint (the quad is
 * 0.7 m bigger than the car on every side). Tinted per car by its material.
 */
const glowTextures = new WeakMap<Scene, DynamicTexture>();
function glowPoolTexture(scene: Scene): DynamicTexture {
  let tex = glowTextures.get(scene);
  if (tex) return tex;
  const W = 128;
  const H = 256;
  tex = new DynamicTexture("underglowTex", { width: W, height: H }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  // Several soft rounded rectangles: bright under the sills, fading outwards.
  const rr = (inset: number, r: number) => {
    const x = inset;
    const y = inset * 1.15;
    const w = W - inset * 2;
    const h = H - y * 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  for (let k = 0; k < 14; k++) {
    const f = k / 13;
    rr(4 + f * 26, 40 - f * 20);
    ctx.fillStyle = `rgba(255,255,255,${0.035 + f * f * 0.12})`;
    ctx.fill();
  }
  tex.update(true);
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.getAlphaFromRGB = true;
  glowTextures.set(scene, tex);
  scene.onDisposeObservable.addOnce(() => glowTextures.delete(scene));
  return tex;
}

interface Underglow {
  def: GlowDef;
  pool: Mesh;
  tubes: Mesh;
  poolMat: StandardMaterial;
  tubeMat: StandardMaterial;
  stop: (() => void) | null;
}

/**
 * A spoke on a wheel face (the wheel axis is x): a tapered block from radius
 * r0 (angle a0, depth x0) to radius r1 (angle a1, depth x1), w0/w1 wide and t
 * thick. x0 < x1 makes a concave face (hub set back from the lip); a1 != a0
 * sweeps the spoke like a turbine blade.
 */
function spoke(scene: Scene, r0: number, r1: number, a0: number, a1: number, x0: number, x1: number, w0: number, w1: number, t: number): Mesh {
  const box = MeshBuilder.CreateBox("spoke", { size: 1 }, scene);
  const pos = box.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const sx = Math.sign(pos[i]);
    const outer = pos[i + 1] > 0;
    const sz = Math.sign(pos[i + 2]);
    const r = outer ? r1 : r0;
    const a = outer ? a1 : a0;
    const w = outer ? w1 : w0;
    const x = (outer ? x1 : x0) + (sx * t) / 2;
    // Radial (cos, sin) and tangential (-sin, cos) directions in the y-z plane.
    pos[i] = x;
    pos[i + 1] = r * Math.cos(a) - (Math.sin(a) * sz * w) / 2;
    pos[i + 2] = r * Math.sin(a) + (Math.cos(a) * sz * w) / 2;
  }
  box.setVerticesData(VertexBuffer.PositionKind, pos);
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, box.getIndices()!, normals);
  box.setVerticesData(VertexBuffer.NormalKind, normals);
  return box;
}

/** How far the hub is set back from the lip (m; 0.06 when not listed) */
const HUB_DEPTH: Partial<Record<RimStyle, number>> = { turbine: 0.03, mesh: 0.045, wire: 0.01, aero: 0.012, steel: 0.03, saw: 0.02 };

/**
 * The spokes of a rim (right-hand wheel, face towards +x): faceX is the
 * depth of the lip, hubX of the hub (set back for a concave face).
 */
function wheelSpokes(scene: Scene, style: RimStyle, rimR: number, faceX: number, hubX: number): Mesh[] {
  const parts: Mesh[] = [];
  const hubR = 0.075;
  const edge = rimR - 0.006;
  const at = (r: number) => hubX + (faceX - hubX) * ((r - hubR) / (edge - hubR));
  switch (style) {
    case "split": {
      // Seven Y-spokes: a stem that splits in two before the lip.
      const split = hubR + (edge - hubR) * 0.42;
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        parts.push(spoke(scene, hubR - 0.01, split, a, a, hubX, at(split), 0.046, 0.04, 0.034));
        for (const d of [-1, 1]) parts.push(spoke(scene, split - 0.012, edge, a + d * 0.03, a + d * 0.2, at(split), faceX, 0.026, 0.034, 0.03));
      }
      break;
    }
    case "mesh": {
      // Cross-laced mesh: two layers of thin spokes leaning opposite ways, and an inner ring.
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        for (const d of [-1, 1]) parts.push(spoke(scene, hubR + 0.01, edge, a, a + d * 0.42, hubX + (d > 0 ? 0.004 : 0), faceX - (d > 0 ? 0 : 0.006), 0.016, 0.02, 0.016));
        parts.push(spoke(scene, hubR - 0.01, hubR + 0.03, a, a, hubX, hubX + 0.006, 0.05, 0.05, 0.03));
      }
      const ring = MeshBuilder.CreateTorus("meshRing", { diameter: (hubR + 0.03) * 2, thickness: 0.016, tessellation: 24 }, scene);
      ring.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(hubX + 0.008, 0, 0)));
      parts.push(ring);
      break;
    }
    case "five": {
      // Five broad spokes that flare towards the lip, with a groove-like split.
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        for (const d of [-1, 1]) parts.push(spoke(scene, hubR - 0.012, edge, a + d * 0.05, a + d * 0.13, hubX, faceX, 0.04, 0.07, 0.04));
      }
      break;
    }
    case "turbine": {
      // Fourteen swept blades, curved in two segments.
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        const mid = hubR + (edge - hubR) * 0.5;
        parts.push(spoke(scene, hubR - 0.008, mid, a, a + 0.14, hubX, at(mid), 0.018, 0.026, 0.026));
        parts.push(spoke(scene, mid - 0.006, edge, a + 0.14, a + 0.46, at(mid), faceX, 0.026, 0.038, 0.024));
      }
      break;
    }
    case "cross": {
      // Four broad straight spokes in an X.
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k / 4) * Math.PI * 2;
        parts.push(spoke(scene, hubR - 0.012, edge, a, a, hubX, faceX, 0.075, 0.1, 0.045));
      }
      break;
    }
    case "blade": {
      // Six sharp scythe blades, deeply dished.
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const mid = hubR + (edge - hubR) * 0.45;
        parts.push(spoke(scene, hubR - 0.012, mid, a, a + 0.12, hubX, at(mid), 0.05, 0.05, 0.034));
        parts.push(spoke(scene, mid - 0.01, edge, a + 0.12, a + 0.55, at(mid), faceX, 0.05, 0.012, 0.03));
      }
      break;
    }
    case "web": {
      // Five pairs of slim Y-spokes, webbed together near the hub (Vampa).
      const split = hubR + (edge - hubR) * 0.5;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        for (const d of [-1, 1]) {
          const mid = a + d * 0.2;
          parts.push(spoke(scene, hubR - 0.012, split, a + d * 0.3, mid, hubX, at(split), 0.03, 0.024, 0.03));
          for (const e of [-1, 1]) parts.push(spoke(scene, split - 0.01, edge, mid + e * 0.02, mid + e * 0.15, at(split), faceX, 0.016, 0.02, 0.024));
        }
        parts.push(spoke(scene, hubR - 0.012, hubR + 0.05, a, a, hubX - 0.004, at(hubR + 0.05) - 0.004, 0.06, 0.07, 0.02));
      }
      break;
    }
    case "star": {
      // Five points: broad at the hub, sharp at the lip, a thin spoke between them.
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        parts.push(spoke(scene, hubR - 0.03, edge, a, a, hubX, faceX, 0.15, 0.022, 0.045));
        parts.push(spoke(scene, hubR - 0.01, edge, a + Math.PI / 5, a + Math.PI / 5, hubX - 0.01, faceX - 0.01, 0.026, 0.02, 0.02));
      }
      break;
    }
    case "wire": {
      // Classic wire wheel: thin crossed spokes in two layers and a big knock-off hub.
      for (let k = 0; k < 18; k++) {
        const a = (k / 18) * Math.PI * 2;
        for (const d of [-1, 1]) parts.push(spoke(scene, hubR - 0.02, edge, a, a + d * 0.38, hubX + (d > 0 ? 0.022 : 0), faceX - 0.014, 0.008, 0.008, 0.008));
      }
      const cone = MeshBuilder.CreateCylinder("wireHub", { diameterTop: 0.07, diameterBottom: 0.15, height: 0.05, tessellation: 16 }, scene);
      cone.bakeTransformIntoVertices(Matrix.RotationZ(-Math.PI / 2).multiply(Matrix.Translation(hubX + 0.015, 0, 0)));
      parts.push(cone);
      break;
    }
    case "aero": {
      // Nearly closed disc: ten wide blades with narrow slots between them.
      parts.push(disc(scene, edge * 0.6, 0.022, hubX));
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        parts.push(spoke(scene, edge * 0.56, edge, a, a + 0.1, at(edge * 0.56), faceX, edge * 0.37, edge * 0.5, 0.02));
      }
      break;
    }
    case "steel": {
      // Plain steel wheel: a dished disc with round-ish holes near the lip.
      parts.push(disc(scene, edge * 0.7, 0.02, hubX));
      const ring = MeshBuilder.CreateTorus("steelRing", { diameter: edge * 1.02, thickness: 0.028, tessellation: 28 }, scene);
      ring.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(hubX + 0.008, 0, 0)));
      parts.push(ring);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        parts.push(spoke(scene, edge * 0.66, edge, a, a, hubX, faceX - 0.01, edge * 0.3, edge * 0.42, 0.018));
      }
      break;
    }
    case "flake": {
      // Snowflake: six arms, each with two pairs of side branches.
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        parts.push(spoke(scene, hubR - 0.01, edge, a, a, hubX, faceX, 0.034, 0.026, 0.03));
        for (const [r0, r1, da] of [[0.38, 0.66, 0.4], [0.66, 1, 0.3]]) {
          for (const d of [-1, 1]) parts.push(spoke(scene, edge * r0, edge * r1, a, a + d * da, at(edge * r0), at(edge * r1), 0.024, 0.018, 0.024));
        }
      }
      break;
    }
    case "saw": {
      // Circular saw: a disc with sharp raked teeth out to the lip.
      parts.push(disc(scene, edge * 0.72, 0.02, hubX));
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        parts.push(spoke(scene, edge * 0.66, edge, a, a + 0.26, hubX, faceX, edge * 0.3, 0.008, 0.02));
      }
      break;
    }
  }
  return parts;
}

/** A flat round plate on a wheel face: radius, thickness, depth */
function disc(scene: Scene, r: number, t: number, x: number): Mesh {
  const m = MeshBuilder.CreateCylinder("rimDisc", { diameter: r * 2, height: t, tessellation: 32 }, scene);
  m.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(x, 0, 0)));
  return m;
}

function pbr(scene: Scene, name: string, color: Color3 | string, metallic: number, roughness: number, clearCoat = false): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = typeof color === "string" ? Color3.FromHexString(color).toLinearSpace() : color;
  m.metallic = metallic;
  m.roughness = roughness;
  if (clearCoat) {
    m.clearCoat.isEnabled = true;
    m.clearCoat.intensity = 1;
    m.clearCoat.roughness = 0.04;
  }
  return m;
}

export interface CarVisualOptions {
  /** Race number on the doors */
  number?: number;
  /** Window tint id (Glass.ts); the car's factory tint by default */
  glass?: string;
  /** Underglow id (Underglow.ts), or none */
  glow?: string | null;
  /** Rim colour id (Rims.ts); the car's factory rims by default */
  rim?: string;
}

/**
 * Procedural sports car built from the car's body data: a sculpted shell with
 * wheel arches, a glass house, LED lights, plates, aero parts and detailed
 * wheels. Every car is an original fictional design.
 */
export class CarVisual {
  readonly root: TransformNode;
  readonly body: Mesh;
  readonly wheels: TransformNode[] = [];
  readonly meshes: Mesh[] = [];
  private readonly wheelSpin: TransformNode[] = [];
  private readonly spinAngle = [0, 0, 0, 0];
  /** Look-only size of each wheel relative to the physical one (tractor rear wheels, roller drum) */
  private readonly wheelScale = [1, 1, 1, 1];
  private readonly poseSpin: (number | null)[] = [null, null, null, null];
  /** Trucks' extra rear axles: they copy a rear wheel's height and spin */
  private readonly extraWheels: { node: TransformNode; spin: TransformNode; src: number }[] = [];
  private drum: { steer: TransformNode; spin: TransformNode } | null = null;
  /** Tank: the treads (drawn instead of the wheels) and how far they have run (m) */
  private tank: { belt: Texture; link: number; rollers: { node: TransformNode; radius: number }[]; dist: number; lastSpin: number } | null = null;
  private readonly animators: ((t: number) => void)[] = [];
  /** Booster flames: where they come out (car coordinates), which way, how wide and long */
  private readonly flameMounts: { pos: Vector3; dir: Vector3; size: number; len: number }[] = [];
  private flames: { nodes: TransformNode[]; mats: StandardMaterial[]; stop: () => void } | null = null;
  private flamesOn = false;
  /** NEXUS R-1: its neon, active wing and flying stance (null: another car) */
  nexus: NexusLook | null = null;
  /** AirTiger: its rising bumper (null: another car) */
  private tiger: TigerLook | null = null;
  private stopAnimation: (() => void) | null = null;
  private readonly frame: BodyFrame;
  private readonly paintMat: PBRMaterial;
  private readonly cabinMat: PBRMaterial;
  /** See-through windshield of a car without a roof */
  private openGlass: PBRMaterial | null = null;
  private readonly tailMat: PBRMaterial;
  /** Plain red lights (light bar, rear fog light): lit like the tail lamps */
  private readonly tailSolidMat: PBRMaterial;
  private readonly headMat: PBRMaterial;
  private lightsOn = true;
  private beam: Mesh | null = null;
  /** Car-local point in front of the nose, between the headlights (where the beam starts) */
  readonly headlightPos: Vector3;
  /** Car-local muzzle of the sport cannon (where weapons fire from), if the car has one */
  muzzlePos: Vector3 | null = null;
  /** Plain paint for parts without livery UVs (shark fins) */
  private readonly skinMat: PBRMaterial;
  private readonly number: number;
  private cabinVRight: number[] = [];
  private braking = false;
  private glassId: string;
  private rimMat: PBRMaterial | null = null;
  private underglow: Underglow | null = null;
  /** Textures made for this car only (shared light/grille textures are not listed). */
  private readonly ownTextures: BaseTexture[] = [];
  /** Materials made for this car */
  private readonly materials: Material[];
  /** Small parts dropped at a distance: [mesh, 1 = tiny (hidden first), 2 = small] */
  private readonly detailParts: [Mesh, 1 | 2][] = [];
  /** Real materials while the car is shown as a black silhouette */
  private silhouette: Map<Mesh, Material | null> | null = null;

  constructor(
    readonly scene: Scene,
    readonly def: CarDef,
    parent: TransformNode,
    private paintHex = def.colors.paint,
    readonly id = def.id,
    options: CarVisualOptions = {},
  ) {
    this.root = new TransformNode(`carVisual_${id}`, scene);
    const firstMaterial = scene.materials.length;
    this.root.parent = parent;
    this.number = options.number ?? def.raceNumber ?? 7;
    this.glassId = options.glass ?? factoryGlass(def);
    const f = (this.frame = new BodyFrame(def));
    const b = def.body;
    const tex = sharedTextures(scene);
    const add = (mesh: Mesh, mat: PBRMaterial, parentNode: TransformNode = this.root) => {
      mesh.material = mat;
      mesh.parent = parentNode;
      mesh.isPickable = false;
      this.meshes.push(mesh);
      return mesh;
    };

    // ---- Materials
    this.paintMat = pbr(scene, `paint_${id}`, Color3.White(), 0.45, 0.34, true);
    this.cabinMat = pbr(scene, `cabin_${id}`, Color3.White(), 0.25, 0.12, true);
    this.cabinMat.environmentIntensity = 1.25;
    this.applyLivery();
    const dark = pbr(scene, `trim_${id}`, new Color3(0.022, 0.023, 0.026), 0.3, 0.4);
    const accent = pbr(scene, `accent_${id}`, def.colors.accent, 0.3, 0.3, true);
    const chrome = pbr(scene, `chrome_${id}`, new Color3(0.8, 0.8, 0.82), 1, 0.18);
    const grille = pbr(scene, `grille_${id}`, Color3.White(), 0.2, 0.5);
    grille.albedoTexture = tex.grille;
    // Lamps: the lens shape is in the texture (alpha-tested), see CarLights.
    const lights = def.lights ?? carLights(def.id);
    const lampMat = (name: string, metallic: number, roughness: number) => {
      const m = pbr(scene, name, Color3.White(), metallic, roughness, true);
      m.emissiveColor = new Color3(1, 1, 1);
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
      m.useAlphaFromAlbedoTexture = true;
      m.alphaCutOff = 0.5;
      return m;
    };
    const head = (this.headMat = lampMat(`head_${id}`, 0.4, 0.12));
    head.emissiveIntensity = 2.2;
    const tail = (this.tailMat = lampMat(`tail_${id}`, 0.1, 0.2));
    tail.emissiveIntensity = TAIL_ON;
    // Tail lights glow in the car's own colour (red, blue, gold…).
    const tailColor = Color3.FromHexString(lights.tailColor ?? LAMP_RED);
    const tailSolid = (this.tailSolidMat = pbr(scene, `tailSolid_${id}`, tailColor.scale(0.25), 0.1, 0.2, true));
    tailSolid.emissiveColor = tailColor;
    tailSolid.emissiveIntensity = TAIL_ON;
    const plate = pbr(scene, `plate_${id}`, Color3.White(), 0, 0.5);
    plate.albedoTexture = plateTexture(scene, `SPQR ${String(100 + ((this.number * 37) % 900)).padStart(3, "0")}`);
    this.ownTextures.push(plate.albedoTexture);
    const vent = pbr(scene, `vent_${id}`, Color3.White(), 0.2, 0.5);
    vent.albedoTexture = tex.vent;
    this.skinMat = pbr(scene, `skin_${id}`, this.paintHex, 0.45, 0.34, true);
    this.skinMat.backFaceCulling = false;
    this.skinMat.twoSidedLighting = true;
    this.paintSkin();
    this.applyFinish();
    const special = def.special;
    const sporty = !special;
    /** Vampa and NEXUS R-1 bring their own intakes, pods, canards and wings (no door handles, plates or antenna) */
    const ownAero = !!(def.blade || def.nexus);
    const kit = def.kit ?? {};
    /** Smooth show-car bodies (and the tank): no handles, mirrors, plates or antenna */
    const sleek = special === "shark" || special === "bat" || special === "tank";
    /** Working machines: tractor, forklift, mixer, roller, fire engine (and the tank) */
    const work = !!special && (WORK_KINDS.has(special) || special === "tank");

    // ---- Body and glass house
    this.body = add(buildBodyMesh(scene, f, `body_${id}`), this.paintMat);
    if (b.cabin.open) {
      // No roof: only a windshield, of glass one can see through (OpenParts.ts).
      this.openGlass = pbr(scene, `glass_${id}`, Color3.White(), 0.1, 0.04);
      this.openGlass.alpha = 0.45;
      this.openGlass.backFaceCulling = false;
    } else {
      const cabin = buildCabinMesh(scene, f, `cabin_${id}`);
      this.cabinVRight = cabin.vRight;
      add(cabin.mesh, this.cabinMat);
    }
    this.paintCabin();

    // Detail parts are grouped by material and merged at the end: one draw
    // call per material instead of one per part (a car was ~45 draw calls).
    const groups = new Map<PBRMaterial, Mesh[]>();
    const part = (mesh: Mesh, mat: PBRMaterial) => {
      let g = groups.get(mat);
      if (!g) groups.set(mat, (g = []));
      g.push(mesh);
      return mesh;
    };
    const led = pbr(scene, `led_${id}`, new Color3(0.9, 0.95, 1), 0, 0.2);
    led.emissiveColor = new Color3(0.82, 0.9, 1);
    led.emissiveIntensity = 2.4;
    const archHalf = f.archR / f.length;

    // ---- Lights (follow the body surface), side intakes, door handles
    for (const side of [1, -1] as const) {
      const lp = lights.headPatch ?? HEAD_PATCH;
      const lamp = part(buildSurfacePatch(scene, f, `headlight_${id}`, lp.t0, lp.t1, lp.s0, lp.s1, side, def.blade ? 0.016 : def.nexus ? 0.008 : 0.005, 14, 10, true), head);
      if (side === 1) {
        const t = headlightTextures(scene, lights.head, lamp.metadata.lengthU, lamp.metadata.lengthV, !def.custom);
        if (def.custom) this.ownTextures.push(t.albedo, t.emissive);
        head.albedoTexture = t.albedo;
        head.emissiveTexture = t.emissive;
      }
      if (b.hoodVents) part(buildSurfacePatch(scene, f, `vent_${id}`, b.cabin.end + 0.05, b.cabin.end + 0.13, 12.3, 13.5, side, 0.004, 4, 3), vent);
      // Air intake ahead of the rear wheel.
      const it0 = f.tRear + archHalf + 0.025;
      if (sporty && !ownAero) part(buildSurfacePatch(scene, f, `sideIntake_${id}`, it0, it0 + 0.085, 4.8, 6.7, side, 0.004, 4, 3), vent);
      if (sleek || ownAero) continue;
      // Flush door handle.
      const ht = b.cabin.start + (b.cabin.end - b.cabin.start) * 0.42;
      const hp = f.surface(ht, 7.4);
      const handle = MeshBuilder.CreateBox(`handle_${id}`, { width: 0.014, height: 0.022, depth: 0.15 }, scene);
      handle.position.set(side * (Math.abs(hp.x) + 0.004), hp.y, hp.z);
      part(handle, dark);
    }
    // Swept headlights (Gold Car): 3D light guides and lenses under a glass cover.
    if (lights.head === "swept") {
      buildSweptHeadlights(scene, f, id, lights.headPatch ?? HEAD_PATCH, head.albedoTexture as Texture, part, {
        led,
        chrome,
        make: (name, color, metallic, roughness) => pbr(scene, name, color, metallic, roughness),
      });
    }
    // Tail lamps: lenses just under the rear shoulder that wrap around the
    // corners onto the sides; the design decides their size and shape.
    const tl = TAIL_LAYOUT[lights.tail];
    // Gold Car: the lights right at the top of the tail, under the deck.
    const lampTop = f.topAt(0, 1) - (def.turbo ? 0.035 : 0.07);
    const lampBottom = Math.max(f.bottom(0) + 0.12, lampTop - tl.height);
    for (const side of [1, -1] as const) {
      const lamp = part(buildRearLamp(scene, f, `taillight_${id}`, side, lampBottom, lampTop, tl.inner, tl.wrap), tail);
      if (side === 1) {
        const md = lamp.metadata;
        const t = taillightTextures(scene, lights.tail, md.lengthU, md.lengthV, md.corner, lights.tailColor, !def.custom);
        if (def.custom) this.ownTextures.push(t.albedo, t.emissive);
        tail.albedoTexture = t.albedo;
        tail.emissiveTexture = t.emissive;
      }
    }
    // A light bar joining the two lamps (some designs).
    if (tl.bar && special !== "bat") {
      const barH = lampBottom + (lampTop - lampBottom) * 0.65;
      const bar = MeshBuilder.CreateBox(`lightbar_${id}`, { width: sideXAt(f, 0, barH) * tl.inner * 2 + 0.02, height: 0.018, depth: 0.012 }, scene);
      bar.position.set(0, f.groundY + barH, endFaceZ(f, barH, -1) - 0.003);
      part(bar, tailSolid);
    }
    // LED light bar across the nose (some designs).
    if (NOSE_BAR.has(lights.head)) {
      const noseH = f.top(1) - 0.035;
      const ledBar = MeshBuilder.CreateBox(`ledBar_${id}`, { width: f.halfWidth(0.99) * 1.25, height: 0.014, depth: 0.02 }, scene);
      ledBar.position.set(0, f.groundY + noseH, endFaceZ(f, noseH, 1) + 0.002);
      part(ledBar, led);
    }
    const lampP = f.surface(0.96, 9.5);
    this.headlightPos = new Vector3(0, lampP.y, f.zAt(1) + 0.25);

    // ---- Front face: intake, grille, plate, splitter, canards
    const fb = f.bottom(1);
    const fz = (h: number) => endFaceZ(f, h, 1);
    const frontW = f.halfWidth(0.99) * 2;
    const intakeH = fb + 0.1;
    // Gold Car: a taller lower intake (its corner intakes are in TurboParts).
    const intake = MeshBuilder.CreateBox(`intake_${id}`, { width: frontW * (def.turbo ? 0.82 : 0.78), height: def.turbo ? 0.19 : 0.13, depth: 0.03 }, scene);
    intake.position.set(0, f.groundY + intakeH, fz(intakeH) - 0.006);
    if (special !== "shark" && kit.front !== "shark") part(intake, grille);
    else intake.dispose();
    const upperH = f.top(1) - 0.08;
    if (upperH - intakeH > 0.16 && !sleek) {
      const upper = MeshBuilder.CreateBox(`grilleUp_${id}`, { width: frontW * 0.36, height: 0.05, depth: 0.03 }, scene);
      upper.position.set(0, f.groundY + upperH - 0.02, fz(upperH - 0.02) - 0.006);
      part(upper, grille);
    }
    const plateF = MeshBuilder.CreateBox(`plateF_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateF.position.set(0, f.groundY + intakeH + 0.005, fz(intakeH) + 0.012);
    if (sleek || def.turbo || ownAero || def.tiger || kit.front === "shark") plateF.dispose();
    else part(plateF, plate);
    /** Carbon weave of Gold Car's splitter and of everything black on Vampa */
    let carbon = dark;
    if (sporty) {
      // Gold Car and Vampa: a wide carbon splitter sticking well out in front.
      const big = def.turbo || ownAero ? 1 : 0;
      const splitter = MeshBuilder.CreateBox(`splitter_${id}`, { width: frontW * (0.96 + big * 0.12), height: 0.025, depth: 0.16 + big * 0.12 }, scene);
      splitter.position.set(0, f.groundY + fb + 0.012, fz(fb + 0.03) - 0.02 + big * 0.06);
      if (def.tiger) splitter.dispose(); // the rising bumper (TigerParts)
      else if (big) {
        // Matte carbon weave; satin on Vampa.
        carbon = pbr(scene, `carbon_${id}`, Color3.White(), 0.15, def.blade ? 0.38 : def.nexus ? 0.3 : 0.6);
        const ct = carbonTexture(scene);
        this.ownTextures.push(ct);
        carbon.albedoTexture = ct;
        part(splitter, carbon);
      } else part(splitter, dark);
    }
    for (const side of sporty && !ownAero && !def.tiger ? [1, -1] : []) {
      const ct = 0.955;
      const canard = MeshBuilder.CreateBox(`canard_${id}`, { width: 0.11, height: 0.012, depth: 0.09 }, scene);
      canard.position.set(side * (f.halfWidth(ct) + 0.02), f.groundY + f.bottom(ct) + 0.13, f.zAt(ct));
      canard.rotation.z = side * 0.28;
      canard.rotation.x = -0.15;
      part(canard, dark);
    }

    // ---- Rear face: plate, diffuser with fog light, exhausts
    const rb = f.bottom(0);
    const plateH = rb + (f.top(0) - rb) * 0.45;
    const plateR = MeshBuilder.CreateBox(`plateR_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateR.position.set(0, f.groundY + plateH, endFaceZ(f, plateH, -1) - 0.012);
    plateR.rotation.y = Math.PI;
    if (special === "bat" || def.turbo || ownAero || kit.jets) plateR.dispose(); // the turbine sits there
    else part(plateR, plate);
    const rearW = f.halfWidth(0.01) * 2;
    const diffZ = endFaceZ(f, rb + 0.04, -1) + 0.07;
    // Gold Car (and Vampa): a big carbon diffuser low under the turbines, with six tall fins.
    const turbo = def.turbo || ownAero ? 1 : 0;
    if (sporty) {
      const diff = MeshBuilder.CreateBox(`diffuser_${id}`, { width: rearW * (ownAero ? 0.78 : 0.86 + turbo * 0.1), height: 0.08 + turbo * 0.02, depth: 0.22 + turbo * 0.1 }, scene);
      diff.position.set(0, f.groundY + rb + 0.02 - turbo * 0.04, diffZ - turbo * 0.04);
      part(diff, dark);
    }
    const fins = turbo ? 3 : 2;
    for (let k = -fins; k <= fins; k++) {
      if (k === 0 || !sporty) continue;
      const fin = MeshBuilder.CreateBox(`fin_${id}`, { width: 0.012, height: 0.09 + turbo * 0.05, depth: 0.24 + turbo * 0.1 }, scene);
      fin.position.set(k * rearW * (turbo ? 0.1 : 0.12), f.groundY + rb - 0.005 - turbo * 0.04, diffZ - 0.02 - turbo * 0.06);
      part(fin, dark);
    }
    // Gold Car: the light sits in the middle of its black bumper, which stands out further.
    const fogH = rb + 0.05 + turbo * 0.04;
    const fog = MeshBuilder.CreateBox(`fogLight_${id}`, { width: 0.09 + turbo * 0.08, height: 0.045 - turbo * 0.015, depth: 0.02 }, scene);
    fog.position.set(0, f.groundY + fogH, endFaceZ(f, fogH, -1) - 0.035 - turbo * 0.03);
    if (kit.pipes === "center") fog.dispose(); // the pipes sit there
    else part(fog, tailSolid);
    const pipes = b.exhausts;
    for (let k = 0; k < pipes; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      const inner = pipes === 4 && k >= 2;
      // Gold Car: two big pipes close together in each corner of the diffuser.
      const x = side * rearW * (turbo ? (inner ? 0.33 : 0.41) : inner ? 0.27 : 0.36);
      const pipe = MeshBuilder.CreateCylinder(`exhaust_${id}`, { diameter: turbo ? 0.1 : 0.085, height: 0.14, tessellation: 16 }, scene);
      pipe.rotation.x = Math.PI / 2;
      const h = rb + (turbo ? 0.08 : 0.06);
      pipe.position.set(x, f.groundY + h, endFaceZ(f, h, -1) - 0.02 - turbo * 0.02);
      part(pipe, chrome);
      const hole = MeshBuilder.CreateDisc(`exhaustIn_${id}`, { radius: turbo ? 0.041 : 0.034, tessellation: 14 }, scene);
      hole.position.set(x, f.groundY + h, pipe.position.z - 0.071);
      part(hole, dark);
      // gRSport and built cars: the booster fires flames out of the tailpipes.
      if (special === "sport" || def.custom) this.flameMounts.push({ pos: new Vector3(x, f.groundY + h, pipe.position.z - 0.075), dir: new Vector3(0, 0, -1), size: 0.14, len: 1.7 });
    }

    // ---- Sides: skirts with an accent line, mirrors
    const skirtT0 = f.tRear + archHalf;
    const skirtT1 = f.tFront - archHalf;
    for (const side of [1, -1]) {
      const zs0 = f.zAt(skirtT0);
      const zs1 = f.zAt(skirtT1);
      const tm = (skirtT0 + skirtT1) / 2;
      const sx = f.halfWidth(tm) * 0.985;
      const skirt = MeshBuilder.CreateBox(`skirt_${id}`, { width: 0.05, height: 0.06, depth: zs1 - zs0 }, scene);
      skirt.position.set(side * sx, f.groundY + b.rideHeight + 0.025, (zs0 + zs1) / 2);
      const line = MeshBuilder.CreateBox(`skirtLine_${id}`, { width: 0.008, height: 0.016, depth: (zs1 - zs0) * 0.9 }, scene);
      line.position.set(side * (sx + 0.027), f.groundY + b.rideHeight + 0.03, (zs0 + zs1) / 2);
      if (work || ownAero) {
        // (Vampa has side pods instead.)
        skirt.dispose();
        line.dispose();
      } else {
        part(skirt, dark);
        if (kit.sides) line.dispose(); // covered by the body kit
        else part(line, accent);
      }
      if (sleek) continue; // no mirrors on a fish (or a bat)
      const mt = b.cabin.end - 0.05;
      const mx = f.edgeX(mt) * b.cabin.width;
      const mh = f.topAt(mt, b.cabin.width);
      const mirror = MeshBuilder.CreateSphere(`mirror_${id}`, { segments: 8, diameterX: 0.12, diameterY: 0.085, diameterZ: 0.17 }, scene);
      mirror.position.set(side * (mx + 0.16), f.groundY + mh + 0.11, f.zAt(mt) - 0.02);
      part(mirror, this.paintMat);
      const stalk = MeshBuilder.CreateBox(`mirrorStalk_${id}`, { width: 0.14, height: 0.025, depth: 0.05 }, scene);
      stalk.position.set(side * (mx + 0.08), f.groundY + mh + 0.07, f.zAt(mt) - 0.02);
      stalk.rotation.z = side * 0.45;
      part(stalk, dark);
    }
    // Shark-fin antenna at the back of the roof.
    if (!sleek && !b.cabin.open && !ownAero) {
      const c = b.cabin;
      const fin = MeshBuilder.CreateCylinder(`antenna_${id}`, { diameterTop: 0.01, diameterBottom: 0.05, height: 0.07, tessellation: 6 }, scene);
      fin.scaling.z = 2.6;
      fin.position.set(0, f.groundY + c.roofHeight + 0.03, f.zAt(c.roofStart + 0.03));
      part(fin, dark);
    }

    // ---- Aero
    if (b.wing === "gt") {
      const wt = 0.045;
      const wh = f.top(wt) + 0.3;
      const span = b.width * 0.86;
      const wing = MeshBuilder.CreateBox(`wing_${id}`, { width: span, height: 0.03, depth: 0.3 }, scene);
      wing.position.set(0, f.groundY + wh, f.zAt(wt) - 0.03);
      wing.rotation.x = -0.1;
      // Gold Car: the wing is gold like the body.
      const wingMat = def.turbo ? this.skinMat : accent;
      part(wing, wingMat);
      for (const side of [1, -1]) {
        const plateEnd = MeshBuilder.CreateBox(`wingEnd_${id}`, { width: 0.012, height: 0.16, depth: 0.36 }, scene);
        plateEnd.position.set((side * span) / 2, f.groundY + wh - 0.03, f.zAt(wt) - 0.03);
        part(plateEnd, wingMat);
        const post = MeshBuilder.CreateBox(`wingPost_${id}`, { width: 0.025, height: 0.3, depth: 0.1 }, scene);
        post.position.set(side * span * 0.28, f.groundY + wh - 0.15, f.zAt(wt) + 0.02);
        part(post, dark);
      }
    } else if (b.wing === "ducktail") {
      const wt = 0.02;
      const lip = MeshBuilder.CreateBox(`ducktail_${id}`, { width: f.edgeX(wt) * 2 * 0.98, height: 0.025, depth: 0.16 }, scene);
      lip.position.set(0, f.groundY + f.top(wt) + 0.02, f.zAt(wt) - 0.02);
      lip.rotation.x = -0.28;
      part(lip, this.paintMat);
    } else if (b.wing === "roof") {
      const c = b.cabin;
      const xr = f.edgeX(c.roofStart) * c.width * 0.74;
      const roofWing = MeshBuilder.CreateBox(`roofWing_${id}`, { width: xr * 2 + 0.08, height: 0.03, depth: 0.3 }, scene);
      roofWing.position.set(0, f.groundY + c.roofHeight + 0.01, f.zAt(c.roofStart) - 0.12);
      roofWing.rotation.x = -0.12;
      part(roofWing, accent);
    }

    if (special === "monster") this.monsterParts(part, { dark, chrome, accent, led });
    const ctx: WorkContext = {
      scene,
      def,
      f,
      id,
      root: this.root,
      part,
      add: (m, mat, p) => add(m, mat, p),
      mat: (name, color, metallic, roughness) => pbr(scene, name, color, metallic, roughness),
      skin: this.skinMat,
      dark,
      chrome,
      accent,
      led,
      grille,
      tail: tailSolid,
      animate: (fn) => this.animators.push(fn),
      own: (t) => this.ownTextures.push(t),
    };
    if (special === "shark") this.sharkParts(part, { dark }, ctx);
    if (special === "bat") this.batParts(part, { dark, chrome });
    if (special === "sport") this.muzzlePos = cannon(ctx, 0.76, "SPORT");
    if (this.openGlass) buildCockpit(ctx, this.openGlass);
    if (b.wing === "tower" || b.wing === "double") buildBigWing(ctx, b.wing);
    if (def.blade) this.flameMounts.push(...buildBladeParts(ctx, carbon));
    if (def.nexus) {
      this.nexus = buildNexusParts(ctx, carbon);
      this.flameMounts.push(...this.nexus.flames);
    }
    if (def.tiger) this.tiger = buildTigerParts(ctx);
    if (kit.bed) buildBed(ctx, kit.bed);
    if (lights.head === "popup") buildPopups(ctx);
    if (def.kit) {
      const k = buildKitParts(ctx, kit);
      this.flameMounts.push(...k.flames);
      this.muzzlePos = k.muzzle;
    }
    if (work || special === "party" || def.turbo) {
      if (def.turbo) this.flameMounts.push(...buildTurboParts(ctx));
      else if (special === "party") buildPartyParts(ctx);
      else if (special === "tank") {
        const t = buildTankParts(ctx);
        this.tank = { belt: t.belt, link: t.linkLength, rollers: t.rollers, dist: 0, lastSpin: 0 };
        this.muzzlePos = t.muzzle;
        this.flameMounts.push(...t.flames);
      } else this.drum = buildWorkParts(special as WorkKind, ctx).drum ?? null;
    }

    const detailLevel = new Map<PBRMaterial, 1 | 2>([
      [plate, 1],
      [vent, 1],
      [grille, 2],
      [chrome, 2],
      [led, 2],
    ]);
    for (const [mat, list] of groups) {
      const merged = list.length === 1 ? list[0] : Mesh.MergeMeshes(list, true, true)!;
      merged.name = `${mat.name}_parts`;
      add(merged, mat);
      const level = detailLevel.get(mat);
      if (level) this.detailParts.push([merged, level]);
    }

    // ---- Wheels: large multi-spoke rims on low-profile tires. One set of
    // meshes (built for a right-hand wheel) and instances for the other
    // three: 5 draw calls for all four wheels.
    const r = def.wheelRadius;
    const rimR = r * (special === "monster" ? 0.52 : work ? 0.6 : ownAero ? 0.81 : 0.76);
    if (special === "tractor") this.wheelScale[2] = this.wheelScale[3] = TRACTOR_REAR;
    if (special === "roller") this.wheelScale[0] = this.wheelScale[1] = ROLLER_DRUM;
    const wheelW = def.wheelWidth;
    const tireMat = pbr(scene, `tire_${id}`, Color3.White(), 0, 0.93);
    tireMat.albedoTexture = tex.tire;
    const rimDef = rimFor(def, options.rim);
    const rimMat = (this.rimMat = pbr(scene, `rim_${id}`, rimDef.hex, rimDef.metallic, rimDef.roughness));
    const capMat = pbr(scene, `rimCap_${id}`, def.colors.accent, 0.6, 0.25, true);
    const discMat = pbr(scene, `disc_${id}`, Color3.White(), 0.9, 0.38);
    discMat.albedoTexture = tex.disc;
    const caliperMat = pbr(scene, `caliper_${id}`, def.colors.caliper, 0.2, 0.3, true);
    const tireProfile = [
      new Vector3(rimR, -wheelW / 2, 0),
      new Vector3(r - 0.03, -wheelW / 2, 0),
      new Vector3(r - 0.007, -wheelW / 2 + 0.018, 0),
      new Vector3(r, -wheelW / 2 + 0.045, 0),
      new Vector3(r, wheelW / 2 - 0.045, 0),
      new Vector3(r - 0.007, wheelW / 2 - 0.018, 0),
      new Vector3(r - 0.03, wheelW / 2, 0),
      new Vector3(rimR, wheelW / 2, 0),
    ];
    let tireSrc = MeshBuilder.CreateLathe(`tire_${id}`, { shape: tireProfile, tessellation: 36, sideOrientation: Mesh.DOUBLESIDE }, scene);
    tireSrc.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    if (special === "monster" || special === "tractor" || def.tires.lugs) {
      // Chunky off-road tread: two staggered rows of chevron lugs.
      const lugs: Mesh[] = [tireSrc];
      const n = 22;
      for (let k = 0; k < n; k++) {
        for (const row of [-1, 1]) {
          const a = ((k + (row > 0 ? 0.5 : 0)) / n) * Math.PI * 2;
          // (A built car's are in proportion to its wheel.)
          const lugSize = def.tires.lugs ? r / 0.75 : 1;
          const lug = MeshBuilder.CreateBox("lug", { width: wheelW * 0.44, height: 0.07 * lugSize, depth: 0.16 * lugSize }, scene);
          lug.bakeTransformIntoVertices(
            Matrix.RotationY(row * 0.35).multiply(Matrix.Translation(row * wheelW * 0.23, r + (def.tires.lugs ? -0.006 : 0.015), 0)).multiply(Matrix.RotationX(a)),
          );
          lugs.push(lug);
        }
      }
      tireSrc = Mesh.MergeMeshes(lugs, true, true)!;
      tireSrc.name = `tire_${id}`;
    }
    // Rim: barrel, a stepped lip, spokes of this car's design on a concave
    // face, the hub with five lug nuts and a centre cap.
    const rimParts: Mesh[] = [];
    const barrel = MeshBuilder.CreateCylinder("barrel", { diameter: rimR * 2, height: wheelW * 0.92, tessellation: 32, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE }, scene);
    barrel.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    rimParts.push(barrel);
    const faceX = wheelW * 0.42;
    const lipRing = MeshBuilder.CreateTorus("lip", { diameter: rimR * 2 - 0.01, thickness: 0.022, tessellation: 36 }, scene);
    lipRing.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX + 0.006, 0, 0)));
    rimParts.push(lipRing);
    const step = MeshBuilder.CreateTorus("lipStep", { diameter: rimR * 2 - 0.05, thickness: 0.012, tessellation: 36 }, scene);
    step.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX - 0.012, 0, 0)));
    rimParts.push(step);
    const style = rimStyleOf(def);
    const hubX = faceX - (HUB_DEPTH[style] ?? 0.06);
    rimParts.push(...wheelSpokes(scene, style, rimR, faceX, hubX));
    const hub = MeshBuilder.CreateCylinder("hub", { diameter: 0.17, height: 0.04, tessellation: 20 }, scene);
    hub.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(hubX, 0, 0)));
    rimParts.push(hub);
    const rimSrc = Mesh.MergeMeshes(rimParts, true, true)!;
    rimSrc.name = `rim_${id}`;
    // Centre cap and lug nuts (one small mesh, hidden at a distance).
    const capParts: Mesh[] = [];
    const cap = MeshBuilder.CreateCylinder("cap", { diameterTop: 0.05, diameterBottom: 0.066, height: 0.016, tessellation: 20 }, scene);
    cap.bakeTransformIntoVertices(Matrix.RotationZ(-Math.PI / 2).multiply(Matrix.Translation(hubX + 0.028, 0, 0)));
    capParts.push(cap);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      const nut = MeshBuilder.CreateCylinder("lugNut", { diameter: 0.019, height: 0.022, tessellation: 6 }, scene);
      nut.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(hubX + 0.026, Math.cos(a) * 0.052, Math.sin(a) * 0.052)));
      capParts.push(nut);
    }
    const capSrc = Mesh.MergeMeshes(capParts, true, true)!;
    capSrc.name = `rimCap_${id}`;
    const discSrc = MeshBuilder.CreateCylinder(`disc_${id}`, { diameter: rimR * 1.72, height: 0.028, tessellation: 24 }, scene);
    discSrc.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    // The caliper does not spin: it hangs on the steering knuckle.
    const caliperSrc = MeshBuilder.CreateBox(`caliper_${id}`, { width: 0.06, height: ownAero ? 0.21 : 0.16, depth: ownAero ? 0.12 : 0.1 }, scene);
    const sources: [Mesh, PBRMaterial][] = [
      [tireSrc, tireMat],
      [rimSrc, rimMat],
      [capSrc, capMat],
      [discSrc, discMat],
      [caliperSrc, caliperMat],
    ];
    for (const [m, mat] of sources) {
      m.material = mat;
      m.isPickable = false;
      this.meshes.push(m);
    }
    // NEXUS R-1: a ring of energy in each rim.
    const ringSrc = this.nexus ? nexusRing(ctx, rimR, faceX) : null;
    if (ringSrc) {
      ringSrc.material = this.nexus!.ringMat;
      ringSrc.isPickable = false;
      this.meshes.push(ringSrc);
    }
    // Hub caps, brake discs and calipers: the wheel instances follow their source's LOD.
    for (const m of [capSrc, discSrc, caliperSrc]) this.detailParts.push([m, 1]);
    // The roller's front wheels are hidden (the drum rolls there): the sources
    // must belong to a wheel that is drawn.
    const srcWheel = special === "roller" ? 3 : 1;
    for (let i = 0; i < 4; i++) {
      const out = i % 2 === 0 ? -1 : 1;
      const steerNode = new TransformNode(`wheelSteer_${id}_${i}`, scene);
      steerNode.parent = this.root;
      const spin = new TransformNode(`wheelSpin_${id}_${i}`, scene);
      spin.parent = steerNode;
      const inst = (src: Mesh) => {
        const m = i === srcWheel ? src : src.createInstance(`${src.name}_${i}`);
        m.isPickable = false;
        return m;
      };
      const tire = inst(tireSrc);
      tire.parent = spin;
      // Left wheels: the same rim turned around, face outwards.
      for (const src of ringSrc ? [rimSrc, capSrc, ringSrc] : [rimSrc, capSrc]) {
        const m = inst(src);
        m.parent = spin;
        if (out < 0) m.rotation.y = Math.PI;
      }
      const disc = inst(discSrc);
      disc.parent = spin;
      disc.position.x = out * wheelW * 0.04;
      const caliper = inst(caliperSrc);
      caliper.parent = steerNode;
      caliper.position.set(out * wheelW * 0.04, rimR * 0.6, i < 2 ? -rimR * 0.3 : rimR * 0.3);
      caliper.rotation.x = i < 2 ? -0.5 : 0.5;
      const ws = this.wheelScale[i];
      spin.scaling.setAll(ws);
      spin.position.y = (ws - 1) * r;
      this.wheels.push(steerNode);
      this.wheelSpin.push(spin);
    }
    if (this.drum) for (const k of [0, 1]) this.wheels[k].setEnabled(false);
    // The tank runs on its treads: no wheels to be seen.
    if (this.tank) for (const w of this.wheels) w.setEnabled(false);
    // Extra truck axles: the same wheel, copying the rear wheel on its side.
    for (const z of b.extraAxles ?? []) {
      for (const out of [-1, 1]) {
        const node = new TransformNode(`wheelExtra_${id}`, scene);
        node.parent = this.root;
        node.position.set((out * def.track) / 2, -def.cogHeight + r, z);
        const spin = new TransformNode(`wheelExtraSpin_${id}`, scene);
        spin.parent = node;
        for (const src of [tireSrc, rimSrc, capSrc, discSrc]) {
          const m = src.createInstance(`${src.name}_x`);
          m.isPickable = false;
          m.parent = spin;
          if (out < 0 && (src === rimSrc || src === capSrc)) m.rotation.y = Math.PI;
        }
        this.extraWheels.push({ node, spin, src: out < 0 ? 2 : 3 });
      }
    }
    if (this.animators.length) {
      const obs = scene.onBeforeRenderObservable.add(() => {
        const t = performance.now() / 1000;
        for (const a of this.animators) a(t);
      });
      this.stopAnimation = () => scene.onBeforeRenderObservable.remove(obs);
    }
    // (Some materials end up with no part on this car: they go with it too.)
    this.materials = scene.materials.slice(firstMaterial).filter((m) => m.name.endsWith(`_${id}`));
    if (options.glow) this.setUnderglow(options.glow);
  }

  /** Monster truck: ladder frame, axles, long-travel shocks, bumpers, roof lights, stacks. */
  private monsterParts(part: (m: Mesh, mat: PBRMaterial) => Mesh, m: { dark: PBRMaterial; chrome: PBRMaterial; accent: PBRMaterial; led: PBRMaterial }): void {
    const { def, scene, id } = this;
    const f = this.frame;
    const g = f.groundY;
    const r = def.wheelRadius;
    const zF = def.wheelbase * (1 - def.frontWeight);
    const zR = -def.wheelbase * def.frontWeight;
    const tube = (name: string, a: Vector3, b: Vector3, d: number, mat: PBRMaterial) => {
      const len = Vector3.Distance(a, b);
      const c = MeshBuilder.CreateCylinder(name, { diameter: d, height: len, tessellation: 10 }, scene);
      c.position = a.add(b).scale(0.5);
      const dir = b.subtract(a).normalize();
      const axis = Vector3.Cross(Vector3.Up(), dir);
      const ang = Math.acos(Math.max(-1, Math.min(1, dir.y)));
      if (axis.lengthSquared() > 1e-8) c.rotationQuaternion = Quaternion.RotationAxis(axis.normalize(), ang);
      return part(c, mat);
    };
    // Ladder frame under the body.
    for (const x of [-0.55, 0.55]) {
      const rail = MeshBuilder.CreateBox(`rail_${id}`, { width: 0.14, height: 0.22, depth: def.wheelbase + 1.5 }, scene);
      rail.position.set(x, g + 1.0, (zF + zR) / 2);
      part(rail, m.dark);
    }
    for (const z of [zF, zR]) {
      // Solid axle with a differential, and four shocks per axle.
      tube(`axle_${id}`, new Vector3(-def.track / 2 + def.wheelWidth / 2, g + r, z), new Vector3(def.track / 2 - def.wheelWidth / 2, g + r, z), 0.2, m.dark);
      const diffBall = MeshBuilder.CreateSphere(`diff_${id}`, { diameter: 0.46, segments: 10 }, scene);
      diffBall.position.set(0.2, g + r, z);
      part(diffBall, m.dark);
      for (const side of [-1, 1]) {
        for (const dz of [-0.22, 0.22]) {
          tube(`shock_${id}`, new Vector3(side * 0.62, g + 1.55, z + dz * 1.4), new Vector3(side * 0.8, g + r + 0.05, z + dz), 0.13, m.chrome);
          tube(`spring_${id}`, new Vector3(side * 0.64, g + 1.45, z + dz * 1.35), new Vector3(side * 0.74, g + 1.05, z + dz * 1.15), 0.2, m.accent);
        }
        // Trailing links from the frame to the axle.
        tube(`link_${id}`, new Vector3(side * 0.55, g + 0.95, z * 0.45), new Vector3(side * 0.6, g + r, z), 0.1, m.dark);
      }
    }
    // Tube bumpers front and back.
    for (const end of [1, -1] as const) {
      const z = f.zAt(end > 0 ? 1 : 0) + end * 0.12;
      tube(`bumper_${id}`, new Vector3(-1.0, g + 1.05, z), new Vector3(1.0, g + 1.05, z), 0.14, m.chrome);
      for (const x of [-0.55, 0.55]) tube(`bumperPost_${id}`, new Vector3(x, g + 1.0, z - end * 0.45), new Vector3(x, g + 1.05, z), 0.1, m.chrome);
    }
    // Roof light bar.
    const c = def.body.cabin;
    const roofZ = f.zAt((c.roofStart + c.roofEnd) / 2 + 0.04);
    const barW = f.edgeX(c.roofEnd) * c.width * 1.7;
    const bar = MeshBuilder.CreateBox(`lightBar_${id}`, { width: barW, height: 0.1, depth: 0.14 }, scene);
    bar.position.set(0, g + c.roofHeight + 0.09, roofZ);
    part(bar, m.dark);
    for (let k = 0; k < 4; k++) {
      const lamp = MeshBuilder.CreateCylinder(`lamp_${id}`, { diameter: 0.13, height: 0.05, tessellation: 14 }, scene);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set((k - 1.5) * barW * 0.24, g + c.roofHeight + 0.09, roofZ + 0.08);
      part(lamp, m.led);
    }
    // Exhaust stacks behind the cab and a roll hoop over the bed.
    const zBack = f.zAt(c.start) - 0.15;
    for (const x of [-0.85, 0.85]) {
      tube(`stack_${id}`, new Vector3(x, g + 1.9, zBack), new Vector3(x, g + 3.0, zBack), 0.14, m.chrome);
      // The booster blows flames straight up out of the stacks.
      this.flameMounts.push({ pos: new Vector3(x, g + 3.0, zBack), dir: new Vector3(0, 1, 0), size: 0.2, len: 2.2 });
      tube(`hoopPost_${id}`, new Vector3(x * 1.2, g + 2.0, f.zAt(0.12)), new Vector3(x * 1.05, g + 2.55, f.zAt(0.18)), 0.09, m.accent);
    }
    tube(`hoop_${id}`, new Vector3(-0.9, g + 2.55, f.zAt(0.18)), new Vector3(0.9, g + 2.55, f.zAt(0.18)), 0.09, m.accent);
  }

  /** Shark: dorsal and tail fins, pectoral fins, cartoon eyes, a toothy grin and gills. */
  private sharkParts(part: (m: Mesh, mat: PBRMaterial) => Mesh, m: { dark: PBRMaterial }, c: WorkContext): void {
    const { scene, id } = this;
    const f = this.frame;
    const g = f.groundY;
    const skin = this.skinMat;
    // Dorsal fin behind the canopy.
    const td = 0.36;
    const dorsal = finMesh(scene, `dorsal_${id}`, [[0.5, -0.05], [0.42, 0.12], [0.05, 0.55], [-0.38, 0.78], [-0.3, 0.5], [-0.32, 0.2], [-0.4, -0.05]], 0.09);
    dorsal.position.set(0, g + f.top(td) - 0.03, f.zAt(td));
    part(dorsal, skin);
    // Tail: a crescent, bigger upper lobe.
    const rearH = (f.bottom(0) + f.top(0)) / 2;
    const tz = f.zAt(0) + 0.18;
    const upper = finMesh(scene, `tailUp_${id}`, [[0.25, -0.02], [0.1, 0.2], [-0.25, 0.55], [-0.58, 0.9], [-0.42, 0.5], [-0.3, 0.18], [-0.15, 0.0]], 0.08);
    upper.position.set(0, g + rearH, tz);
    part(upper, skin);
    const lower = finMesh(scene, `tailLow_${id}`, [[0.2, 0.02], [-0.12, 0.0], [-0.36, -0.2], [-0.2, -0.1], [0.05, -0.08]], 0.07);
    lower.position.set(0, g + rearH, tz);
    part(lower, skin);
    for (const side of [1, -1] as const) {
      // Pectoral fin behind the front wheel, swept back and tilted down.
      const tp = 0.6;
      const sp = f.surface(tp, 5.6);
      const pec = finMesh(scene, `pectoral_${id}`, [[0.25, 0], [0.12, -0.05], [-0.3, -0.42], [-0.18, -0.18], [-0.12, 0]], 0.06);
      pec.position.set(side * (Math.abs(sp.x) - 0.02), sp.y, sp.z);
      pec.rotation.z = side * 1.3;
      part(pec, skin);
      // Gill slits.
      for (let k = 0; k < 4; k++) {
        const tg = 0.665 + k * 0.022;
        const gp = f.surface(tg, 7.2);
        const gill = MeshBuilder.CreateBox(`gill_${id}`, { width: 0.012, height: 0.2 - k * 0.015, depth: 0.025 }, scene);
        gill.position.set(side * (Math.abs(gp.x) + 0.004), gp.y, gp.z);
        gill.rotation.x = -0.25;
        part(gill, m.dark);
      }
    }
    sharkFace(c);
  }

  /**
   * Bat parts: scalloped wing fins rising from the rear fenders, a turbine with
   * an afterburner glow in the tail, a blade under the nose with slanted amber
   * eyes, a spine along the rear deck and armour blades on the doors.
   */
  private batParts(part: (m: Mesh, mat: PBRMaterial) => Mesh, m: { dark: PBRMaterial; chrome: PBRMaterial }): void {
    const { scene, id } = this;
    const f = this.frame;
    const b = this.def.body;
    const g = f.groundY;
    const glow = pbr(scene, `afterburner_${id}`, new Color3(1, 0.42, 0.06), 0, 0.5);
    glow.emissiveColor = new Color3(1, 0.45, 0.08);
    glow.emissiveIntensity = 2.6;
    const amber = pbr(scene, `batEyes_${id}`, new Color3(1, 0.6, 0.1), 0, 0.3);
    amber.emissiveColor = new Color3(1, 0.55, 0.08);
    amber.emissiveIntensity = 2.2;

    // Wing fins: from the rear fenders, swept up and back past the tail.
    const tw = 0.24;
    for (const side of [1, -1] as const) {
      const wing = batWingMesh(scene, `batWing_${id}`, [0.55, 0], [-0.75, 0], [-1.05, 0.62], 3, 0.32);
      wing.position.set(side * f.edgeX(tw) * 0.9, g + f.topAt(tw, 0.9) - 0.03, f.zAt(tw));
      wing.rotation.z = -side * 0.28; // leaning outwards
      part(wing, this.skinMat);
    }

    // Spine along the rear deck, from the canopy to the tail.
    const s0 = 0.03;
    const s1 = b.cabin.start;
    const spine = MeshBuilder.CreateBox(`batSpine_${id}`, { width: 0.05, height: 0.07, depth: f.zAt(s1) - f.zAt(s0) }, scene);
    spine.position.set(0, g + f.top((s0 + s1) / 2) + 0.03, (f.zAt(s0) + f.zAt(s1)) / 2);
    part(spine, m.dark);

    // Turbine in the tail: chrome ring, dark duct, glowing core, centre cone.
    const th = (f.bottom(0) + f.top(0)) / 2;
    const tz = endFaceZ(f, th, -1);
    const ring = MeshBuilder.CreateTorus(`turbine_${id}`, { diameter: 0.42, thickness: 0.08, tessellation: 28 }, scene);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, g + th, tz - 0.02);
    part(ring, m.chrome);
    // The glowing core sits just outside the rear face, inside the ring.
    // The booster lights the turbine: a long jet of flame out of the tail.
    this.flameMounts.push({ pos: new Vector3(0, g + th, tz - 0.03), dir: new Vector3(0, 0, -1), size: 0.36, len: 2.6 });
    const fire = MeshBuilder.CreateDisc(`turbineFire_${id}`, { radius: 0.175, tessellation: 24 }, scene);
    fire.position.set(0, g + th, tz - 0.012);
    part(fire, glow);
    const cone = MeshBuilder.CreateCylinder(`turbineCone_${id}`, { diameterTop: 0, diameterBottom: 0.12, height: 0.12, tessellation: 16 }, scene);
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(0, g + th, tz - 0.07);
    part(cone, m.dark);

    // Blade under the nose, wider than the body.
    const fb = f.bottom(1);
    const blade = MeshBuilder.CreateBox(`batBlade_${id}`, { width: f.halfWidth(0.97) * 2.15, height: 0.03, depth: 0.45 }, scene);
    blade.position.set(0, g + fb + 0.015, endFaceZ(f, fb + 0.03, 1) - 0.12);
    part(blade, m.dark);

    for (const side of [1, -1] as const) {
      // Slanted amber eyes on the nose, angled down towards the centre.
      const te = 0.93;
      const ep = f.surface(te, 12.6);
      const eye = MeshBuilder.CreateBox(`batEye_${id}`, { width: 0.34, height: 0.022, depth: 0.05 }, scene);
      eye.position.set(side * Math.abs(ep.x) * 0.85, ep.y + 0.012, ep.z);
      eye.rotation.y = side * 0.38;
      eye.rotation.z = -side * 0.12;
      part(eye, amber);
      // Two armour blades on each door, raked back.
      for (const ta of [0.47, 0.58]) {
        const ap = f.surface(ta, 6);
        const armour = MeshBuilder.CreateBox(`batArmour_${id}`, { width: 0.025, height: 0.16, depth: 0.42 }, scene);
        armour.position.set(side * (Math.abs(ap.x) + 0.012), ap.y, ap.z);
        armour.rotation.x = 0.4;
        part(armour, m.dark);
      }
    }
  }

  /** The car's paint colour (#rrggbb). */
  get paint(): string {
    return this.paintHex;
  }

  private paintSkin(): void {
    this.skinMat.albedoColor = Color3.FromHexString(this.paintHex).toLinearSpace();
  }

  /** Replay: wheels and lights from recorded values instead of a live vehicle. */
  applyPose(steer: number, wheelHeights: number[], spins: number[], braking: boolean): void {
    for (let i = 0; i < 4; i++) {
      const node = this.wheels[i];
      node.position.y = wheelHeights[i];
      node.rotation.y = i < 2 ? steer : 0;
      const s = this.wheelScale[i];
      if (s === 1) {
        this.wheelSpin[i].rotation.x = spins[i];
      } else {
        // Recorded angles are for the physical wheel: turn a bigger one slower.
        const last = this.poseSpin[i] ?? spins[i];
        let d = spins[i] - last;
        if (d > Math.PI) d -= Math.PI * 2;
        if (d < -Math.PI) d += Math.PI * 2;
        this.spinAngle[i] = (this.spinAngle[i] + d / s) % (Math.PI * 2);
        this.poseSpin[i] = spins[i];
        this.wheelSpin[i].rotation.x = this.spinAngle[i];
      }
    }
    this.syncExtras();
    if (braking !== this.braking) {
      this.braking = braking;
      this.updateLamps();
    }
  }

  private originalBody: Float32Array | null = null;

  /**
   * Dents the body around a point (car-local coordinates). strength 0..1.
   * Each vertex can be pushed in by at most 12 cm in total.
   */
  damage(localPoint: Vector3, strength: number): void {
    const body = this.body;
    const pos = body.getVerticesData(VertexBuffer.PositionKind);
    const nrm = body.getVerticesData(VertexBuffer.NormalKind);
    const idx = body.getIndices();
    if (!pos || !nrm || !idx) return;
    if (!this.originalBody) this.originalBody = new Float32Array(pos);
    const orig = this.originalBody;
    const r = 0.45 + 0.35 * strength;
    const depth = 0.05 * strength;
    let changed = false;
    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - localPoint.x;
      const dy = pos[i + 1] - localPoint.y;
      const dz = pos[i + 2] - localPoint.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d >= r) continue;
      const k = (1 - d / r) ** 2 * depth * (0.7 + 0.6 * Math.abs(Math.sin(i * 12.9898)));
      let x = pos[i] - nrm[i] * k;
      let y = pos[i + 1] - nrm[i + 1] * k * 0.6;
      let z = pos[i + 2] - nrm[i + 2] * k;
      const ox = x - orig[i];
      const oy = y - orig[i + 1];
      const oz = z - orig[i + 2];
      const off = Math.sqrt(ox * ox + oy * oy + oz * oz);
      if (off > 0.12) {
        x = orig[i] + (ox / off) * 0.12;
        y = orig[i + 1] + (oy / off) * 0.12;
        z = orig[i + 2] + (oz / off) * 0.12;
      }
      pos[i] = x;
      pos[i + 1] = y;
      pos[i + 2] = z;
      changed = true;
    }
    if (!changed) return;
    body.setVerticesData(VertexBuffer.PositionKind, pos, true);
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    body.setVerticesData(VertexBuffer.NormalKind, normals, true);
  }

  /** Restores the undamaged body. */
  repair(): void {
    if (!this.originalBody) return;
    this.body.setVerticesData(VertexBuffer.PositionKind, this.originalBody, true);
    const normals: number[] = [];
    VertexData.ComputeNormals(this.originalBody, this.body.getIndices()!, normals);
    this.body.setVerticesData(VertexBuffer.NormalKind, normals, true);
    this.originalBody = null;
  }

  /** (Re)paints the body and cabin textures. */
  private applyLivery(): void {
    const old = this.paintMat.albedoTexture;
    this.paintMat.albedoTexture = liveryTexture(this.scene, this.frame, this.def, {
      paint: this.paintHex,
      accent: this.def.colors.accent,
      number: this.number,
      seed: this.number,
    });
    old?.dispose();
  }

  /**
   * Level of detail: beyond `near` metres from the camera the tiny parts (plate,
   * vents, hub caps, brake discs, calipers) are not drawn, beyond twice that
   * the grille, chrome and LED strips too. A far car is a few dozen pixels
   * wide, and every part is one draw call: 8 fewer per distant car.
   */
  setDetailDistance(near: number): void {
    for (const [m, level] of this.detailParts) {
      for (const l of [...m.getLODLevels()]) m.removeLODLevel(l.mesh);
      m.addLODLevel(near * level, null);
    }
  }

  /** Moves wheels with the suspension and updates lights. Call every frame. */
  sync(vehicle: Vehicle, dt: number): void {
    for (let i = 0; i < 4; i++) {
      const w = vehicle.wheels[i];
      const node = this.wheels[i];
      node.position.set(w.mountLocal.x, w.mountLocal.y - w.hubOffset, w.mountLocal.z);
      node.rotation.y = w.steerAngle;
      this.spinAngle[i] = (this.spinAngle[i] + (w.rollSpeed / (this.def.wheelRadius * this.wheelScale[i])) * dt) % (Math.PI * 2);
      this.wheelSpin[i].rotation.x = this.spinAngle[i];
    }
    this.syncExtras();
    this.nexus?.update(vehicle, dt, this.wheels, this.def.track);
    if (this.tiger) this.tiger.driven = true;
    this.setFlames(vehicle.boostTime > 0);
    const braking = vehicle.appliedBrake > 0.05 && vehicle.gear > 0;
    if (braking !== this.braking) {
      this.braking = braking;
      this.updateLamps();
    }
  }

  /** Booster (or boost pad) flames out of the exhausts, stacks or turbine; cars without a mount have none. */
  setFlames(on: boolean): void {
    if (on === this.flamesOn || !this.flameMounts.length) return;
    this.flamesOn = on;
    if (!this.flames) this.flames = this.buildFlames();
    for (const n of this.flames.nodes) n.setEnabled(on);
  }

  private buildFlames(): { nodes: TransformNode[]; mats: StandardMaterial[]; stop: () => void } {
    const { scene, id } = this;
    const mat = (name: string, c: Color3, alpha: number) => {
      const m = new StandardMaterial(`${name}_${id}`, scene);
      m.disableLighting = true;
      m.diffuseColor = Color3.Black();
      m.specularColor = Color3.Black();
      m.emissiveColor = c;
      m.alpha = alpha;
      m.alphaMode = Constants.ALPHA_ADD;
      m.disableDepthWrite = true;
      m.backFaceCulling = false;
      m.fogEnabled = false;
      return m;
    };
    // Three nested cones: a long orange flame, a yellow one inside, a white-blue
    // core (NEXUS R-1: purple and blue plasma).
    const layers: [StandardMaterial, number, number][] = [
      [mat("flameOuter", this.nexus ? NEXUS_FLAME.outer : new Color3(1, 0.32, 0.04), 0.85), 1.6, 1],
      [mat("flameInner", this.nexus ? NEXUS_FLAME.inner : new Color3(1, 0.78, 0.3), 0.9), 1.05, 0.62],
      [mat("flameCore", new Color3(0.75, 0.85, 1), 0.95), 0.6, 0.28],
    ];
    const nodes: TransformNode[] = [];
    const flicks: { node: TransformNode; len: number }[] = [];
    for (const m of this.flameMounts) {
      const node = new TransformNode(`flame_${id}`, scene);
      node.parent = this.root;
      node.position.copyFrom(m.pos);
      const axis = Vector3.Cross(Vector3.Up(), m.dir);
      const ang = Math.acos(Math.max(-1, Math.min(1, m.dir.y)));
      node.rotationQuaternion = axis.lengthSquared() > 1e-8 ? Quaternion.RotationAxis(axis.normalize(), ang) : Quaternion.Identity();
      const flick = new TransformNode(`flameFlick_${id}`, scene);
      flick.parent = node;
      for (const [material, width, length] of layers) {
        const cone = MeshBuilder.CreateCylinder(`flameCone_${id}`, { diameterTop: 0, diameterBottom: m.size * width, height: m.len * length, tessellation: 14, cap: Mesh.NO_CAP }, scene);
        cone.bakeTransformIntoVertices(Matrix.Translation(0, (m.len * length) / 2, 0));
        cone.material = material;
        cone.parent = flick;
        cone.isPickable = false;
      }
      node.setEnabled(false);
      nodes.push(node);
      flicks.push({ node: flick, len: m.len });
    }
    // Flicker: every frame each flame jumps a little in length and width.
    const obs = scene.onBeforeRenderObservable.add(() => {
      if (!this.flamesOn) return;
      for (const f of flicks) {
        const w = 0.85 + Math.random() * 0.3;
        f.node.scaling.set(w, 0.7 + Math.random() * 0.55, w);
      }
    });
    return { nodes, mats: layers.map((l) => l[0]), stop: () => scene.onBeforeRenderObservable.remove(obs) };
  }

  /** Extra truck wheels and the roller drum follow the wheels they stand for. */
  private syncExtras(): void {
    for (const e of this.extraWheels) {
      e.node.position.y = this.wheels[e.src].position.y;
      e.spin.rotation.x = this.wheelSpin[e.src].rotation.x;
    }
    const d = this.drum;
    if (d) {
      const [a, b] = this.wheels;
      d.steer.position.set(0, (a.position.y + b.position.y) / 2, (a.position.z + b.position.z) / 2);
      d.steer.rotation.y = (a.rotation.y + b.rotation.y) / 2;
      d.spin.rotation.x = this.wheelSpin[0].rotation.x;
    }
    const tk = this.tank;
    if (tk) {
      // How far the rear wheels turned since last time (their angle wraps round).
      const a = this.spinAngle[2];
      let da = a - tk.lastSpin;
      if (da > Math.PI) da -= Math.PI * 2;
      else if (da < -Math.PI) da += Math.PI * 2;
      tk.lastSpin = a;
      tk.dist += da * this.def.wheelRadius;
      for (const r of tk.rollers) r.node.rotation.x = (tk.dist / r.radius) % (Math.PI * 2);
      tk.belt.uOffset = (tk.dist / tk.link) % 1;
    }
  }

  get headlightsOn(): boolean {
    return this.lightsOn;
  }

  /** Headlights and tail position lights on or off (brake lights work either way). */
  setHeadlights(on: boolean): void {
    if (on === this.lightsOn) return;
    this.lightsOn = on;
    this.updateLamps();
  }

  /**
   * Light pool on the road in front of the car (0 = none): used at night for
   * the cars that have no real light of their own.
   */
  setBeam(strength: number): void {
    if (strength <= 0) {
      this.beam?.setEnabled(false);
      return;
    }
    if (!this.beam) {
      const len = 42;
      const beam = MeshBuilder.CreateGround(`beam_${this.id}`, { width: 22, height: len }, this.scene);
      beam.material = beamMaterial(this.scene);
      beam.parent = this.root;
      beam.position.set(0, this.frame.groundY + 0.06, this.frame.zAt(1) + len / 2 - 0.3);
      beam.isPickable = false;
      beam.addLODLevel(140, null);
      this.beam = beam;
    }
    this.beam.setEnabled(this.lightsOn);
    this.beam.visibility = Math.min(1, strength);
  }

  private updateLamps(): void {
    this.tailMat.emissiveIntensity = this.braking ? TAIL_BRAKE : this.lightsOn ? TAIL_ON : 0.3;
    this.tailSolidMat.emissiveIntensity = this.tailMat.emissiveIntensity;
    this.headMat.emissiveIntensity = this.lightsOn ? 2.2 : 0.06;
    this.beam?.setEnabled(this.lightsOn && this.beam.visibility > 0);
  }

  setPaint(hex: string): void {
    if (hex === this.paintHex) return;
    this.paintHex = hex;
    this.applyLivery();
    this.paintSkin();
    this.applyFinish();
    this.paintCabin();
  }

  /** Rim colour (Rims.ts). */
  setRim(id: string): void {
    const r = rimFor(this.def, id);
    const m = this.rimMat;
    if (!m) return;
    m.albedoColor = Color3.FromHexString(r.hex).toLinearSpace();
    m.metallic = r.metallic;
    m.roughness = r.roughness;
  }

  /** Window tint (Glass.ts). */
  setGlass(id: string): void {
    if (id === this.glassId) return;
    this.glassId = id;
    this.paintCabin();
  }

  /** (Re)paints the roof, pillars and windows. */
  private paintCabin(): void {
    if (this.openGlass) {
      this.openGlass.albedoColor = Color3.FromHexString((findGlass(this.glassId) ?? GLASSES[0]).mid).toLinearSpace();
      return;
    }
    const old = this.cabinMat.albedoTexture;
    this.cabinMat.albedoTexture = cabinTexture(this.scene, this.def, this.cabinVRight, this.paintHex, this.def.colors.accent, this.glassId);
    old?.dispose();
    this.applyCabinFinish();
  }

  get glowId(): string | null {
    return this.underglow?.def.id ?? null;
  }

  /**
   * Underglow (Underglow.ts) on, or off with null: neon tubes under the sills
   * and bumpers and a pool of coloured light on the ground under the car.
   */
  setUnderglow(id: string | null): void {
    const def = findGlow(id);
    if (def?.id === this.underglow?.def.id) return;
    this.removeUnderglow();
    if (!def) return;
    const scene = this.scene;
    const f = this.frame;
    const d = this.def;
    // Pool on the ground: additive, unlit, no depth write (like the headlight beam).
    const poolMat = new StandardMaterial(`glowPool_${this.id}`, scene);
    const tex = glowPoolTexture(scene);
    poolMat.disableLighting = true;
    poolMat.emissiveTexture = tex;
    poolMat.opacityTexture = tex;
    poolMat.alphaMode = Constants.ALPHA_ADD;
    poolMat.disableDepthWrite = true;
    poolMat.zOffset = -2;
    poolMat.fogEnabled = false;
    const pool = MeshBuilder.CreateGround(`glowPool_${this.id}`, { width: d.body.width + 1.4, height: d.body.length + 1.4 }, scene);
    pool.material = poolMat;
    pool.parent = this.root;
    pool.position.set(0, f.groundY + 0.03, f.zMid);
    pool.isPickable = false;
    pool.addLODLevel(160, null);
    // Neon tubes: along both sills between the wheels, under both bumpers.
    const tubeMat = new StandardMaterial(`glowTube_${this.id}`, scene);
    tubeMat.disableLighting = true;
    tubeMat.diffuseColor = Color3.Black();
    const archHalf = f.archR / f.length + 0.02;
    const tubes: Mesh[] = [];
    const tm = (f.tRear + f.tFront) / 2;
    const zs = f.zAt(f.tRear + archHalf);
    const ze = f.zAt(f.tFront - archHalf);
    for (const side of [1, -1]) {
      const t = MeshBuilder.CreateBox("glowTube", { width: 0.03, height: 0.022, depth: Math.max(0.2, ze - zs) }, scene);
      t.position.set(side * f.halfWidth(tm) * 0.86, f.groundY + f.bottom(tm) - 0.014, (zs + ze) / 2);
      tubes.push(t);
    }
    for (const t of [0.06, 0.94]) {
      const b = MeshBuilder.CreateBox("glowTube", { width: f.halfWidth(t) * 1.3, height: 0.022, depth: 0.03 }, scene);
      b.position.set(0, f.groundY + f.bottom(t) - 0.014, f.zAt(t));
      tubes.push(b);
    }
    const tubeMesh = Mesh.MergeMeshes(tubes, true, true)!;
    tubeMesh.name = `glowTubes_${this.id}`;
    tubeMesh.material = tubeMat;
    tubeMesh.parent = this.root;
    tubeMesh.isPickable = false;
    const g: Underglow = { def, pool, tubes: tubeMesh, poolMat, tubeMat, stop: null };
    this.underglow = g;
    const apply = (time: number) => {
      const c = glowColorAt(def, time);
      poolMat.emissiveColor.set(c.r * 0.9 * c.k, c.g * 0.9 * c.k, c.b * 0.9 * c.k);
      tubeMat.emissiveColor.set(Math.min(1, c.r * 1.2 + 0.15) * c.k, Math.min(1, c.g * 1.2 + 0.15) * c.k, Math.min(1, c.b * 1.2 + 0.15) * c.k);
    };
    apply(0);
    if (def.colors.length > 1 || def.pulse) {
      const obs = scene.onBeforeRenderObservable.add(() => apply(performance.now() / 1000));
      g.stop = () => scene.onBeforeRenderObservable.remove(obs);
    }
    const shown = !this.silhouette;
    pool.setEnabled(shown);
    tubeMesh.setEnabled(shown);
  }

  private removeUnderglow(): void {
    const g = this.underglow;
    if (!g) return;
    g.stop?.();
    g.pool.dispose();
    g.tubes.dispose();
    g.poolMat.dispose(false, false);
    g.tubeMat.dispose();
    this.underglow = null;
  }

  /** Metal flake of special paints (gold, chrome, candy…); plain paint otherwise. */
  /** The paint's finish: a catalogue paint's, or the car's own for its factory paint (none: plain paint). */
  private finish(): { metallic?: number; roughness?: number } | undefined {
    const own = this.paintHex.toLowerCase() === this.def.colors.paint.toLowerCase() ? this.def.paintFinish : undefined;
    return findPaint(this.paintHex) ?? own;
  }

  /**
   * Gold Car: the painted roof and pillars of the cabin get the body's
   * metallic finish, through a metal/roughness map drawn from the cabin
   * texture (where it shows the paint), so the glass and the black trims
   * keep the cabin's glassy finish. Other cars: the plain cabin finish.
   */
  private applyCabinFinish(): void {
    const m = this.cabinMat;
    const old = m.metallicTexture;
    m.metallicTexture = null;
    m.metallic = 0.25;
    m.roughness = 0.12;
    old?.dispose();
    // (Vampa's engine cover is part of the cabin, so it needs the body's finish in every colour.)
    const fin = this.def.turbo ? this.finish() : this.def.blade ? { metallic: 0.45, roughness: 0.34, ...this.finish() } : undefined;
    const src = m.albedoTexture as DynamicTexture | null;
    if (!fin?.metallic || !src) return;
    const { width: w, height: h } = src.getSize();
    const img = (src.getContext() as unknown as CanvasRenderingContext2D).getImageData?.(0, 0, w, h);
    if (!img?.data) return;
    const p = Color3.FromHexString(this.paintHex);
    const [pr, pg, pb] = [p.r * 255, p.g * 255, p.b * 255];
    const mask = new DynamicTexture(`cabinMetal_${this.id}`, { width: w, height: h }, this.scene, true);
    const ctx = mask.getContext() as unknown as CanvasRenderingContext2D;
    const out = ctx.createImageData(w, h);
    const metal = [255, Math.round((fin.roughness ?? 0.34) * 255), Math.round(fin.metallic * 255)];
    const glassy = [255, Math.round(0.12 * 255), Math.round(0.25 * 255)];
    for (let i = 0; i < img.data.length; i += 4) {
      const d = img.data;
      const paint = Math.abs(d[i] - pr) + Math.abs(d[i + 1] - pg) + Math.abs(d[i + 2] - pb) < 24;
      const v = paint ? metal : glassy;
      out.data[i] = v[0];
      out.data[i + 1] = v[1];
      out.data[i + 2] = v[2];
      out.data[i + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    mask.update(true);
    mask.wrapU = mask.wrapV = Texture.CLAMP_ADDRESSMODE;
    // glTF layout: roughness in green, metalness in blue; the factors scale them.
    m.metallicTexture = mask;
    m.useRoughnessFromMetallicTextureGreen = true;
    m.useMetallnessFromMetallicTextureBlue = true;
    m.useRoughnessFromMetallicTextureAlpha = false;
    m.metallic = 1;
    m.roughness = 1;
  }

  private applyFinish(): void {
    const f = this.finish();
    for (const m of [this.paintMat, this.skinMat]) {
      m.metallic = f?.metallic ?? 0.45;
      m.roughness = f?.roughness ?? 0.34;
    }
  }

  /** Garage: a locked car is shown as a plain black shape, without any detail. */
  setSilhouette(on: boolean): void {
    if (on === (this.silhouette !== null)) return;
    if (on) {
      const black = silhouetteMaterial(this.scene);
      this.silhouette = new Map(this.meshes.map((m) => [m, m.material]));
      for (const m of this.meshes) m.material = black;
      this.beam?.setEnabled(false);
      this.underglow?.pool.setEnabled(false);
      this.underglow?.tubes.setEnabled(false);
    } else {
      for (const [m, mat] of this.silhouette!) m.material = mat;
      this.silhouette = null;
      this.updateLamps();
      this.underglow?.pool.setEnabled(true);
      this.underglow?.tubes.setEnabled(true);
    }
  }

  dispose(): void {
    this.stopAnimation?.();
    this.flames?.stop();
    for (const m of this.flames?.mats ?? []) m.dispose();
    this.setSilhouette(false);
    this.removeUnderglow();
    // Materials are this car's own, but some of their textures are shared by
    // every car in the scene: dispose materials without their textures, then
    // only the textures made for this car.
    const mats = new Set([...this.meshes.map((m) => m.material), ...this.materials].filter((m) => m));
    const textures = [this.paintMat.albedoTexture, this.cabinMat.albedoTexture, this.cabinMat.metallicTexture, ...this.ownTextures];
    this.root.dispose(false, false);
    for (const m of mats) m!.dispose(false, false);
    for (const t of textures) t?.dispose();
  }
}
