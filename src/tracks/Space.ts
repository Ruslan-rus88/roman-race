import {
  Color3,
  Color4,
  DynamicTexture,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  Quaternion,
  Scene,
  ShaderMaterial,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
  type InstancedMesh,
} from "@babylonjs/core";
import { mulberry32 } from "../core/Noise";
import { lookRotation } from "../core/MathUtil";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import type { BuiltTerrain } from "./Terrain";
import type { SpaceTrack } from "./SpaceTrack";
import { EARTH, MOON, PLANETS, SUN_DIR, moonSurfaceY, type Planet } from "./SpaceLayout";
import { createBubbleMaterial, createPlanetMaterial, createRingMaterial } from "../graphics/SpaceShaders";
import { PhysicsAggregate, PhysicsShapeType } from "@babylonjs/core";

/** Distance past the finish line (m) where the bubble on the Moon takes a car (its centre is a little further) */
export const BUBBLE_DIST = 14;
const BUBBLE_CENTRE = 17;
/** Distance past the start line (m) where a car comes out of the bubble on the Earth (its centre) */
export const ARRIVAL_DIST = 30;
/** How deep below the road the safety floor is (nothing should ever reach it) */
const FLOOR_Y = -3000;

const v3 = (s: { x: number; y: number; z: number }) => new Vector3(s.x, s.y, s.z);

/** Height of the Earth's surface at (x, z) (its top half), or -Infinity off it. */
export function earthSurfaceY(x: number, z: number): number {
  const d2 = (x - EARTH.x) ** 2 + (z - EARTH.z) ** 2;
  return d2 >= EARTH.r * EARTH.r ? -Infinity : EARTH.y + Math.sqrt(EARTH.r * EARTH.r - d2);
}

/**
 * Space has no ground: a flat floor far below stands in for the terrain (the
 * physics needs one body for it, the cameras a height). Cars never get near
 * it: a car that falls is put back on the road long before.
 */
export function spaceFloor(scene: Scene): BuiltTerrain {
  const mesh = MeshBuilder.CreateGround("spaceFloor", { width: 400, height: 400 }, scene);
  mesh.position.y = FLOOR_Y;
  mesh.isVisible = false;
  mesh.isPickable = false;
  const agg = new PhysicsAggregate(mesh, PhysicsShapeType.BOX, { mass: 0 }, scene);
  return { mesh, body: agg.body, heightAt: () => FLOOR_Y, slopeAt: () => 0, size: 400 };
}

/** Paints every vertex of a mesh one colour (for merging parts into one mesh). */
function tint(m: Mesh, c: Color3, a = 1): Mesh {
  const n = m.getTotalVertices();
  const cols = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b, a], i * 4);
  m.setVerticesData(VertexBuffer.ColorKind, cols);
  return m;
}

function merge(name: string, parts: Mesh[]): Mesh {
  const m = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  m.name = name;
  m.isPickable = false;
  return m;
}

const WHITE = new Color3(0.92, 0.93, 0.95);

interface Flyer {
  node: TransformNode;
  /** Orbit: centre, radius, height, speed (rad/s), phase, tilt */
  c: Vector3;
  r: number;
  w: number;
  phase: number;
  bank: number;
  bob: number;
}

interface Floater {
  node: TransformNode;
  base: Vector3;
  spin: Vector3;
  phase: number;
}

interface Rocket {
  node: TransformNode;
  flame: InstancedMesh | Mesh;
  smoke: ParticleSystem;
  smokePos: Vector3;
  start: Vector3;
  dir: Vector3;
  t: number;
  /** Seconds to wait before the next launch (looping rockets), < 0: flying */
  wait: number;
  loop: boolean;
  /** Pad rocket: not launched yet */
  idle: boolean;
}

interface Bubble {
  mesh: Mesh;
  mat: ShaderMaterial;
  flash: number;
  burst: ParticleSystem;
  burstPos: Vector3;
}

/**
 * Space scenery: the Earth under the launch pad, the Moon under the finish,
 * the planets, an asteroid belt, astronauts floating by the road, ships
 * flying round, rockets taking off from the Earth, and the two bubbles that
 * carry the cars from the Moon back to the Earth.
 */
export class Space {
  readonly animatedMaterials: Material[] = [];
  readonly casters: Mesh[] = [];
  private readonly planetMats: ShaderMaterial[] = [];
  private readonly flyers: Flyer[] = [];
  private readonly floaters: Floater[] = [];
  private readonly rockets: Rocket[] = [];
  private readonly belts: Mesh[] = [];
  private readonly bubbles: Bubble[] = [];
  private readonly rnd = mulberry32(4242);
  private readonly sunDir = v3(SUN_DIR).normalize();
  private time = 0;
  /** Where the bubbles stand: on the Moon (takes cars) and on the Earth (gives them back) */
  readonly moonBubble: Vector3;
  readonly earthBubble: Vector3;

  constructor(
    readonly scene: Scene,
    private readonly def: TrackDef,
    private readonly spline: TrackSpline,
    private readonly track: SpaceTrack,
    private readonly q: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    this.animatedMaterials.push(...track.animated);
    this.buildBodies();
    this.buildPad();
    this.buildSupports();
    this.buildMoonBase();
    this.buildBelt();
    this.buildAstronauts();
    this.buildShips();
    this.buildRockets();
    const sp = spline.spacing;
    this.moonBubble = this.bubbleAt(Math.round(BUBBLE_CENTRE / sp), "moonBubble");
    this.earthBubble = this.bubbleAt(Math.round((spline.startDist + ARRIVAL_DIST) / sp), "earthBubble");
  }

