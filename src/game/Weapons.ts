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

import { hitsAll, type WeaponId } from "./WeaponDefs";

export { WEAPONS, isWeaponId, hitsAll, type WeaponId } from "./WeaponDefs";

/** Seconds for the weapon to charge again after a shot */
export const WEAPON_RECHARGE = 10;
/** How far ahead (m along the track) a target can be */
export const WEAPON_RANGE = 250;
/** How long each weapon holds its target (s) */
const EFFECT_TIME: Record<WeaponId, number> = { fire: 3, wind: 3, food: 10, ice: 3, electro: 20, dabcha: 10, snow: 20 };
/** Snow: how long the snow keeps falling hard on a buried car, and how long the heap takes to melt away */
const SNOW_FALL = 3;
const SNOW_MELT = 0.8;
/** Dabcha: beats per second of the dance (128 BPM, the tempo of AudioManager.danceMusic) */
export const DANCE_BPS = 128 / 60;
/** Electro: arcs crackling over a shocked car, and how long they crackle hard */
const ELECTRO_ARCS = 3;
const ELECTRO_STRONG = 2.5;
/** Food: size and slowdown factor */
const FOOD_SCALE = 3;
const WIND_TURNS = 3;

interface Shot {
  source: RaceCar;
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
  /** Electro: arcs over the car and the smoke rising from it */
  bolts: Bolt[];
  smoke: ParticleSystem | null;
  smokePos: Vector3;
  nextArc: number;
  /** Dabcha: the driver dancing on the roof */
  dancer: Dancer | null;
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
  private snowMat: PBRMaterial | null = null;
  /** Snow: the flake spins in its own plane while the projectile faces where it flies */
  private flake: TransformNode | null = null;
  private boltMats: [StandardMaterial, StandardMaterial] | null = null;
  /** Electro: the lightning from the player's car to the flying spark */
  private shotBolt: Bolt | null = null;
  private danceMats: DanceMats | null = null;
  private readonly particleScale: number;
  /** The target was hit (effect starts) / the effect ended (not called for Dabcha: see onDance) */
  onHit: (car: RaceCar) => void = () => undefined;
  onEnd: (car: RaceCar) => void = () => undefined;
  /** Dabcha: the dance starts / ends */
  onDance: (on: boolean) => void = () => undefined;
  /** Speed a car would normally drive at its place on the track (m/s): food divides it by 3 */
  normalSpeed: (car: RaceCar) => number = (car) => car.def.stats.topSpeedKmh / 3.6;

