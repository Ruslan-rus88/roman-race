import {
  Color3,
  Color4,
  Constants,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  Scene,
  ShaderMaterial,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from "@babylonjs/core";
import type { QualityPreset } from "../graphics/Quality";
import type { RaceCar } from "./RaceSession";
import { createFireMaterial } from "./Hazards";

import type { WeaponId } from "./WeaponDefs";

export { WEAPONS, isWeaponId, type WeaponId } from "./WeaponDefs";

/** Seconds for the weapon to charge again after a shot */
export const WEAPON_RECHARGE = 10;
/** How far ahead (m along the track) a target can be */
export const WEAPON_RANGE = 250;
/** How long each weapon holds its target (s) */
const EFFECT_TIME: Record<WeaponId, number> = { fire: 3, wind: 3, food: 10, ice: 3 };
/** Food: size and slowdown factor */
const FOOD_SCALE = 3;
const WIND_TURNS = 3;

interface Shot {
  target: RaceCar;
  from: Vector3;
  t: number;
  flight: number;
}

interface Hit {
  car: RaceCar;
  t: number;
  length: number;
  /** Effect drawn around the car (null for food: the car itself grows) */
  node: TransformNode | null;
  layers: Mesh[];
}

/**
 * The player's weapon: charges for WEAPON_RECHARGE seconds, then throws a
 * projectile at the next car ahead. On arrival the target is held, spun or
 * slowed (through Vehicle.stun / speedCap) and an effect is drawn around it.
 * Only the kind picked for the race is built.
 */
export class Weapons {
  /** 0..1, ready at 1 */
  charge = 0;
  private shot: Shot | null = null;
  private readonly hits: Hit[] = [];
  private clock = 0;
  private readonly projectile: TransformNode;
  private readonly trail: ParticleSystem;
  private readonly trailPos = new Vector3();
  private readonly burst: ParticleSystem;
  private readonly burstPos = new Vector3();
  private readonly disposables: { dispose(): void }[] = [];
  private fireMat: ShaderMaterial | null = null;
  private windMat: StandardMaterial | null = null;
  private iceMat: PBRMaterial | null = null;
  /** The target was hit (effect starts) / the effect ended */
  onHit: (car: RaceCar) => void = () => undefined;
  onEnd: (car: RaceCar) => void = () => undefined;
  /** Speed a car would normally drive at its place on the track (m/s): food divides it by 3 */
  normalSpeed: (car: RaceCar) => number = (car) => car.def.stats.topSpeedKmh / 3.6;

  constructor(
    readonly scene: Scene,
    readonly kind: WeaponId,
    quality: QualityPreset,
    particleTexture: Texture,
  ) {
    const own = <T extends { dispose(): void }>(x: T): T => {
      this.disposables.push(x);
      return x;
    };
    this.projectile = this.buildProjectile(own, quality);
    this.projectile.setEnabled(false);

    const colors: Record<WeaponId, [Color4, Color4, Color4]> = {
      fire: [new Color4(1, 0.6, 0.15, 1), new Color4(1, 0.25, 0.02, 0.9), new Color4(0.3, 0.05, 0, 0)],
      wind: [new Color4(0.95, 0.95, 0.9, 0.5), new Color4(0.75, 0.72, 0.65, 0.4), new Color4(0.7, 0.7, 0.65, 0)],
      food: [new Color4(0.95, 0.75, 0.35, 1), new Color4(0.55, 0.3, 0.1, 1), new Color4(0.5, 0.3, 0.1, 0)],
      ice: [new Color4(0.85, 0.95, 1, 0.9), new Color4(0.55, 0.8, 1, 0.8), new Color4(0.6, 0.85, 1, 0)],
    };
    const [c1, c2, dead] = colors[kind];
    const additive = kind === "fire" || kind === "ice";
    const scale = Math.max(0.3, quality.particles);

    // Trail behind the projectile.
    const tr = own(new ParticleSystem("weaponTrail", Math.round(260 * scale) + 40, scene));
    tr.particleTexture = particleTexture;
    tr.emitter = this.trailPos;
    tr.minEmitBox = new Vector3(-0.2, -0.2, -0.2);
    tr.maxEmitBox = new Vector3(0.2, 0.2, 0.2);
    tr.minSize = kind === "wind" ? 0.5 : 0.25;
    tr.maxSize = kind === "wind" ? 1.1 : 0.7;
    tr.minLifeTime = 0.25;
    tr.maxLifeTime = 0.55;
    tr.emitRate = 0;
    tr.minEmitPower = 0.2;
    tr.maxEmitPower = 1;
    tr.direction1 = new Vector3(-1, -0.2, -1);
    tr.direction2 = new Vector3(1, 1, 1);
    tr.color1 = c1;
    tr.color2 = c2;
    tr.colorDead = dead;
    tr.blendMode = additive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    tr.start();
    this.trail = tr;

    // Burst on impact (and when the ice breaks).
    const b = own(new ParticleSystem("weaponBurst", Math.round(500 * scale) + 60, scene));
    b.particleTexture = particleTexture;
    b.emitter = this.burstPos;
    b.minEmitBox = new Vector3(-1, 0, -1.6);
    b.maxEmitBox = new Vector3(1, 1.2, 1.6);
    b.minSize = kind === "ice" ? 0.08 : 0.15;
    b.maxSize = kind === "ice" ? 0.22 : 0.5;
    b.minLifeTime = 0.4;
    b.maxLifeTime = 1.1;
    b.minEmitPower = 3;
    b.maxEmitPower = 9;
    b.direction1 = new Vector3(-1, 0.6, -1);
    b.direction2 = new Vector3(1, 2, 1);
    b.gravity = new Vector3(0, kind === "fire" ? 2 : kind === "wind" ? 0 : -12, 0);
    b.color1 = c1;
    b.color2 = c2;
    b.colorDead = dead;
    b.blendMode = additive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    b.emitRate = 0;
    b.manualEmitCount = 0;
    b.start();
    this.burst = b;
  }

  get ready(): boolean {
    return this.charge >= 1;
  }

  get busy(): boolean {
    return this.shot !== null;
  }

  recharge(dt: number): void {
    this.charge = Math.min(1, this.charge + dt / WEAPON_RECHARGE);
  }

  /** The next car ahead of `from` in the race, within range. */
  static targetFor(from: RaceCar, cars: RaceCar[], trackLength: number): RaceCar | null {
    let best: RaceCar | null = null;
    let bestGap = WEAPON_RANGE;
    for (const c of cars) {
      if (c === from || c.eliminated || c.finished) continue;
      let gap = c.state.progress - from.state.progress;
      // Lapped cars: the one physically ahead on the road counts too.
      if (gap > trackLength / 2) gap %= trackLength;
      if (gap > 0.5 && gap < bestGap) {
        bestGap = gap;
        best = c;
      }
    }
    return best;
  }

  /** Throws the weapon from `from` at `target`. */
  fire(from: RaceCar, target: RaceCar): void {
    const p = from.pose.position;
    const fwd = from.pose.forward;
    const start = p.add(fwd.scale(from.def.body.length / 2 + 0.6)).addInPlaceFromFloats(0, 0.7, 0);
    const dist = Vector3.Distance(start, target.pose.position);
    this.shot = { target, from: start, t: 0, flight: Math.min(1.3, Math.max(0.45, dist / 75)) };
    this.charge = 0;
    this.projectile.position.copyFrom(start);
    this.projectile.setEnabled(true);
    this.trailPos.copyFrom(start);
    this.trail.emitRate = this.kind === "wind" ? 90 : 160;
  }

  update(dt: number): void {
    this.clock += dt;
    this.fireMat?.setFloat("time", this.clock);
    if (this.windMat?.diffuseTexture) (this.windMat.diffuseTexture as Texture).vOffset = (this.clock * 0.7) % 1;
    this.updateShot(dt);
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      h.t += dt;
      this.drawHit(h, dt);
      if (h.t >= h.length) {
        this.endHit(h);
        this.hits.splice(i, 1);
      }
    }
  }

  private updateShot(dt: number): void {
    const s = this.shot;
    if (!s) return;
    s.t += dt;
    const e = Math.min(1, s.t / s.flight);
    const to = s.target.pose.position.add(new Vector3(0, 0.6, 0));
    const arc = this.kind === "food" ? 4 : 1.4;
    const pos = Vector3.Lerp(s.from, to, e);
    pos.y += Math.sin(Math.PI * e) * arc;
    this.projectile.position.copyFrom(pos);
    this.trailPos.copyFrom(pos);
    // Spin / tumble in flight.
    const r = this.projectile.rotation;
    if (this.kind === "food") {
      r.x += dt * 7;
      r.z += dt * 4;
    } else r.y += dt * (this.kind === "wind" ? 14 : 6);
    if (e < 1) return;
    this.shot = null;
    this.projectile.setEnabled(false);
    this.trail.emitRate = 0;
    if (!s.target.eliminated) this.hit(s.target);
  }

  private hit(car: RaceCar): void {
    const length = EFFECT_TIME[this.kind];
    // A car hit again while still under the same effect just gets more time.
    const old = this.hits.find((h) => h.car === car);
    if (old) {
      old.t = Math.min(old.t, 0.3);
      old.length = length;
    }
    const v = car.vehicle;
    if (this.kind === "fire" || this.kind === "ice") v.stun(length);
    else if (this.kind === "wind") v.stun(length, WIND_TURNS);
    else {
      v.speedCap = this.foodCap(car);
      v.throttleScale = 1 / FOOD_SCALE;
    }
    this.burstPos.copyFrom(car.pose.position);
    this.burst.manualEmitCount = this.kind === "wind" ? 120 : 180;
    this.onHit(car);
    if (old) return;
    const h: Hit = { car, t: 0, length, node: null, layers: [] };
    this.buildHit(h);
    this.hits.push(h);
  }

  private endHit(h: Hit): void {
    const car = h.car;
    if (this.kind === "food") {
      car.vehicle.speedCap = Infinity;
      car.vehicle.throttleScale = 1;
      car.visual.root.scaling.setAll(1);
      car.visual.root.position.y = 0;
    }
    if (this.kind === "ice") {
      this.burstPos.copyFrom(car.pose.position);
      this.burst.manualEmitCount = 220;
    }
    h.node?.dispose(false, false);
    this.onEnd(car);
  }

  // ------------------------------------------------------------------ Look
  private buildProjectile(own: <T extends { dispose(): void }>(x: T) => T, quality: QualityPreset): TransformNode {
    const scene = this.scene;
    const root = own(new TransformNode(`weapon_${this.kind}`, scene));
    const add = (m: Mesh, mat: StandardMaterial | PBRMaterial) => {
      m.material = mat;
      m.parent = root;
      m.isPickable = false;
      own(m);
      return m;
    };
    const glow = (name: string, c: Color3) => {
      const m = own(new StandardMaterial(name, scene));
      m.disableLighting = true;
      m.emissiveColor = c;
      return m;
    };
    const flat = (name: string, c: Color3, rough = 0.7) => {
      const m = own(new PBRMaterial(name, scene));
      m.albedoColor = c.toLinearSpace();
      m.metallic = 0;
      m.roughness = rough;
      m.emissiveColor = c.scale(0.25);
      return m;
    };
    switch (this.kind) {
      case "fire": {
        add(MeshBuilder.CreateSphere("fireball", { diameter: 0.75, segments: 12 }, scene), glow("fireballCore", new Color3(1, 0.85, 0.4)));
        const shell = add(MeshBuilder.CreateSphere("fireballShell", { diameter: 1.15, segments: 12 }, scene), glow("fireballShell", new Color3(1, 0.35, 0.05)));
        (shell.material as StandardMaterial).alpha = 0.45;
        this.fireMat = own(createFireMaterial(scene, quality.tier, "weaponFire"));
        break;
      }
      case "wind": {
        this.windMat = own(windMaterial(scene));
        const funnel = add(tornadoMesh(scene, 0.25, 0.9, 1.6), this.windMat);
        funnel.position.y = -0.8;
        break;
      }
      case "food": {
        const bun = flat("bun", new Color3(0.86, 0.55, 0.22), 0.6);
        const y = { v: -0.3 };
        const layer = (m: Mesh, h: number, mat: PBRMaterial) => {
          add(m, mat).position.y = y.v + h / 2;
          y.v += h;
        };
        layer(MeshBuilder.CreateCylinder("bunBottom", { diameter: 1.1, height: 0.2, tessellation: 20 }, scene), 0.2, bun);
        layer(MeshBuilder.CreateCylinder("patty", { diameter: 1.2, height: 0.2, tessellation: 20 }, scene), 0.2, flat("patty", new Color3(0.32, 0.16, 0.07), 0.9));
        const cheese = MeshBuilder.CreateBox("cheese", { width: 1.15, height: 0.05, depth: 1.15 }, scene);
        cheese.rotation.y = Math.PI / 4;
        layer(cheese, 0.05, flat("cheese", new Color3(1, 0.78, 0.12), 0.5));
        layer(MeshBuilder.CreateCylinder("tomato", { diameter: 1.05, height: 0.08, tessellation: 20 }, scene), 0.08, flat("tomato", new Color3(0.9, 0.12, 0.08), 0.4));
        layer(MeshBuilder.CreateCylinder("lettuce", { diameter: 1.28, height: 0.06, tessellation: 9 }, scene), 0.06, flat("lettuce", new Color3(0.35, 0.8, 0.2), 0.6));
        const top = MeshBuilder.CreateSphere("bunTop", { diameter: 1.15, segments: 16, slice: 0.5 }, scene);
        top.scaling.y = 0.75;
        add(top, bun).position.y = y.v;
        const seed = flat("sesame", new Color3(1, 0.95, 0.8), 0.5);
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4;
          const r = 0.18 + (i % 3) * 0.12;
          const s = MeshBuilder.CreateSphere("seed", { diameter: 0.07, segments: 4 }, scene);
          s.scaling.set(1, 0.5, 1.8);
          s.rotation.y = a;
          s.position.set(Math.cos(a) * r, y.v + Math.sqrt(Math.max(0, 0.33 - r * r)) * 0.75 + 0.02, Math.sin(a) * r);
          add(s, seed);
        }
        root.scaling.setAll(1.3);
        break;
      }
      case "ice": {
        const shard = MeshBuilder.CreatePolyhedron("iceShard", { type: 1, size: 0.42 }, scene);
        shard.scaling.set(0.8, 0.8, 2.2);
        shard.bakeCurrentTransformIntoVertices();
        const m = flat("iceShard", new Color3(0.7, 0.9, 1), 0.05);
        m.emissiveColor = new Color3(0.35, 0.6, 0.85);
        m.alpha = 0.85;
        add(shard, m);
        this.iceMat = own(iceMaterial(scene));
        break;
      }
    }
    return root;
  }

  private buildHit(h: Hit): void {
    const car = h.car;
    const scene = this.scene;
    const b = car.def.body;
    const ground = -car.def.cogHeight;
    if (this.kind === "food") return;
    const node = new TransformNode(`weaponHit_${car.id}`, scene);
    h.node = node;
    if (this.kind === "fire") {
      // On the road under the car, so the flames rise from the ground.
      node.parent = car.pose;
      node.position.y = ground;
      const a = b.length / 2 + 0.8;
      const c = b.width / 2 + 0.9;
      h.layers.push(fireRing(scene, this.fireMat!, a, c, 2.8, -0.1, 0));
      h.layers.push(fireRing(scene, this.fireMat!, a + 0.6, c + 0.6, 1.8, -0.1, 5.3));
    } else if (this.kind === "wind") {
      // Not parented: the car spins inside, the whirlwind keeps its own spin.
      for (let i = 0; i < 3; i++) {
        const m = tornadoMesh(scene, 1.4 + i * 0.35, 3.6 + i * 0.6, 6.5 - i * 0.8);
        m.material = this.windMat;
        m.rotation.y = i * 2.1;
        h.layers.push(m);
      }
      node.position.copyFrom(car.pose.position);
      node.position.y += ground;
    } else {
      node.parent = car.pose;
      node.position.y = ground;
      const height = b.cabin.roofHeight + 0.45;
      const cube = MeshBuilder.CreateBox(`iceCube_${car.id}`, { width: b.width + 0.6, height, depth: b.length + 0.6 }, scene);
      cube.material = this.iceMat;
      cube.position.y = height / 2 - 0.05;
      h.layers.push(cube);
    }
    for (const m of h.layers) {
      m.parent = node;
      m.isPickable = false;
    }
    node.scaling.setAll(0.01);
  }

  private drawHit(h: Hit, dt: number): void {
    const car = h.car;
    // Grow in quickly, shrink away at the end.
    const grow = Math.min(1, h.t / 0.25);
    const fade = Math.min(1, (h.length - h.t) / 0.3);
    const k = Math.max(0.01, Math.min(grow, fade));
    if (this.kind === "food") {
      car.vehicle.speedCap = this.foodCap(car);
      const s = 1 + (FOOD_SCALE - 1) * easeOut(Math.min(1, h.t / 0.5)) * easeOut(Math.min(1, (h.length - h.t) / 0.5));
      car.visual.root.scaling.setAll(s);
      // Keep the wheels on the road: the root sits at the centre of mass, the ground cogHeight below.
      car.visual.root.position.y = (s - 1) * car.def.cogHeight;
      return;
    }
    const node = h.node!;
    if (this.kind === "wind") {
      node.position.copyFrom(car.pose.position);
      node.position.y -= car.def.cogHeight;
      h.layers.forEach((m, i) => (m.rotation.y += dt * (7 + i * 2.5)));
      node.scaling.set(k, k, k);
    } else if (this.kind === "ice") {
      // Freezes from the road up, cracks away at the end.
      node.scaling.set(Math.max(0.01, fade), Math.max(0.01, Math.min(1, h.t / 0.35) * fade), Math.max(0.01, fade));
    } else {
      node.scaling.set(1, k, 1);
    }
  }

  /** Food: a third of the speed the car would do here (but it keeps moving). */
  private foodCap(car: RaceCar): number {
    return Math.max(7, this.normalSpeed(car) / FOOD_SCALE);
  }

  dispose(): void {
    if (this.kind === "food") {
      for (const h of this.hits) {
        h.car.visual.root.scaling.setAll(1);
        h.car.visual.root.position.y = 0;
        h.car.vehicle.speedCap = Infinity;
        h.car.vehicle.throttleScale = 1;
      }
    }
    for (const h of this.hits) h.node?.dispose(false, false);
    this.hits.length = 0;
    for (const d of this.disposables.reverse()) d.dispose();
  }
}