  // ------------------------------------------------------------------ bodies
  private sphere(name: string, b: { x: number; y: number; z: number; r: number }, segments: number, mat: Material): Mesh {
    const m = MeshBuilder.CreateSphere(name, { diameter: b.r * 2, segments }, this.scene);
    m.position.set(b.x, b.y, b.z);
    m.material = mat;
    m.isPickable = false;
    return m;
  }

  private buildBodies(): void {
    const tier = this.q.tier;
    const big = tier === "low" ? 72 : tier === "medium" ? 96 : 128;
    const earthMat = createPlanetMaterial(this.scene, "earthMat", tier, "earth", this.sunDir);
    this.sphere("earth", EARTH, big, earthMat);
    const moonMat = createPlanetMaterial(this.scene, "moonMat", tier, "moon", this.sunDir);
    this.sphere("moon", MOON, big, moonMat);
    this.planetMats.push(earthMat, moonMat);
    const colors: Record<Planet["kind"], [Color3, Color3]> = {
      mars: [new Color3(0.6, 0.27, 0.12), new Color3(0.8, 0.45, 0.25)],
      jupiter: [new Color3(0.78, 0.62, 0.45), new Color3(0.93, 0.88, 0.78)],
      saturn: [new Color3(0.86, 0.76, 0.52), new Color3(0.95, 0.9, 0.74)],
      neptune: [new Color3(0.12, 0.28, 0.75), new Color3(0.3, 0.55, 0.95)],
      venus: [new Color3(0.85, 0.72, 0.45), new Color3(0.98, 0.92, 0.7)],
    };
    for (const p of PLANETS) {
      const [base, accent] = colors[p.kind];
      const mat = createPlanetMaterial(this.scene, `${p.kind}Mat`, tier, p.kind, this.sunDir, base, accent);
      const m = this.sphere(p.kind, p, 48, mat);
      m.rotation.z = p.kind === "saturn" ? 0.42 : p.kind === "jupiter" ? 0.08 : 0.2;
      this.planetMats.push(mat);
      if (p.kind === "saturn") {
        const inner = p.r * 1.25;
        const outer = p.r * 2.3;
        const ring = MeshBuilder.CreateDisc("saturnRing", { radius: outer, tessellation: 96 }, this.scene);
        ring.rotation.x = Math.PI / 2;
        ring.bakeCurrentTransformIntoVertices();
        ring.position.copyFrom(m.position);
        ring.rotation.z = 0.42;
        ring.rotation.x = 0.18;
        ring.material = createRingMaterial(this.scene, inner, outer, this.sunDir, m.position.clone(), p.r);
        ring.isPickable = false;
      }
    }
    this.animatedMaterials.push(...this.planetMats);
  }

  // ------------------------------------------------------------------ launch pad
  private buildPad(): void {
    const scene = this.scene;
    const S = this.spline.samples;
    const start = S[this.spline.startIndex];
    // A round concrete pad sitting on the Earth, the road across it.
    const TW = 256;
    const TH = 1024;
    const padTex = new DynamicTexture("padTex", { width: TW, height: TH }, scene, true);
    const c = padTex.getContext() as unknown as CanvasRenderingContext2D;
    c.fillStyle = "#6d6f74";
    c.fillRect(0, 0, TW, TH);
    const rnd = this.rnd;
    for (let i = 0; i < 1600; i++) {
      const g = 95 + Math.round(rnd() * 30);
      c.fillStyle = `rgba(${g},${g},${g + 4},0.35)`;
      c.fillRect(rnd() * TW, rnd() * TH, 2 + rnd() * 10, 2 + rnd() * 10);
    }
    c.strokeStyle = "rgba(40,42,46,0.6)";
    c.lineWidth = 2;
    for (let y = 0; y <= TH; y += 48) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(TW, y);
      c.stroke();
    }
    // Hazard stripes along both edges.
    for (let y = 0; y < TH; y += 16) {
      c.fillStyle = (y / 16) % 2 ? "#151515" : "#f2c21b";
      c.fillRect(0, y, 12, 16);
      c.fillRect(TW - 12, y, 12, 16);
    }
    padTex.update(true);
    const padMat = new PBRMaterial("padMat", scene);
    padMat.albedoTexture = padTex;
    padMat.metallic = 0;
    padMat.roughness = 0.85;
    // A long deck under the grid and the start; the Earth's land all round it.
    const W = 44;
    const D = 210;
    const centre = new Vector3(start.pos.x, start.pos.y - 0.7, start.pos.z - 80);
    const depth = centre.y - earthSurfaceY(W / 2, centre.z - D / 2) + 3;
    const pad = MeshBuilder.CreateBox("launchPad", { width: W, height: depth, depth: D }, scene);
    pad.position.set(centre.x, centre.y - depth / 2, centre.z);
    pad.material = padMat;
    pad.isPickable = false;
    pad.receiveShadows = true;