  constructor(
    readonly scene: Scene,
    readonly kind: WeaponId,
    quality: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    this.particleScale = Math.max(0.3, quality.particles);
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
      electro: [new Color4(1, 0.97, 0.65, 1), new Color4(1, 0.8, 0.12, 0.9), new Color4(0.6, 0.35, 0, 0)],
      dabcha: [new Color4(1, 0.25, 0.6, 1), new Color4(0.25, 0.85, 1, 1), new Color4(1, 0.9, 0.2, 0)],
      // Powder snow, a little blue in the shade.
      snow: [new Color4(1, 1, 1, 0.95), new Color4(0.82, 0.9, 1, 0.85), new Color4(0.9, 0.95, 1, 0)],
    };
    const [c1, c2, dead] = colors[kind];
    const additive = kind === "fire" || kind === "ice" || kind === "electro";
    const burstColors = colors[kind];
    const burstAdditive = additive;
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
    b.minSize = kind === "ice" ? 0.08 : kind === "snow" ? 0.3 : 0.15;
    b.maxSize = kind === "ice" ? 0.22 : kind === "snow" ? 1.0 : 0.5;
    b.minLifeTime = 0.4;
    b.maxLifeTime = 1.1;
    b.minEmitPower = 3;
    b.maxEmitPower = 9;
    b.direction1 = new Vector3(-1, 0.6, -1);
    b.direction2 = new Vector3(1, 2, 1);
    b.gravity = new Vector3(0, kind === "fire" ? 2 : kind === "wind" ? 0 : kind === "snow" ? -5 : -12, 0);
    [b.color1, b.color2, b.colorDead] = burstColors;
    b.blendMode = burstAdditive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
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
    // Out of the sport cannon's muzzle when the car has one, else just ahead of the nose.
    const muzzle = from.visual.muzzlePos;
    const start = muzzle
      ? Vector3.TransformCoordinates(muzzle, from.visual.root.computeWorldMatrix(true))
      : p.add(fwd.scale(from.def.body.length / 2 + 0.6)).addInPlaceFromFloats(0, 0.7, 0);
    const dist = Vector3.Distance(start, target.pose.position);
    // Lightning is fast; the others are thrown.
    const flight =
      this.kind === "electro" ? Math.min(0.55, Math.max(0.2, dist / 160)) : this.kind === "snow" ? Math.min(1.1, Math.max(0.45, dist / 80)) : Math.min(1.3, Math.max(0.45, dist / 75));
    this.shot = { source: from, target, from: start, t: 0, flight };
    this.charge = 0;
    this.projectile.position.copyFrom(start);
    if (this.kind === "snow") this.projectile.lookAt(target.pose.position);
    this.projectile.setEnabled(true);
    this.trailPos.copyFrom(start);
    this.trail.emitRate = this.kind === "wind" ? 90 : this.kind === "electro" ? 220 : this.kind === "snow" ? 200 : 160;
  }

  /** Every other car at once (Dabcha): no projectile, the party starts now. */
  fireAll(from: RaceCar, targets: RaceCar[]): void {
    this.charge = 0;
    for (const car of targets) this.hit(car);
    // Confetti from the player's car.
    this.burstPos.copyFrom(from.pose.position);
    this.burstPos.y += 1;
    this.burst.manualEmitCount = 260;
    this.onDance(true);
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
    const arc = this.kind === "food" ? 4 : this.kind === "snow" ? 0.8 : 1.4;
    const pos = Vector3.Lerp(s.from, to, e);
    pos.y += Math.sin(Math.PI * e) * (this.kind === "electro" ? 0.4 : arc);
    // The snowflake faces where it flies (towards the target) and spins in its plane.
    if (this.kind === "snow" && Vector3.DistanceSquared(pos, this.projectile.position) > 1e-6) this.projectile.lookAt(pos.scale(2).subtractInPlace(this.projectile.position));
    if (this.flake) this.flake.rotation.z += dt * 9;
    this.projectile.position.copyFrom(pos);
    this.trailPos.copyFrom(pos);
    if (this.shotBolt) {
      const src = s.source.pose;
      const a = src.position.add(src.forward.scale(s.source.def.body.length / 2)).addInPlaceFromFloats(0, 0.6, 0);
      setBolt(this.shotBolt, a, pos, 0.25 + Vector3.Distance(a, pos) * 0.04, 0.05);
    }
    // Spin / tumble in flight.
    const r = this.projectile.rotation;
    if (this.kind === "food") {
      r.x += dt * 7;
      r.z += dt * 4;
    } else if (this.kind !== "snow") r.y += dt * (this.kind === "wind" ? 14 : 6);
    if (e < 1) return;
    this.shot = null;
    this.projectile.setEnabled(false);
    this.trail.emitRate = 0;
    if (this.shotBolt) showBolt(this.shotBolt, false);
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
    if (this.kind === "wind") v.stun(length, WIND_TURNS);
    else if (this.kind !== "food") v.stun(length);
    else {
      v.speedCap = this.foodCap(car);
      v.throttleScale = 1 / FOOD_SCALE;
    }
    if (!hitsAll(this.kind)) {
      this.burstPos.copyFrom(car.pose.position);
      this.burst.manualEmitCount = this.kind === "wind" ? 120 : this.kind === "snow" ? 420 : 180;
      this.onHit(car);
    }
    if (old) return;
    const h: Hit = { car, t: 0, length, node: null, layers: [], bolts: [], smoke: null, smokePos: new Vector3(), nextArc: 0, dancer: null };
    this.buildHit(h);
    this.hits.push(h);
  }

  private endHit(h: Hit): void {
    const car = h.car;
    if (this.kind === "ice" || this.kind === "snow") {
      // The ice breaks / the heap falls apart.
      this.burstPos.copyFrom(car.pose.position);
      this.burst.manualEmitCount = this.kind === "snow" ? 260 : 220;
    }
    this.clearHit(h);
    if (!hitsAll(this.kind)) this.onEnd(car);
    else if (this.hits.every((x) => x === h)) this.onDance(false);
  }

  /** Removes what a hit drew and puts the car back as it was. */
  private clearHit(h: Hit): void {
    const root = h.car.visual.root;
    // The hold ends with the effect (physics and frames can drift apart a little).
    if (this.kind !== "food") h.car.vehicle.stunTime = 0;
    if (this.kind === "food") {
      h.car.vehicle.speedCap = Infinity;
      h.car.vehicle.throttleScale = 1;
      root.scaling.setAll(1);
    }
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    h.node?.dispose(false, false);
    h.bolts.forEach(disposeBolt);
    if (h.smoke) {
      // Let the last puffs drift away.
      h.smoke.disposeOnStop = true;
      h.smoke.stop();
    }
    h.dancer?.root.dispose(false, false);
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
      case "electro": {
        add(MeshBuilder.CreateSphere("spark", { diameter: 0.45, segments: 10 }, scene), glow("sparkCore", new Color3(1, 1, 0.8)));
        const shell = add(MeshBuilder.CreateSphere("sparkShell", { diameter: 0.95, segments: 10 }, scene), glow("sparkShell", new Color3(1, 0.8, 0.1)));
        (shell.material as StandardMaterial).alpha = 0.45;
        const core = glow("boltCore", new Color3(1.6, 1.5, 1.05));
        const halo = glow("boltGlow", new Color3(1, 0.85, 0.15));
        halo.alpha = 0.28;
        halo.alphaMode = Constants.ALPHA_ADD;
        halo.disableDepthWrite = true;
        this.boltMats = [core, halo];
        this.shotBolt = makeBolt(scene, this.boltMats, 10);
        this.disposables.push({ dispose: () => disposeBolt(this.shotBolt!) });
        break;
      }
      case "snow": {
        // A big six-armed snowflake in the x-y plane, facing +z (lookAt points
        // it at the target); the child node spins it in its plane.
        const ice = flat("snowflake", new Color3(0.92, 0.97, 1), 0.15);
        ice.emissiveColor = new Color3(0.5, 0.72, 1);
        const flake = own(new TransformNode("snowflake", scene));
        flake.parent = root;
        this.flake = flake;
        const parts: Mesh[] = [];
        /** A bar of length len from (x, y), pointing at angle a (0 = up) */
        const bar = (len: number, w: number, x: number, y: number, a: number) => {
          const m = MeshBuilder.CreateBox("flakeArm", { width: w, height: len, depth: 0.05 }, scene);
          m.rotation.z = a;
          m.position.set(x - (Math.sin(a) * len) / 2, y + (Math.cos(a) * len) / 2, 0);
          parts.push(m);
        };
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          bar(1, 0.09, 0, 0, a);
          // Two pairs of side branches, the inner ones longer.
          for (const [d, len] of [
            [0.42, 0.34],
            [0.7, 0.22],
          ])
            for (const s of [1, -1]) bar(len, 0.06, -Math.sin(a) * d, Math.cos(a) * d, a + (s * Math.PI) / 3);
          // A small diamond at the tip.
          const tip = MeshBuilder.CreateBox("flakeTip", { width: 0.12, height: 0.12, depth: 0.05 }, scene);
          tip.rotation.z = Math.PI / 4 + a;
          tip.position.set(-Math.sin(a), Math.cos(a), 0);
          parts.push(tip);
        }
        const hub = MeshBuilder.CreateCylinder("flakeHub", { diameter: 0.36, height: 0.07, tessellation: 6 }, scene);
        hub.rotation.x = Math.PI / 2;
        parts.push(hub);
        const mesh = own(Mesh.MergeMeshes(parts, true, true)!);
        mesh.name = "snowflake";
        mesh.material = ice;
        mesh.parent = flake;
        mesh.isPickable = false;
        root.scaling.setAll(1.4);
        this.snowMat = own(snowMaterial(scene));
        break;
      }
      case "dabcha": {
        this.danceMats = {
          skin: flat("dancerSkin", new Color3(0.95, 0.75, 0.6)),
          pants: flat("dancerPants", new Color3(0.15, 0.18, 0.35)),
          helmet: flat("dancerHelmet", new Color3(0.95, 0.95, 0.95), 0.3),
          visor: flat("dancerVisor", new Color3(0.05, 0.05, 0.08), 0.1),
          shirts: [
            new Color3(0.95, 0.2, 0.5),
            new Color3(0.2, 0.75, 1),
            new Color3(1, 0.85, 0.15),
            new Color3(0.4, 0.9, 0.3),
            new Color3(0.7, 0.35, 1),
            new Color3(1, 0.5, 0.1),
          ].map((c, i) => flat(`dancerShirt${i}`, c, 0.6)),
        };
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
    if (this.kind === "electro") {
      for (let i = 0; i < ELECTRO_ARCS; i++) h.bolts.push(makeBolt(scene, this.boltMats!, 6));
      h.smoke = smokeSystem(scene, this.particleTexture, h.smokePos, this.particleScale);
      return;
    }
    if (this.kind === "snow") {
      // A heap of snow over the whole car, with snow still falling on it.
      const node = new TransformNode(`weaponHit_${car.id}`, scene);
      h.node = node;
      node.parent = car.pose;
      node.position.y = ground;
      const heap = snowHeap(scene, b.width + 1.5, b.cabin.roofHeight + 0.8, b.length + 1.9, car.id.charCodeAt(0));
      heap.material = this.snowMat;
      heap.parent = node;
      heap.isPickable = false;
      h.layers.push(heap);
      node.scaling.setAll(0.01);
      h.smoke = snowfallSystem(scene, this.particleTexture, h.smokePos, this.particleScale, b.width + 1, b.length + 1.2);
      return;
    }
    if (this.kind === "dabcha") {
      const m = this.danceMats!;
      const shirt = m.shirts[(car.id.charCodeAt(car.id.length - 1) + 3) % m.shirts.length];
      h.dancer = buildDancer(scene, m, shirt, car.visual.root, ground + b.cabin.roofHeight - 0.02);
      return;
    }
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
    if (this.kind === "electro") {
      this.drawShock(h);
      return;
    }
    if (this.kind === "snow") {
      // The heap drops onto the car, squashes and wobbles, then sits there
      // (snow still falling) until it melts down at the end.
      const node = h.node!;
      const drop = 0.3;
      const land = Math.min(1, h.t / drop);
      const after = Math.max(0, h.t - drop);
      const wobble = h.t < drop ? 0 : Math.exp(-after * 5) * Math.sin(after * 20) * 0.14;
      const melt = Math.max(0.01, Math.min(1, (h.length - h.t) / SNOW_MELT));
      const sy = Math.max(0.01, (h.t < drop ? 0.75 + 0.25 * land : 1 - wobble) * melt);
      const sxz = Math.max(0.01, (h.t < drop ? 0.8 : 1 + wobble * 0.5) * (0.8 + 0.2 * melt));
      node.scaling.set(sxz, sy, sxz);
      node.position.y = -car.def.cogHeight + (1 - land * land) * 3;
      h.smokePos.copyFrom(car.pose.position);
      h.smokePos.y += car.def.body.cabin.roofHeight + 2.6 - car.def.cogHeight;
      if (h.smoke) h.smoke.emitRate = h.t > h.length - 1.5 ? 0 : (h.t < SNOW_FALL ? 110 : 14) * this.particleScale;
      return;
    }
    if (this.kind === "dabcha") {
      const beat = h.t * DANCE_BPS;
      const f = Math.max(0, Math.min(1, h.t / 0.2, (h.length - h.t) / 0.3));
      const root = car.visual.root;
      // The whole car hops on the beat and rocks a little.
      root.position.y = Math.abs(Math.sin(Math.PI * beat)) * 0.45 * f;
      root.rotation.z = Math.sin(Math.PI * beat) * 0.07 * f;
      root.rotation.x = Math.cos(2 * Math.PI * beat) * 0.035 * f;
      animateDancer(h.dancer!, beat, dt);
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

  /** Electro: arcs jump over the car (hard at first, then now and then), smoke rises, the car shivers. */
  private drawShock(h: Hit): void {
    const car = h.car;
    const b = car.def.body;
    const strong = h.t < ELECTRO_STRONG;
    h.smokePos.copyFrom(car.pose.position);
    h.smokePos.y += b.cabin.roofHeight - car.def.cogHeight;
    if (h.smoke && h.t > h.length - 1.5) h.smoke.emitRate = 0;
    car.visual.root.position.x = strong ? (Math.random() - 0.5) * 0.06 : 0;
    if (this.clock < h.nextArc) return;
    h.nextArc = this.clock + 0.06;
    const m = car.pose.getWorldMatrix();
    const ground = -car.def.cogHeight;
    // A point on the body: side -1/1 picks the left or right half, so each arc spans the car.
    const pt = (side: number) =>
      Vector3.TransformCoordinates(
        new Vector3(side * (0.15 + Math.random() * 0.4) * b.width, ground + 0.3 + Math.random() * (b.cabin.roofHeight - 0.25), (Math.random() - 0.5) * b.length),
        m,
      );
    for (const bolt of h.bolts) {
      if (strong || Math.random() < 0.15) setBolt(bolt, pt(-1), pt(1), 0.35, 0.035);
      else showBolt(bolt, false);
    }
  }

  /** Food: a third of the speed the car would do here (but it keeps moving). */
  private foodCap(car: RaceCar): number {
    return Math.max(7, this.normalSpeed(car) / FOOD_SCALE);
  }

  dispose(): void {
    for (const h of this.hits) this.clearHit(h);
    this.hits.length = 0;
    for (const d of this.disposables.reverse()) d.dispose();
  }
}

const easeOut = (x: number) => 1 - (1 - x) * (1 - x);

/** An elliptic band of flames standing on the road around a car. */
export function fireRing(scene: Scene, mat: ShaderMaterial, a: number, c: number, height: number, y0: number, u0: number): Mesh {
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

// ------------------------------------------------------------------ Lightning

/** A jagged bolt: one thin bright box per segment, with a wide additive glow around it. */
interface Bolt {
  core: Mesh[];
  glow: Mesh[];
}

function makeBolt(scene: Scene, mats: [StandardMaterial, StandardMaterial], segments: number): Bolt {
  const make = (mat: StandardMaterial) =>
    Array.from({ length: segments }, () => {
      const m = MeshBuilder.CreateBox("bolt", { size: 1 }, scene);
      m.material = mat;
      m.isPickable = false;
      m.setEnabled(false);
      return m;
    });
  return { core: make(mats[0]), glow: make(mats[1]) };
}

/** Lays the bolt from `a` to `c`, zigzagging up to `jitter` m off the straight line. */
function setBolt(b: Bolt, a: Vector3, c: Vector3, jitter: number, width: number): void {
  const n = b.core.length;
  const pts = [a];
  for (let i = 1; i < n; i++) {
    const amp = jitter * Math.sin((Math.PI * i) / n) * 2;
    pts.push(Vector3.Lerp(a, c, i / n).addInPlaceFromFloats((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp));
  }
  pts.push(c);
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const len = Math.max(0.01, Vector3.Distance(p0, p1));
    for (const [m, w] of [[b.core[i], width], [b.glow[i], width * 3]] as const) {
      m.setEnabled(true);
      Vector3.CenterToRef(p0, p1, m.position);
      m.scaling.set(w, w, len);
      m.lookAt(p1);
    }
  }
}

function showBolt(b: Bolt, on: boolean): void {
  for (const m of b.core) m.setEnabled(on);
  for (const m of b.glow) m.setEnabled(on);
}

function disposeBolt(b: Bolt): void {
  for (const m of b.core) m.dispose();
  for (const m of b.glow) m.dispose();
}

/** A thin column of grey smoke rising from a shocked car. */
/** Snow for the Snow Cannon's heap: white, a little shine, never fully dark in shade. */
function snowMaterial(scene: Scene): PBRMaterial {
  const m = new PBRMaterial("weaponSnow", scene);
  m.albedoColor = new Color3(0.95, 0.97, 1).toLinearSpace();
  m.metallic = 0;
  m.roughness = 0.8;
  m.emissiveColor = new Color3(0.05, 0.06, 0.09);
  return m;
}

/**
 * A heap of snow w × d (m) and h high, base on y = 0: a lumpy dome that
 * spreads at the bottom, with smaller lumps round its foot and on top.
 */
function snowHeap(scene: Scene, w: number, h: number, d: number, seed: number): Mesh {
  const lumpy = (m: Mesh, k: number, phase: number) => {
    const pos = m.getVerticesData("position")!;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = Math.max(0, pos[i + 1]);
      const z = pos[i + 2];
      const n = 1 + k * (Math.sin(x * 3.1 + phase) * Math.sin(z * 2.7 - phase * 0.7) + 0.6 * Math.sin(x * 6.3 + y * 5.1 + phase * 1.9) * Math.sin(z * 5.7 + phase));
      // Wider at the foot, like snow that slid down.
      const spread = 1 + 0.22 * (1 - y) * (1 - y);
      pos[i] = x * n * spread;
      pos[i + 1] = y * n;
      pos[i + 2] = z * n * spread;
    }
    m.updateVerticesData("position", pos);
  };
  const parts: Mesh[] = [];
  const dome = MeshBuilder.CreateSphere("snowHeap", { diameter: 2, segments: 22, slice: 0.5, updatable: true }, scene);
  lumpy(dome, 0.07, seed);
  dome.scaling.set(w / 2, h, d / 2);
  parts.push(dome);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + seed;
    const top = i >= 7;
    const r = top ? 0.45 + (i % 2) * 0.15 : 0.5 + ((i * 7 + seed) % 5) * 0.08;
    const lump = MeshBuilder.CreateSphere("snowLump", { diameter: 2, segments: 10, slice: 0.5, updatable: true }, scene);
    lumpy(lump, 0.1, seed + i);
    lump.scaling.set(r * 1.3, r * 0.8, r);
    lump.rotation.y = a;
    lump.position.set(top ? Math.cos(a) * w * 0.12 : Math.cos(a) * w * 0.52, top ? h * 0.88 : 0, top ? Math.sin(a) * d * 0.15 : Math.sin(a) * d * 0.52);
    parts.push(lump);
  }
  const heap = Mesh.MergeMeshes(parts, true, true)!;
  heap.name = "snowHeap";
  const pos = heap.getVerticesData("position")!;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, heap.getIndices()!, normals);
  heap.updateVerticesData("normal", normals);
  // Blue-grey where snow is packed low and in the folds, white on top.
  const colors: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const up = Math.min(1, Math.max(0, pos[i + 1] / h));
    const fold = 0.5 + 0.5 * Math.sin(pos[i] * 9.1 + seed) * Math.sin(pos[i + 2] * 7.3 - seed);
    const k = 0.78 + 0.22 * Math.sqrt(up) - 0.05 * fold;
    colors.push(k * 0.93, k * 0.96, k, 1);
  }
  heap.setVerticesData("color", colors);
  return heap;
}