const easeOut = (x: number) => 1 - (1 - x) * (1 - x);

/** An elliptic band of flames standing on the road around a car. */
function fireRing(scene: Scene, mat: ShaderMaterial, a: number, c: number, height: number, y0: number, u0: number): Mesh {
  const steps = 56;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let dist = 0;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = Math.cos(t) * c;
    const z = Math.sin(t) * a;
    if (prev) dist += Math.hypot(x - prev[0], z - prev[1]);
    prev = [x, z];
    for (const h of [0, 1]) {
      pos.push(x, y0 + h * height, z);
      uv.push(u0 + dist / 1.6, h);
    }
    if (i < steps) {
      const b = i * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const vd = new VertexData();
  vd.positions = pos;
  vd.uvs = uv;
  vd.indices = idx;
  const m = new Mesh("fireRing", scene);
  vd.applyToMesh(m);
  m.material = mat;
  return m;
}

/** A twisting funnel, open at both ends: narrow at the bottom (r0), wide at the top (r1). */
function tornadoMesh(scene: Scene, r0: number, r1: number, height: number): Mesh {
  const shape: Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const y = (i / 12) * height;
    shape.push(new Vector3(r0 + (r1 - r0) * Math.pow(i / 12, 1.8), y, 0));
  }
  const m = MeshBuilder.CreateLathe("tornado", { shape, tessellation: 28, sideOrientation: Mesh.DOUBLESIDE }, scene);
  m.isPickable = false;
  return m;
}