    // Launch tower and the big rocket beside the grid: it lifts off at the start.
    const towerMat = new PBRMaterial("towerMat", scene);
    towerMat.albedoColor = new Color3(0.7, 0.22, 0.14);
    towerMat.metallic = 0.6;
    towerMat.roughness = 0.5;
    const base = new Vector3(start.pos.x + 34, earthSurfaceY(start.pos.x + 34, start.pos.z + 40), start.pos.z + 40);
    const tower = MeshBuilder.CreateBox("launchTower", { width: 6, height: 52, depth: 6 }, scene);
    tower.position = base.add(new Vector3(9, 26, 0));
    tower.material = towerMat;
    const arm = MeshBuilder.CreateBox("towerArm", { width: 7, height: 1.2, depth: 2 }, scene);
    arm.position = base.add(new Vector3(4.5, 34, 0));
    arm.material = towerMat;
    const lights = new StandardMaterial("towerLights", scene);
    lights.disableLighting = true;
    lights.emissiveColor = new Color3(1, 0.2, 0.15);
    for (let h = 6; h <= 52; h += 9.5) {
      const l = MeshBuilder.CreateSphere("towerLight", { diameter: 0.9, segments: 6 }, scene);
      l.position = base.add(new Vector3(12.2, h, 0));
      l.material = lights;
    }
    this.casters.push(tower, arm);
    const rocket = this.rocketMesh(1.5);
    rocket.node.position.copyFrom(base);
    this.rockets.push({ ...rocket, start: base.clone(), dir: new Vector3(0.05, 1, 0.12).normalize(), t: 0, wait: -1, loop: false, idle: true });
  }

  /** The rocket on the pad lifts off (at the start of the race). */
  launchPadRocket(): void {
    const r = this.rockets.find((x) => x.idle);
    if (!r) return;
    r.idle = false;
    r.t = 0;
    r.smoke.emitRate = 240 * this.q.particles + 30;
  }

  // ------------------------------------------------------------------ supports under the road
  private buildSupports(): void {
    const S = this.spline.samples;
    const n = S.length;
    const mat = new PBRMaterial("spacePillar", this.scene);
    mat.albedoColor = new Color3(0.32, 0.34, 0.42);
    mat.metallic = 0.85;
    mat.roughness = 0.4;
    const pillar = MeshBuilder.CreateCylinder("spacePillar", { diameter: 1.8, height: 1, tessellation: 12 }, this.scene);
    pillar.material = mat;
    pillar.isPickable = false;
    const mats: Matrix[] = [];
    const every = Math.round(36 / this.spline.spacing);
    for (let k = 0; k < n; k += every) {
      const s = S[k];
      if (s.gap) continue;
      const ground = Math.max(earthSurfaceY(s.pos.x, s.pos.z), moonSurfaceY(s.pos.x, s.pos.z));
      const top = s.pos.y - 1.5;
      const h = top - ground + 3;
      if (!isFinite(ground) || h < 3 || h > 140) continue;
      mats.push(Matrix.Compose(new Vector3(1, h, 1), Quaternion.Identity(), new Vector3(s.pos.x, top - h / 2, s.pos.z)));
    }
    if (mats.length) pillar.thinInstanceAdd(mats);
    else pillar.setEnabled(false);
    this.casters.push(pillar);
  }

  // ------------------------------------------------------------------ Moon base
  private buildMoonBase(): void {
    const scene = this.scene;
    const s = this.spline.samples[this.track.lastRoad];
    const fwd = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
    const right = new Vector3(s.right.x, 0, s.right.z).normalize();
    const at = (along: number, side: number) => {
      const p = v3(s.pos).add(fwd.scale(along)).add(right.scale(side));
      p.y = moonSurfaceY(p.x, p.z);
      return p;
    };
    const white = new PBRMaterial("baseWhite", scene);
    white.albedoColor = new Color3(0.85, 0.86, 0.88);
    white.metallic = 0.3;
    white.roughness = 0.45;
    const glass = new StandardMaterial("baseGlass", scene);
    glass.disableLighting = true;
    glass.emissiveColor = new Color3(0.35, 0.75, 1);
    const domes: [number, number, number][] = [
      [40, 0, 22],
      [70, -40, 14],
      [64, 42, 12],
      [24, -46, 9],
    ];
    for (const [a, sd, r] of domes) {
      const p = at(a, sd);
      const dome = MeshBuilder.CreateSphere("baseDome", { diameter: r * 2, segments: 20, slice: 0.5 }, scene);
      dome.position = p.add(new Vector3(0, -1, 0));
      dome.material = white;
      dome.isPickable = false;
      this.casters.push(dome);
      // A ring of windows.
      const band = MeshBuilder.CreateTorus("baseWindows", { diameter: r * 1.72, thickness: r * 0.08, tessellation: 40 }, scene);
      band.position = p.add(new Vector3(0, r * 0.5 - 1, 0));
      band.material = glass;
      band.isPickable = false;
    }
    // Tubes between the domes and a radio mast with a blinking light.
    const mast = MeshBuilder.CreateCylinder("baseMast", { diameterTop: 0.4, diameterBottom: 1.2, height: 34, tessellation: 8 }, scene);
    mast.position = at(48, 28).add(new Vector3(0, 16, 0));
    mast.material = white;
    const dish = MeshBuilder.CreateSphere("baseDish", { diameter: 10, segments: 16, slice: 0.4 }, scene);
    dish.position = mast.position.add(new Vector3(0, 10, 0));
    dish.rotation.x = Math.PI * 0.7;
    dish.material = white;
    // A flag.
    const flagTex = new DynamicTexture("moonFlag", { width: 256, height: 160 }, scene, true);
    const fc = flagTex.getContext() as unknown as CanvasRenderingContext2D;
    fc.fillStyle = "#7a1010";
    fc.fillRect(0, 0, 256, 160);
    fc.fillStyle = "#f2c94c";
    fc.font = "bold 44px Georgia, serif";
    fc.textAlign = "center";
    fc.textBaseline = "middle";
    fc.fillText("ROMAN", 128, 58);
    fc.fillText("RACE", 128, 108);
    flagTex.update(true);
    const flagMat = new StandardMaterial("moonFlagMat", scene);
    flagMat.diffuseTexture = flagTex;
    flagMat.emissiveTexture = flagTex;
    flagMat.emissiveColor = new Color3(0.4, 0.4, 0.4);
    flagMat.backFaceCulling = false;
    const pole = MeshBuilder.CreateCylinder("flagPole", { diameter: 0.2, height: 9, tessellation: 6 }, scene);
    const fp = at(-30, -22);
    pole.position = fp.add(new Vector3(0, 4.5, 0));
    pole.material = white;
    const flag = MeshBuilder.CreatePlane("flag", { width: 4.8, height: 3 }, scene);
    flag.position = fp.add(new Vector3(2.4, 7.4, 0));
    flag.rotationQuaternion = lookRotation(right);
    flag.material = flagMat;
    for (const m of [mast, dish, pole, flag]) m.isPickable = false;
  }

  // ------------------------------------------------------------------ asteroid belt
  /** Is a point at least `min` m from the road (any part of it)? */
  private clearOfRoad(p: Vector3, min: number): boolean {
    const S = this.spline.samples;
    for (let k = 0; k < S.length; k += 4) {
      const s = S[k];
      if (s.gap) continue;
      if ((s.pos.x - p.x) ** 2 + (s.pos.y - p.y) ** 2 + (s.pos.z - p.z) ** 2 < min * min) return false;
    }
    return true;
  }

  private buildBelt(): void {
    const scene = this.scene;
    const rnd = this.rnd;
    // One lumpy rock, used everywhere.
    const rock = MeshBuilder.CreateIcoSphere("beltRock", { radius: 1, subdivisions: 2, updatable: true }, scene);
    const pos = rock.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < pos.length; i += 3) {
      const k = 0.75 + 0.5 * Math.abs(Math.sin(pos[i] * 4.1 + pos[i + 1] * 2.7) * Math.cos(pos[i + 2] * 3.3 - pos[i] * 1.3));
      pos[i] *= k;
      pos[i + 1] *= k * 0.85;
      pos[i + 2] *= k;
    }
    rock.updateVerticesData(VertexBuffer.PositionKind, pos);
    rock.convertToFlatShadedMesh();
    const mat = new PBRMaterial("beltRockMat", scene);
    mat.albedoColor = new Color3(0.36, 0.32, 0.29);
    mat.metallic = 0;
    mat.roughness = 0.95;
    rock.material = mat;
    rock.isPickable = false;
    rock.setEnabled(false);
    const clusters = [
      new Vector3(-320, 150, 150),
      new Vector3(-700, 200, 900),
      new Vector3(-1350, 120, -250),
      new Vector3(-600, 120, -1000),
      new Vector3(-1150, 330, -900),
      new Vector3(250, 120, 300),
    ];
    const per = Math.round((this.q.tier === "low" ? 26 : 44) * (this.q.tier === "ultra" ? 1.3 : 1));
    clusters.forEach((c, ci) => {
      const m = rock.clone(`belt${ci}`);
      m.setEnabled(true);
      m.position.copyFrom(c);
      const mats: Matrix[] = [];
      for (let i = 0; i < per * 3 && mats.length < per; i++) {
        const a = rnd() * Math.PI * 2;
        const r = 30 + rnd() * 130;
        const local = new Vector3(Math.cos(a) * r, (rnd() - 0.5) * 30, Math.sin(a) * r);
        if (!this.clearOfRoad(c.add(local), 32)) continue;
        const size = 1.5 + Math.pow(rnd(), 3) * 16;
        const rot = Quaternion.RotationYawPitchRoll(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3);
        mats.push(Matrix.Compose(new Vector3(size, size * (0.7 + rnd() * 0.5), size), rot, local));
      }
      if (mats.length) m.thinInstanceAdd(mats);
      m.rotationQuaternion = null;
      this.belts.push(m);
    });
  }

  // ------------------------------------------------------------------ astronauts
  private astronautMesh(): { body: Mesh; glow: Mesh } {
    const scene = this.scene;
    const parts: Mesh[] = [];
    const add = (m: Mesh, c: Color3) => parts.push(tint(m, c));
    const torso = MeshBuilder.CreateBox("a", { width: 0.62, height: 0.78, depth: 0.44 }, scene);
    torso.position.y = 1.15;
    add(torso, WHITE);
    const helmet = MeshBuilder.CreateSphere("a", { diameter: 0.56, segments: 12 }, scene);
    helmet.position.y = 1.78;
    add(helmet, WHITE);
    const pack = MeshBuilder.CreateBox("a", { width: 0.58, height: 0.7, depth: 0.28 }, scene);
    pack.position.set(0, 1.18, -0.34);
    add(pack, new Color3(0.78, 0.78, 0.8));
    const panel = MeshBuilder.CreateBox("a", { width: 0.3, height: 0.18, depth: 0.06 }, scene);
    panel.position.set(0, 1.28, 0.23);
    add(panel, new Color3(0.2, 0.35, 0.8));
    for (const side of [-1, 1]) {
      const arm = MeshBuilder.CreateCylinder("a", { diameter: 0.18, height: 0.62, tessellation: 8 }, scene);
      arm.position.set(side * 0.44, 1.12, 0.05);
      arm.rotation.z = side * 0.55;
      arm.rotation.x = -0.3;
      add(arm, WHITE);
      const glove = MeshBuilder.CreateSphere("a", { diameter: 0.18, segments: 6 }, scene);
      glove.position.set(side * 0.6, 0.86, 0.14);
      add(glove, new Color3(0.85, 0.85, 0.85));
      const leg = MeshBuilder.CreateCylinder("a", { diameter: 0.24, height: 0.78, tessellation: 8 }, scene);
      leg.position.set(side * 0.17, 0.42, 0);
      leg.rotation.z = side * 0.12;
      add(leg, WHITE);
      const boot = MeshBuilder.CreateBox("a", { width: 0.24, height: 0.16, depth: 0.34 }, scene);
      boot.position.set(side * 0.21, 0.04, 0.04);
      add(boot, new Color3(0.45, 0.45, 0.48));
    }
    const body = merge("astronaut", parts);
    const visor = MeshBuilder.CreateSphere("a", { diameter: 0.44, segments: 12 }, scene);
    visor.scaling.set(1, 0.78, 0.7);
    visor.position.set(0, 1.79, 0.13);
    const lamp = MeshBuilder.CreateSphere("a", { diameter: 0.08, segments: 4 }, scene);
    lamp.position.set(0.16, 1.32, 0.27);
    const glow = merge("astronautGlow", [tint(visor, new Color3(1, 0.68, 0.22)), tint(lamp, new Color3(0.3, 1, 0.4))]);
    return { body, glow };
  }

  private buildAstronauts(): void {
    const { body, glow } = this.astronautMesh();
    const suit = new StandardMaterial("astronautSuit", this.scene);
    suit.diffuseColor = Color3.White();
    suit.specularColor = new Color3(0.3, 0.3, 0.3);
    body.material = suit;
    const glowMat = new StandardMaterial("astronautGlow", this.scene);
    glowMat.disableLighting = true;
    glowMat.emissiveColor = Color3.White();
    glow.material = glowMat;
    body.setEnabled(false);
    glow.setEnabled(false);
    const S = this.spline.samples;
    const sp = this.spline;
    const rnd = this.rnd;
    const count = this.q.tier === "low" ? 8 : 14;
    for (let i = 0; i < count; i++) {
      // Spread along the race route, beside the road (either side).
      const f = (i + 0.4 + rnd() * 0.3) / count;
      const k = sp.indexAt(sp.startDist + 120 + f * (sp.length - sp.startDist - 260));
      const s = S[k];
      const side = rnd() < 0.5 ? -1 : 1;
      const out = s.width / 2 + 9 + rnd() * 22;
      const up = 2 + rnd() * 16;
      const p = v3(s.pos).add(v3(s.right).scale(out * side)).add(new Vector3(0, up, 0));
      const node = new TransformNode(`astronaut${i}`, this.scene);
      node.position.copyFrom(p);
      node.rotationQuaternion = Quaternion.RotationYawPitchRoll(rnd() * 6.3, rnd() - 0.5, rnd() - 0.5);
      const scale = 1.5;
      node.scaling.setAll(scale);
      const b = body.createInstance(`astroBody${i}`);
      b.parent = node;
      const g = glow.createInstance(`astroGlow${i}`);
      g.parent = node;
      this.floaters.push({ node, base: p, spin: new Vector3((rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.4), phase: rnd() * 10 });
    }
  }

  // ------------------------------------------------------------------ ships
  private saucerMesh(): { body: Mesh; glow: Mesh } {
    const scene = this.scene;
    const hull = MeshBuilder.CreateSphere("s", { diameter: 16, segments: 20 }, scene);
    hull.scaling.y = 0.22;
    const skirt = MeshBuilder.CreateCylinder("s", { diameterTop: 9, diameterBottom: 4, height: 2.2, tessellation: 24 }, scene);
    skirt.position.y = -1.4;
    const body = merge("saucer", [tint(hull, new Color3(0.75, 0.78, 0.84)), tint(skirt, new Color3(0.4, 0.42, 0.5))]);
    const glowParts: Mesh[] = [];
    const dome = MeshBuilder.CreateSphere("s", { diameter: 6.4, segments: 14, slice: 0.5 }, scene);
    dome.position.y = 1.2;
    glowParts.push(tint(dome, new Color3(0.35, 0.8, 1)));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const l = MeshBuilder.CreateSphere("s", { diameter: 0.9, segments: 4 }, scene);
      l.position.set(Math.cos(a) * 7.4, 0, Math.sin(a) * 7.4);
      glowParts.push(tint(l, i % 3 === 0 ? new Color3(1, 0.3, 0.9) : i % 3 === 1 ? new Color3(0.3, 1, 0.6) : new Color3(1, 0.85, 0.3)));
    }
    const beam = MeshBuilder.CreateCylinder("s", { diameter: 3.4, height: 0.3, tessellation: 16 }, scene);
    beam.position.y = -2.55;
    glowParts.push(tint(beam, new Color3(0.4, 1, 0.9)));
    return { body, glow: merge("saucerGlow", glowParts) };
  }

  private shipMesh(): { body: Mesh; glow: Mesh } {
    const scene = this.scene;
    const parts: Mesh[] = [];
    const hull = new Color3(0.82, 0.84, 0.9);
    const dark = new Color3(0.2, 0.22, 0.3);
    const accent = new Color3(0.85, 0.2, 0.25);
    const fus = MeshBuilder.CreateCylinder("p", { diameterTop: 0.4, diameterBottom: 3, height: 16, tessellation: 12 }, scene);
    fus.rotation.x = Math.PI / 2;
    parts.push(tint(fus, hull));
    for (const side of [-1, 1]) {
      const wing = MeshBuilder.CreateBox("p", { width: 7, height: 0.3, depth: 4.5 }, scene);
      wing.position.set(side * 4.2, -0.2, -3.2);
      wing.rotation.y = side * 0.35;
      parts.push(tint(wing, hull));
      const tip = MeshBuilder.CreateBox("p", { width: 0.5, height: 2.2, depth: 2.4 }, scene);
      tip.position.set(side * 7.4, 0.7, -4.4);
      parts.push(tint(tip, accent));
      const pod = MeshBuilder.CreateCylinder("p", { diameter: 1.4, height: 5, tessellation: 10 }, scene);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(side * 2.2, -0.3, -5.5);
      parts.push(tint(pod, dark));
    }
    const fin = MeshBuilder.CreateBox("p", { width: 0.3, height: 3.2, depth: 3.2 }, scene);
    fin.position.set(0, 1.8, -6);
    parts.push(tint(fin, accent));
    const body = merge("ship", parts);
    const canopy = MeshBuilder.CreateSphere("p", { diameter: 2, segments: 10 }, scene);
    canopy.scaling.set(0.8, 0.6, 1.8);
    canopy.position.set(0, 0.9, 1.8);
    const glowParts = [tint(canopy, new Color3(0.4, 0.85, 1))];
    for (const side of [-1, 1]) {
      const flame = MeshBuilder.CreateCylinder("p", { diameterTop: 1.2, diameterBottom: 0, height: 6, tessellation: 10 }, scene);
      flame.rotation.x = Math.PI / 2;
      flame.position.set(side * 2.2, -0.3, -10.8);
      glowParts.push(tint(flame, new Color3(0.4, 0.75, 1)));
    }
    return { body, glow: merge("shipGlow", glowParts) };
  }

  private buildShips(): void {
    const scene = this.scene;
    const metal = new PBRMaterial("shipMetal", scene);
    metal.albedoColor = Color3.White();
    metal.metallic = 0.75;
    metal.roughness = 0.3;
    const glowMat = new StandardMaterial("shipGlow", scene);
    glowMat.disableLighting = true;
    glowMat.emissiveColor = Color3.White();
    const saucer = this.saucerMesh();
    const ship = this.shipMesh();
    for (const t of [saucer, ship]) {
      t.body.material = metal;
      t.glow.material = glowMat;
      t.body.setEnabled(false);
      t.glow.setEnabled(false);
    }
    const sp = this.spline;
    const rnd = this.rnd;
    const count = this.q.tier === "low" ? 5 : 8;
    for (let i = 0; i < count; i++) {
      const f = (i + 0.5) / count;
      const s = sp.samples[sp.indexAt(sp.startDist + f * (sp.length - sp.startDist))];
      const t = i % 2 === 0 ? saucer : ship;
      const node = new TransformNode(`ship${i}`, scene);
      node.rotationQuaternion = new Quaternion();
      t.body.createInstance(`shipBody${i}`).parent = node;
      t.glow.createInstance(`shipGlow${i}`).parent = node;
      const r = 120 + rnd() * 220;
      const speed = (32 + rnd() * 40) / r;
      this.flyers.push({
        node,
        c: new Vector3(s.pos.x + (rnd() - 0.5) * 120, s.pos.y + 35 + rnd() * 70, s.pos.z + (rnd() - 0.5) * 120),
        r,
        w: (rnd() < 0.5 ? -1 : 1) * speed,
        phase: rnd() * Math.PI * 2,
        bank: t === saucer ? 0.12 : 0.45,
        bob: 4 + rnd() * 10,
      });
    }
  }

  // ------------------------------------------------------------------ rockets
  private rocketTemplate: { body: Mesh; flame: Mesh } | null = null;

  private rocketMesh(scale: number): { node: TransformNode; flame: InstancedMesh | Mesh; smoke: ParticleSystem; smokePos: Vector3 } {
    const scene = this.scene;
    if (!this.rocketTemplate) {
      const parts: Mesh[] = [];
      const body = MeshBuilder.CreateCylinder("r", { diameter: 3.2, height: 22, tessellation: 20 }, scene);
      body.position.y = 13;
      parts.push(tint(body, WHITE));
      const nose = MeshBuilder.CreateCylinder("r", { diameterTop: 0, diameterBottom: 3.2, height: 6.5, tessellation: 20 }, scene);
      nose.position.y = 27.25;
      parts.push(tint(nose, new Color3(0.85, 0.15, 0.12)));
      for (const h of [5, 20]) {
        const band = MeshBuilder.CreateCylinder("r", { diameter: 3.28, height: 1.1, tessellation: 20 }, scene);
        band.position.y = h;
        parts.push(tint(band, new Color3(0.08, 0.08, 0.1)));
      }
      const win = MeshBuilder.CreateCylinder("r", { diameter: 1, height: 3.25, tessellation: 12 }, scene);
      win.rotation.x = Math.PI / 2;
      win.position.y = 17;
      parts.push(tint(win, new Color3(0.2, 0.45, 0.8)));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const fin = MeshBuilder.CreateBox("r", { width: 0.35, height: 6, depth: 3.2 }, scene);
        fin.position.set(Math.sin(a) * 2.6, 3.6, Math.cos(a) * 2.6);
        fin.rotation.y = a;
        parts.push(tint(fin, new Color3(0.85, 0.15, 0.12)));
      }
      const nozzle = MeshBuilder.CreateCylinder("r", { diameterTop: 1.8, diameterBottom: 2.8, height: 2, tessellation: 16 }, scene);
      nozzle.position.y = 1;
      parts.push(tint(nozzle, new Color3(0.25, 0.25, 0.28)));
      const merged = merge("rocket", parts);
      const mat = new PBRMaterial("rocketMat", scene);
      mat.albedoColor = Color3.White();
      mat.metallic = 0.2;
      mat.roughness = 0.4;
      merged.material = mat;
      merged.setEnabled(false);
      const flame = MeshBuilder.CreateCylinder("rocketFlame", { diameterTop: 2.4, diameterBottom: 0.2, height: 14, tessellation: 14 }, scene);
      flame.position.y = -7;
      flame.bakeCurrentTransformIntoVertices();
      const fm = new StandardMaterial("rocketFlame", scene);
      fm.disableLighting = true;
      fm.emissiveColor = new Color3(1, 0.62, 0.2);
      fm.alpha = 0.85;
      flame.material = fm;
      flame.setEnabled(false);
      this.rocketTemplate = { body: merged, flame };
    }
    const t = this.rocketTemplate;
    const node = new TransformNode("rocket", scene);
    node.rotationQuaternion = new Quaternion();
    node.scaling.setAll(scale);
    t.body.createInstance("rocketBody").parent = node;
    const flame = t.flame.createInstance("rocketFlameI");
    flame.parent = node;
    flame.setEnabled(false);
    const smokePos = new Vector3();
    const smoke = new ParticleSystem("rocketSmoke", Math.round(700 * this.q.particles) + 80, scene);
    smoke.particleTexture = this.particleTexture;
    smoke.emitter = smokePos;
    smoke.minEmitBox = new Vector3(-1.5, -1.5, -1.5);
    smoke.maxEmitBox = new Vector3(1.5, 1.5, 1.5);
    smoke.minSize = 4 * scale;
    smoke.maxSize = 10 * scale;
    smoke.minLifeTime = 3;
    smoke.maxLifeTime = 6;
    smoke.minEmitPower = 1;
    smoke.maxEmitPower = 4;
    smoke.direction1 = new Vector3(-1, -1, -1);
    smoke.direction2 = new Vector3(1, 1, 1);
    smoke.gravity = Vector3.Zero();
    smoke.color1 = new Color4(0.95, 0.92, 0.9, 0.5);
    smoke.color2 = new Color4(0.8, 0.78, 0.78, 0.4);
    smoke.colorDead = new Color4(0.6, 0.6, 0.62, 0);
    smoke.addSizeGradient(0, 0.4);
    smoke.addSizeGradient(1, 2.2);
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.emitRate = 0;
    smoke.start();
    return { node, flame, smoke, smokePos };
  }

  private buildRockets(): void {
    const rnd = this.rnd;
    const count = this.q.tier === "low" ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const r = this.rocketMesh(1);
      this.rockets.push({ ...r, start: Vector3.Zero(), dir: Vector3.Up(), t: 0, wait: 2 + i * 7 + rnd() * 4, loop: true, idle: false });
      r.node.setEnabled(false);
    }
  }

  /** A new launch site on the Earth, away from the pad. */
  private relaunch(r: Rocket): void {
    const rnd = this.rnd;
    const a = rnd() * Math.PI * 2;
    const tilt = 0.35 + rnd() * 0.6;
    const n = new Vector3(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a));
    r.start = v3(EARTH).add(n.scale(EARTH.r));
    r.dir = n.add(new Vector3((rnd() - 0.5) * 0.4, 0.2, (rnd() - 0.5) * 0.4)).normalize();
    r.t = 0;
    r.node.setEnabled(true);
    r.node.position.copyFrom(r.start);
    r.smoke.emitRate = 90 * this.q.particles + 15;
  }

  private updateRocket(r: Rocket, dt: number): void {
    if (r.idle) {
      // On the pad: venting a little.
      return;
    }
    if (r.loop && r.wait > 0) {
      r.wait -= dt;
      if (r.wait <= 0) this.relaunch(r);
      return;
    }
    r.t += dt;
    // Slow at first, then faster and faster; the path bends over a little.
    const climb = r.loop ? 0 : Math.max(0, r.t - 1.6);
    const tt = r.loop ? r.t : climb;
    const d = 0.5 * 7 * tt * tt;
    const bend = new Vector3(r.dir.x, 0, r.dir.z).scale(tt * tt * 0.08);
    r.node.position.copyFrom(r.start).addInPlace(r.dir.scale(d)).addInPlace(bend);
    const vel = r.dir.scale(7 * tt).add(new Vector3(r.dir.x, 0, r.dir.z).scale(tt * 0.16));
    if (vel.lengthSquared() > 1e-4) r.node.rotationQuaternion!.copyFrom(Quaternion.FromUnitVectorsToRef(Vector3.Up(), vel.normalize(), new Quaternion()));
    r.flame.setEnabled(true);
    const flick = 0.85 + 0.3 * Math.sin(this.time * 40 + r.t * 13) * Math.sin(this.time * 23);
    r.flame.scaling.set(1, flick * Math.min(1.6, 0.6 + r.t * 0.3), 1);
    r.smokePos.copyFrom(r.node.position).subtractInPlace(vel.normalizeToNew().scale(4 * r.node.scaling.x));
    if (r.t > 32) {
      r.smoke.emitRate = 0;
      r.flame.setEnabled(false);
      if (r.loop) {
        r.wait = 6 + this.rnd() * 10;
        r.node.setEnabled(false);
      } else {
        r.node.setEnabled(false);
        r.idle = false;
        r.t = -1e9;
      }
    }
  }

  // ------------------------------------------------------------------ bubbles
  private bubbleAt(k: number, name: string): Vector3 {
    const s = this.spline.sample(k);
    const r = s.width / 2 + this.def.runoff + 1.2;
    // A dome over the road (the lower half would only show through the deck).
    const centre = v3(s.pos);
    const mesh = MeshBuilder.CreateSphere(name, { diameter: r * 2, segments: 36, slice: 0.5 }, this.scene);
    mesh.position.copyFrom(centre);
    mesh.isPickable = false;
    const mat = createBubbleMaterial(this.scene, `${name}Mat`, this.sunDir);
    mesh.material = mat;
    mesh.alphaIndex = 10;
    this.animatedMaterials.push(mat);
    const burstPos = centre.clone();
    const burst = new ParticleSystem(`${name}Burst`, Math.round(400 * this.q.particles) + 60, this.scene);
    burst.particleTexture = this.particleTexture;
    burst.emitter = burstPos;
    burst.createHemisphericEmitter(r * 0.9, 0.2);
    burst.minSize = 0.3;
    burst.maxSize = 1.1;
    burst.minLifeTime = 0.5;
    burst.maxLifeTime = 1.2;
    burst.minEmitPower = 3;
    burst.maxEmitPower = 9;
    burst.gravity = Vector3.Zero();
    burst.color1 = new Color4(0.6, 0.95, 1, 1);
    burst.color2 = new Color4(1, 0.6, 1, 1);
    burst.colorDead = new Color4(0.3, 0.3, 1, 0);
    burst.blendMode = ParticleSystem.BLENDMODE_ADD;
    burst.emitRate = 0;
    burst.manualEmitCount = 0;
    burst.start();
    this.bubbles.push({ mesh, mat, flash: 0, burst, burstPos });
    return centre;
  }

  /** A car went into the bubble on the Moon and comes out of the one on the Earth. */
  beam(near: boolean): void {
    for (const b of this.bubbles) {
      b.flash = 1;
      if (near) b.burst.manualEmitCount = Math.round(110 * this.q.particles) + 20;
    }
  }

  // ------------------------------------------------------------------ per frame
  update(dt: number, cam: Vector3): void {
    this.time += dt;
    const t = this.time;
    this.track.update(t);
    for (const m of this.planetMats) {
      m.setVector3("cameraPos", cam);
      m.setFloat("time", t);
    }
    // Close to the Earth the sky is hazy blue at the horizon.
    const sky = this.scene.getMaterialByName("spaceSky") as ShaderMaterial | null;
    if (sky) {
      const above = Vector3.Distance(cam, v3(EARTH)) - EARTH.r;
      sky.setFloat("haze", Math.max(0, Math.min(1, 1 - above / 160)) * 0.6);
    }
    for (const b of this.bubbles) {
      b.flash = Math.max(0, b.flash - dt * 2.2);
      b.mat.setVector3("cameraPos", cam);
      b.mat.setFloat("time", t);
      b.mat.setFloat("flash", b.flash);
      b.mat.setFloat("wobble", 1 + b.flash * 3);
    }
    for (const f of this.floaters) {
      const p = f.phase + t;
      f.node.position.set(f.base.x + Math.sin(p * 0.21) * 3, f.base.y + Math.sin(p * 0.43) * 1.6, f.base.z + Math.cos(p * 0.17) * 3);
      const q = f.node.rotationQuaternion!;
      q.multiplyInPlace(Quaternion.RotationYawPitchRoll(f.spin.y * dt, f.spin.x * dt, f.spin.z * dt));
    }
    for (const f of this.flyers) {
      const a = f.phase + t * f.w;
      const pos = new Vector3(f.c.x + Math.cos(a) * f.r, f.c.y + Math.sin(a * 2.3) * f.bob, f.c.z + Math.sin(a) * f.r);
      const vel = new Vector3(-Math.sin(a) * f.w, Math.cos(a * 2.3) * f.bob * 2.3 * f.w / Math.max(1e-3, f.r), Math.cos(a) * f.w);
      f.node.position.copyFrom(pos);
      const fwd = vel.normalize();
      const q = lookRotation(fwd);
      // Bank into the turn.
      q.multiplyInPlace(Quaternion.RotationAxis(Vector3.Forward(), -Math.sign(f.w) * f.bank));
      f.node.rotationQuaternion!.copyFrom(q);
    }
    for (const r of this.rockets) this.updateRocket(r, dt);
    for (let i = 0; i < this.belts.length; i++) this.belts[i].rotation.y += dt * (0.01 + i * 0.003) * (i % 2 ? 1 : -1);
  }

  dispose(): void {
    for (const r of this.rockets) r.smoke.dispose();
    for (const b of this.bubbles) b.burst.dispose();
  }
}