/** Snow falling onto a buried car: emits above it over a w × d area. */
function snowfallSystem(scene: Scene, texture: Texture, emitter: Vector3, scale: number, w: number, d: number): ParticleSystem {
  const ps = new ParticleSystem("snowfall", Math.round(260 * scale) + 30, scene);
  ps.particleTexture = texture;
  ps.emitter = emitter;
  ps.minEmitBox = new Vector3(-w / 2, 0, -d / 2);
  ps.maxEmitBox = new Vector3(w / 2, 0.6, d / 2);
  ps.minSize = 0.12;
  ps.maxSize = 0.32;
  ps.minLifeTime = 1.1;
  ps.maxLifeTime = 1.6;
  ps.emitRate = 0;
  ps.direction1 = new Vector3(-0.4, -1, -0.4);
  ps.direction2 = new Vector3(0.4, -0.6, 0.4);
  ps.minEmitPower = 0.5;
  ps.maxEmitPower = 1.2;
  ps.gravity = new Vector3(0, -2.2, 0);
  ps.color1 = new Color4(1, 1, 1, 0.95);
  ps.color2 = new Color4(0.86, 0.92, 1, 0.9);
  ps.colorDead = new Color4(0.9, 0.95, 1, 0);
  ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  ps.start();
  return ps;
}