/** Pale wind streaks that wrap around the funnel. */
function windMaterial(scene: Scene): StandardMaterial {
  const tex = new DynamicTexture("windStreaks", { width: 256, height: 256 }, scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    g.strokeStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.6})`;
    g.lineWidth = 1 + Math.random() * 4;
    g.beginPath();
    g.moveTo(x, y);
    // Streaks run around the funnel (v) and climb a little along it (u).
    g.lineTo(x + 30 + Math.random() * 50, y + 60 + Math.random() * 120);
    g.stroke();
  }
  tex.update(true);
  tex.hasAlpha = true;
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const m = new StandardMaterial("windMat", scene);
  m.diffuseTexture = tex;
  m.useAlphaFromDiffuseTexture = true;
  m.emissiveColor = new Color3(0.85, 0.85, 0.8);
  m.disableLighting = true;
  m.backFaceCulling = false;
  m.alpha = 0.85;
  m.disableDepthWrite = true;
  m.onDisposeObservable.add(() => tex.dispose());
  return m;
}

/** Clear blue ice with frosted edges and cracks. */
function iceMaterial(scene: Scene): PBRMaterial {
  const S = 256;
  const tex = new DynamicTexture("iceFrost", { width: S, height: S }, scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.clearRect(0, 0, S, S);
  g.fillStyle = "rgba(210,236,255,0.14)";
  g.fillRect(0, 0, S, S);
  // Frosted rim.
  for (let i = 0; i < 4; i++) {
    const grad = [
      g.createLinearGradient(0, 0, 40, 0),
      g.createLinearGradient(S, 0, S - 40, 0),
      g.createLinearGradient(0, 0, 0, 40),
      g.createLinearGradient(0, S, 0, S - 40),
    ][i];
    grad.addColorStop(0, "rgba(255,255,255,0.75)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
  }
  // Frost blotches and cracks.
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const r = 10 + Math.random() * 30;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, "rgba(255,255,255,0.45)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.strokeStyle = "rgba(255,255,255,0.7)";
  for (let i = 0; i < 7; i++) {
    let x = Math.random() * S;
    let y = Math.random() * S;
    g.lineWidth = 0.8 + Math.random() * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    for (let j = 0; j < 5; j++) {
      x += (Math.random() - 0.5) * 70;
      y += (Math.random() - 0.5) * 70;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  tex.update(true);
  tex.hasAlpha = true;
  const m = new PBRMaterial("iceCube", scene);
  m.albedoTexture = tex;
  m.useAlphaFromAlbedoTexture = true;
  m.albedoColor = new Color3(0.8, 0.93, 1);
  m.metallic = 0;
  m.roughness = 0.06;
  m.emissiveColor = new Color3(0.05, 0.1, 0.16);
  m.environmentIntensity = 1.6;
  m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  m.backFaceCulling = false;
  m.separateCullingPass = true;
  m.alphaMode = Constants.ALPHA_COMBINE;
  m.onDisposeObservable.add(() => tex.dispose());
  return m;
}