function smokeSystem(scene: Scene, texture: Texture, emitter: Vector3, scale: number): ParticleSystem {
  const ps = new ParticleSystem("electroSmoke", Math.round(120 * scale) + 20, scene);
  ps.particleTexture = texture;
  ps.emitter = emitter;
  ps.minEmitBox = new Vector3(-0.4, 0, -0.6);
  ps.maxEmitBox = new Vector3(0.4, 0.1, 0.6);
  ps.addSizeGradient(0, 0.6, 0.9);
  ps.addSizeGradient(1, 2.2, 3.2);
  ps.minLifeTime = 1.6;
  ps.maxLifeTime = 2.8;
  ps.emitRate = 18 * scale;
  ps.direction1 = new Vector3(-0.6, 1, -0.6);
  ps.direction2 = new Vector3(0.6, 1.6, 0.6);
  ps.minEmitPower = 0.6;
  ps.maxEmitPower = 1.2;
  ps.gravity = new Vector3(0, 0.3, 0);
  ps.color1 = new Color4(0.24, 0.24, 0.25, 0.85);
  ps.color2 = new Color4(0.14, 0.14, 0.15, 0.8);
  ps.colorDead = new Color4(0.35, 0.35, 0.36, 0);
  ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  ps.start();
  return ps;
}

// ------------------------------------------------------------------ Dancers

interface DanceMats {
  skin: PBRMaterial;
  pants: PBRMaterial;
  helmet: PBRMaterial;
  visor: PBRMaterial;
  shirts: PBRMaterial[];
}

interface Dancer {
  root: TransformNode;
  hips: TransformNode;
  head: TransformNode;
  armL: TransformNode;
  armR: TransformNode;
  legL: TransformNode;
  legR: TransformNode;
}

/** A blocky driver in a helmet standing on the roof (y: the roof, in car space), facing backwards to the cars behind. */
function buildDancer(scene: Scene, m: DanceMats, shirt: PBRMaterial, parent: TransformNode, y: number): Dancer {
  const node = (name: string, par: TransformNode, x: number, py: number, z = 0) => {
    const n = new TransformNode(name, scene);
    n.parent = par;
    n.position.set(x, py, z);
    return n;
  };
  const part = (mesh: Mesh, mat: PBRMaterial, par: TransformNode, x: number, py: number, z = 0) => {
    mesh.material = mat;
    mesh.parent = par;
    mesh.position.set(x, py, z);
    mesh.isPickable = false;
    return mesh;
  };
  const box = (w: number, h: number, d: number) => MeshBuilder.CreateBox("dancerPart", { width: w, height: h, depth: d }, scene);
  const root = node("dancer", parent, 0, y);
  root.rotation.y = Math.PI;
  root.scaling.setAll(1.15);
  const hips = node("hips", root, 0, 0.5);
  const legL = node("legL", hips, -0.1, 0);
  const legR = node("legR", hips, 0.1, 0);
  for (const leg of [legL, legR]) {
    part(box(0.13, 0.46, 0.14), m.pants, leg, 0, -0.24);
    part(box(0.14, 0.07, 0.22), m.visor, leg, 0, -0.47, 0.04);
  }
  part(box(0.38, 0.44, 0.22), shirt, hips, 0, 0.22);
  const armL = node("armL", hips, -0.25, 0.4);
  const armR = node("armR", hips, 0.25, 0.4);
  for (const arm of [armL, armR]) {
    part(box(0.1, 0.42, 0.1), shirt, arm, 0, -0.2);
    part(MeshBuilder.CreateSphere("hand", { diameter: 0.12, segments: 6 }, scene), m.skin, arm, 0, -0.44);
  }
  const head = node("head", hips, 0, 0.47);
  part(box(0.1, 0.08, 0.1), m.skin, head, 0, 0.02);
  part(MeshBuilder.CreateSphere("helmet", { diameter: 0.34, segments: 10 }, scene), m.helmet, head, 0, 0.2);
  part(box(0.24, 0.1, 0.06), m.visor, head, 0, 0.21, 0.15);
  return { root, hips, head, armL, armR, legL, legR };
}

/**
 * Dance moves on the beat, changing every 4 beats: arms waving up high, the
 * dab (one arm up and out, the face in the other elbow, side swapping every
 * 2 beats), and a disco point with the hips swaying.
 */
function animateDancer(d: Dancer, beat: number, dt: number): void {
  const k = 1 - Math.exp(-dt * 16);
  const move = Math.floor(beat / 4) % 3;
  let aL = -0.25;
  let aR = 0.25;
  let headX = 0;
  let headY = 0;
  let sway = 0;
  if (move === 0) {
    aL = -(2.5 + 0.4 * Math.sin(2 * Math.PI * beat));
    aR = 2.5 + 0.4 * Math.sin(2 * Math.PI * beat + Math.PI);
  } else if (move === 1) {
    const right = Math.floor(beat / 2) % 2 === 0;
    aR = right ? 2.3 : -1.95;
    aL = right ? 1.95 : -2.3;
    headX = 0.5;
    headY = right ? -0.5 : 0.5;
  } else {
    const up = Math.floor(beat) % 2 === 0;
    aR = up ? 2.8 : 0.5;
    aL = up ? -0.5 : -2.8;
    sway = Math.sin(Math.PI * beat) * 0.45;
  }
  d.armL.rotation.z += (aL - d.armL.rotation.z) * k;
  d.armR.rotation.z += (aR - d.armR.rotation.z) * k;
  d.head.rotation.x += (headX - d.head.rotation.x) * k;
  d.head.rotation.y += (headY - d.head.rotation.y) * k;
  d.hips.rotation.y += (sway - d.hips.rotation.y) * k;
  const bounce = Math.sin(Math.PI * beat);
  d.hips.position.y = 0.5 + Math.abs(bounce) * 0.08;
  d.legL.rotation.x = -Math.max(0, bounce) * 0.7;
  d.legR.rotation.x = -Math.max(0, -bounce) * 0.7;
}
