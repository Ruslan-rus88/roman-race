import {
  Color3,
  Color4,
  Constants,
  DynamicTexture,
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
  VertexData,
} from "@babylonjs/core";
import type { QualityPreset } from "../graphics/Quality";
import type { RaceCar } from "./RaceSession";
import { createFireMaterial } from "./Hazards";
import { DANCE_BPS, animateDancer, type Dancer } from "../vehicles/Dancers";
import { lookRotation } from "../core/MathUtil";
import type { TrackSpline } from "../tracks/TrackSpline";

import { SLEEP, WEAPON_RECHARGE, hitsAll, iceCreamTime, rechargeAfter, type WeaponId } from "./WeaponDefs";
import { bedMats, buildBed, drawBed, sleepEnd, type BedMats, type SleepBed } from "./SleepBed";

export { WEAPONS, isWeaponId, hitsAll, type WeaponId } from "./WeaponDefs";

/** How far ahead (m along the track) a target can be */
export const WEAPON_RANGE = 250;
/** How long each weapon holds its target (s) */
const EFFECT_TIME: Record<WeaponId, number> = { fire: 3, wind: 3, food: 10, ice: 3, electro: 20, dabcha: 10, snow: 20, human: 20, backwards: 90, tornado: 12, rocket: 15, icecream: 10, sleep: SLEEP.sleep + SLEEP.burn };
/** Snow: how long the snow keeps falling hard on a buried car, and how long the heap takes to melt away */
const SNOW_FALL = 3;
const SNOW_MELT = 0.8;
/** Electro: arcs crackling over a shocked car, and how long they crackle hard */
const ELECTRO_ARCS = 3;
const ELECTRO_STRONG = 2.5;
/** Food: size and slowdown factor */
const FOOD_SCALE = 3;
const WIND_TURNS = 3;
/** Hu-Changer: how fast a human runs (m/s, about 25 km/h), how far one stride takes them (m) and how tall they are */
const HUMAN_SPEED = 7;
const HUMAN_STRIDE = 2.2;
const HUMAN_SCALE = 1.45;
/** Hu-Changer: how long the change (car into human and back) takes, s */
const HUMAN_MORPH = 0.3;
/** Backwards: how fast the hit car rolls back along the road (m/s: 8 km/h) */
const BACKWARDS_SPEED = 8 / 3.6;
/** Rocket: how long the blast throws the car (s) and how high (m) */
const ROCKET_FLIP = 0.9;
const ROCKET_JUMP = 2.2;
/** Tornado: how high it lifts the car (m) and how many turns it spins it; the river runs from RIVER_IN to RIVER_OUT m past the road's edge */
const TORNADO_LIFT = 6;
const TORNADO_TURNS = 3;
const RIVER_IN = 0.5;
const RIVER_OUT = 10.5;
const RIVER_MID = (RIVER_IN + RIVER_OUT) / 2;
/** Turn Ice Cream: how fast the cone crawls (m/s, about 9 km/h), and how long the change (car into cone and back) takes, s */
const ICE_CREAM_SPEED = 2.5;
const ICE_CREAM_MORPH = 0.35;
/** Turn Ice Cream: how much the scoops sag by the end, and the melted puddle's radius at the start and end (m) */
const ICE_CREAM_SAG = 0.35;
const PUDDLE_START = 0.7;
const PUDDLE_END = 2.4;

interface Shot {
  source: RaceCar;
  target: RaceCar;
  from: Vector3;
  t: number;
  flight: number;
  /** The player's own shot (flies the projectile and trail made in advance), else another player's */
  own: boolean;
  node: TransformNode;
  trail: ParticleSystem;
  trailPos: Vector3;
}

/** Tornado: where the car is carried (up, into the river, along it and back onto the road) and the river drawn beside the road */
interface Toss {
  path: (t: number, pos: Vector3, rot: Quaternion) => void;
  /** Seconds of the lift and of the fall into the water */
  lift: number;
  drop: number;
  river: Mesh;
  /** Where the car hits the water, and whether the splash was drawn */
  splash: Vector3;
  splashed: boolean;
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
  /** Dabcha: the driver dancing on the roof; Hu-Changer: the human running in the car's place */
  dancer: Dancer | null;
  /** Hu-Changer: where the runner is in their stride (radians) */
  stride: number;
  /** Rocket: the blast ring on the road, and which way the car is flipped (1 or -1) */
  ring: Mesh | null;
  side: number;
  toss: Toss | null;
  /** Turn Ice Cream: the scoops (they sag as they melt) and the puddle on the road */
  melt: { scoops: TransformNode; puddle: Mesh } | null;
  /** Sleep: the bed, and whether it burns yet */
  bed: SleepBed | null;
  burning: boolean;
}

/** Turn Ice Cream: waffle cone, strawberry, vanilla and chocolate scoops, the cherry on top */
interface IceCreamMats {
  waffle: PBRMaterial;
  pink: PBRMaterial;
  cream: PBRMaterial;
  choc: PBRMaterial;
  cherry: PBRMaterial;
}

/**
 * The player's weapon: charges for 10 seconds (see rechargeAfter), then throws a
 * projectile at the next car ahead. On arrival the target is held, spun or
 * slowed (through Vehicle.stun / speedCap) and an effect is drawn around it.
 * Only the kind picked for the race is built.
 */
export class Weapons {
  /** 0..1, ready at 1 */
  charge = 0;
  /** Seconds the charge takes now */
  private chargeTime = WEAPON_RECHARGE;
  private readonly shots: Shot[] = [];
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
  /** Backwards: the glow of the rewind signs */
  private rewindMat: StandardMaterial | null = null;
  /** Rocket: it rolls round its own axis while the projectile faces where it flies; its exhaust flame flickers */
  private rocketSpin: TransformNode | null = null;
  private rocketFlame: TransformNode | null = null;
  /** Rocket: the glow of the blast ring */
  private blastMat: StandardMaterial | null = null;
  /** Tornado: the river water */
  private waterMat: StandardMaterial | null = null;
  private iceCreamMats: IceCreamMats | null = null;
  private bedMats: BedMats | null = null;
  /** Turn Ice Cream: how many cars race (the thrower's place in the field sets how long it lasts) */
  fieldSize: () => number = () => 0;
  private readonly particleScale: number;
  private readonly trailLook: { c1: Color4; c2: Color4; dead: Color4; additive: boolean; scale: number };
  /** The target was hit (effect starts) / the effect ended (not called for Dabcha: see onDance) */
  onHit: (car: RaceCar) => void = () => undefined;
  onEnd: (car: RaceCar) => void = () => undefined;
  /** Sleep: the bed the car sleeps in catches fire */
  onBurn: (car: RaceCar) => void = () => undefined;
  /** Dabcha: the dance starts / ends */
  onDance: (on: boolean) => void = () => undefined;
  /** The hit car and the car that threw the weapon */
  onHitBy: (car: RaceCar, source: RaceCar) => void = () => undefined;
  /** Speed a car would normally drive at its place on the track (m/s): food divides it by 3 */
  normalSpeed: (car: RaceCar) => number = (car) => car.def.stats.topSpeedKmh / 3.6;
  /** Tornado: the road, to find the river beside it (set by the race) */
  road: { spline: TrackSpline; runoff: number; heightAt: (x: number, z: number) => number; floor: number; overRoad: number } | null = null;

  constructor(
    readonly scene: Scene,
    readonly kind: WeaponId,
    quality: QualityPreset,
    private readonly particleTexture: Texture,
    /** How long a hit holds its car (s): the weapon's own time when not given (online races are shorter) */
    private readonly effectTime?: number,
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
      // Magic sparkles: violet and pink, fading to white.
      human: [new Color4(0.75, 0.45, 1, 1), new Color4(1, 0.5, 0.9, 0.9), new Color4(1, 1, 1, 0)],
      // Rewind: bright cyan to blue.
      backwards: [new Color4(0.45, 1, 1, 1), new Color4(0.2, 0.6, 1, 0.9), new Color4(0.3, 0.6, 1, 0)],
      // Powder snow, a little blue in the shade.
      snow: [new Color4(1, 1, 1, 0.95), new Color4(0.82, 0.9, 1, 0.85), new Color4(0.9, 0.95, 1, 0)],
      // Flame and fire: yellow-white, orange, dark red.
      rocket: [new Color4(1, 0.85, 0.45, 1), new Color4(1, 0.4, 0.05, 0.95), new Color4(0.25, 0.06, 0, 0)],
      // Storm cloud grey.
      tornado: [new Color4(0.5, 0.53, 0.58, 0.75), new Color4(0.3, 0.32, 0.36, 0.6), new Color4(0.45, 0.5, 0.55, 0)],
      // Strawberry and vanilla sprinkles.
      icecream: [new Color4(1, 0.6, 0.8, 1), new Color4(1, 0.96, 0.85, 0.9), new Color4(1, 1, 1, 0)],
      // Feathers out of the pillow.
      sleep: [new Color4(1, 1, 1, 0.95), new Color4(0.8, 0.86, 1, 0.9), new Color4(1, 1, 1, 0)],
    };
    const [c1, c2, dead] = colors[kind];
    const additive = kind === "fire" || kind === "ice" || kind === "electro" || kind === "human" || kind === "backwards" || kind === "rocket";
    // (Tornado: the burst is the splash in the river.)
    const burstColors: [Color4, Color4, Color4] =
      kind === "tornado" ? [new Color4(0.85, 0.95, 1, 0.9), new Color4(0.45, 0.7, 0.95, 0.8), new Color4(0.7, 0.85, 1, 0)] : colors[kind];
    const burstAdditive = additive;
    const scale = Math.max(0.3, quality.particles);

    // Trail behind the projectile.
    this.trailLook = { c1, c2, dead, additive, scale };
    this.trail = own(this.makeTrail(this.trailPos));

    // Burst on impact (and when the ice breaks).
    const b = own(new ParticleSystem("weaponBurst", Math.round(500 * scale) + 60, scene));
    b.particleTexture = particleTexture;
    b.emitter = this.burstPos;
    b.minEmitBox = new Vector3(-1, 0, -1.6);
    b.maxEmitBox = new Vector3(1, 1.2, 1.6);
    b.minSize = kind === "ice" ? 0.08 : kind === "snow" ? 0.3 : kind === "rocket" ? 0.4 : kind === "tornado" ? 0.25 : 0.15;
    b.maxSize = kind === "ice" ? 0.22 : kind === "snow" ? 1.0 : kind === "rocket" ? 1.5 : kind === "tornado" ? 0.8 : 0.5;
    b.minLifeTime = 0.4;
    b.maxLifeTime = 1.1;
    b.minEmitPower = 3;
    b.maxEmitPower = 9;
    b.direction1 = new Vector3(-1, 0.6, -1);
    b.direction2 = new Vector3(1, 2, 1);
    if (kind === "rocket") {
      // A big fireball: fast and far.
      b.minEmitPower = 5;
      b.maxEmitPower = 15;
      b.direction1 = new Vector3(-1, 0.3, -1);
      b.direction2 = new Vector3(1, 2.4, 1);
    }
    b.gravity = new Vector3(0, kind === "fire" || kind === "rocket" ? 2 : kind === "wind" || kind === "human" || kind === "backwards" ? 0 : kind === "snow" ? -5 : kind === "sleep" ? -3 : -12, 0);
    [b.color1, b.color2, b.colorDead] = burstColors;
    b.blendMode = burstAdditive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    b.emitRate = 0;
    b.manualEmitCount = 0;
    b.start();
    this.burst = b;
  }

  /** A trail of particles behind a projectile, emitted at `emitter` (started, emitting nothing until a shot flies). */
  private makeTrail(emitter: Vector3): ParticleSystem {
    const { c1, c2, dead, additive, scale } = this.trailLook;
    const kind = this.kind;
    const tr = new ParticleSystem("weaponTrail", Math.round(260 * scale) + 40, this.scene);
    tr.particleTexture = this.particleTexture;
    tr.emitter = emitter;
    tr.minEmitBox = new Vector3(-0.2, -0.2, -0.2);
    tr.maxEmitBox = new Vector3(0.2, 0.2, 0.2);
    tr.minSize = kind === "wind" || kind === "tornado" ? 0.5 : 0.25;
    tr.maxSize = kind === "wind" || kind === "tornado" ? 1.1 : 0.7;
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
    return tr;
  }

  get ready(): boolean {
    return this.charge >= 1;
  }

  /** The player's own shot is still flying */
  get busy(): boolean {
    return this.shots.some((s) => s.own);
  }

  recharge(dt: number): void {
    this.charge = Math.min(1, this.charge + dt / this.chargeTime);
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

  /** Every car still racing ahead of `from` (further along the race): online Dabcha's dancers. */
  static carsAhead(from: RaceCar, cars: RaceCar[]): RaceCar[] {
    return cars.filter((c) => c !== from && !c.eliminated && !c.finished && c.state.progress > from.state.progress);
  }

  /** The leader of the race, if it is ahead of `from` (the car furthest along of those still racing): online Fire's target, at any distance. */
  static leaderAhead(from: RaceCar, cars: RaceCar[]): RaceCar | null {
    let best: RaceCar | null = null;
    for (const c of Weapons.carsAhead(from, cars)) if (!best || c.state.progress > best.state.progress) best = c;
    return best;
  }

  /** Throws the player's weapon from `from` at `target`. */
  fire(from: RaceCar, target: RaceCar): void {
    this.launch(from, target, true);
    this.charge = 0;
    this.chargeTime = rechargeAfter(this.kind, this.effectTime !== undefined);
  }

  /** Another player threw their weapon (online): it flies the same, and the player's own charge is untouched. */
  fireFrom(from: RaceCar, target: RaceCar): void {
    this.launch(from, target, false);
  }

  private launch(from: RaceCar, target: RaceCar, own: boolean): void {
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
      this.kind === "rocket" ? Math.min(0.9, Math.max(0.3, dist / 120)) : this.kind === "electro" ? Math.min(0.55, Math.max(0.2, dist / 160)) : this.kind === "snow" ? Math.min(1.1, Math.max(0.45, dist / 80)) : Math.min(1.3, Math.max(0.45, dist / 75));
    // The player's shot flies the projectile made in advance; others get a copy of it.
    const node = own ? this.projectile : this.projectile.clone(`weapon_${this.kind}_${from.id}`, null)!;
    const trailPos = own ? this.trailPos : new Vector3();
    const trail = own ? this.trail : this.makeTrail(trailPos);
    this.shots.push({ source: from, target, from: start, t: 0, flight, own, node, trail, trailPos });
    node.position.copyFrom(start);
    if (this.kind === "snow" || this.kind === "rocket") node.lookAt(target.pose.position);
    node.setEnabled(true);
    trailPos.copyFrom(start);
    trail.emitRate = this.kind === "wind" || this.kind === "tornado" ? 90 : this.kind === "electro" ? 220 : this.kind === "snow" ? 200 : this.kind === "rocket" ? 300 : 160;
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
    // The river flows the way the race goes.
    if (this.waterMat?.diffuseTexture) (this.waterMat.diffuseTexture as Texture).vOffset = -(this.clock * 0.3) % 1;
    for (let i = this.shots.length - 1; i >= 0; i--) if (this.updateShot(this.shots[i], dt)) this.shots.splice(i, 1);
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

  /** Moves a shot on; true when it has landed (and is done). */
  private updateShot(s: Shot, dt: number): boolean {
    const proj = s.node;
    s.t += dt;
    const e = Math.min(1, s.t / s.flight);
    const to = s.target.pose.position.add(new Vector3(0, 0.6, 0));
    const arc = this.kind === "food" ? 4 : this.kind === "snow" ? 0.8 : this.kind === "rocket" ? 0.6 : 1.4;
    const pos = Vector3.Lerp(s.from, to, e);
    pos.y += Math.sin(Math.PI * e) * (this.kind === "electro" ? 0.4 : arc);
    // The snowflake (and the rocket) faces where it flies (towards the target) and spins in its plane.
    const aimed = this.kind === "snow" || this.kind === "rocket";
    if (aimed && Vector3.DistanceSquared(pos, proj.position) > 1e-6) proj.lookAt(pos.scale(2).subtractInPlace(proj.position));
    if (this.flake && s.own) this.flake.rotation.z += dt * 9;
    if (this.rocketSpin && s.own) this.rocketSpin.rotation.z += dt * 10;
    if (this.rocketFlame && s.own) this.rocketFlame.scaling.set(0.85 + Math.random() * 0.3, 0.85 + Math.random() * 0.3, 0.7 + Math.random() * 0.6);
    proj.position.copyFrom(pos);
    s.trailPos.copyFrom(pos);
    if (this.shotBolt && s.own) {
      const src = s.source.pose;
      const a = src.position.add(src.forward.scale(s.source.def.body.length / 2)).addInPlaceFromFloats(0, 0.6, 0);
      setBolt(this.shotBolt, a, pos, 0.25 + Vector3.Distance(a, pos) * 0.04, 0.05);
    }
    // Spin / tumble in flight.
    const r = proj.rotation;
    if (this.kind === "food") {
      r.x += dt * 7;
      r.z += dt * 4;
    } else if (!aimed) r.y += dt * (this.kind === "wind" || this.kind === "tornado" ? 14 : 6);
    if (e < 1) return false;
    if (s.own) {
      proj.setEnabled(false);
      s.trail.emitRate = 0;
      if (this.shotBolt) showBolt(this.shotBolt, false);
    } else {
      proj.dispose(false, false);
      // Let the last of the trail fade.
      s.trail.disposeOnStop = true;
      s.trail.stop();
    }
    if (!s.target.eliminated) this.hit(s.target, s.source);
    return true;
  }

  private hit(car: RaceCar, source?: RaceCar): void {
    // Turn Ice Cream lasts longer the further back the thrower is.
    const length = this.effectTime ?? (this.kind === "icecream" && source ? iceCreamTime(source.position, this.fieldSize()) : EFFECT_TIME[this.kind]);
    // A car hit again while still under the same effect just gets more time.
    const old = this.hits.find((h) => h.car === car);
    // (Not a tornado: the car is already on its way to the river.)
    if (old && this.kind !== "tornado") {
      old.t = Math.min(old.t, 0.3);
      old.length = length;
      old.burning = false;
    }
    const v = car.vehicle;
    // Another player's car is held by that player's own game: here it only gets the look.
    if (car.remote) {
      /* nothing to hold */
    } else if (this.kind === "wind") v.stun(length, WIND_TURNS);
    else if (this.kind === "tornado") {
      // Carried (see buildHit); with no road known it just spins in place.
      if (!this.road) v.stun(length, WIND_TURNS);
    }
    else if (this.kind === "backwards") v.roll(length, BACKWARDS_SPEED);
    else if (this.kind === "human") {
      v.speedCap = HUMAN_SPEED;
      v.throttleScale = 0.35;
    } else if (this.kind === "icecream") {
      v.speedCap = ICE_CREAM_SPEED;
      v.throttleScale = 0.25;
    } else if (this.kind !== "food") v.stun(length);
    else {
      v.speedCap = this.foodCap(car);
      v.throttleScale = 1 / FOOD_SCALE;
    }
    if (!hitsAll(this.kind)) {
      this.burstPos.copyFrom(car.pose.position);
      this.burst.manualEmitCount = this.kind === "wind" ? 120 : this.kind === "snow" ? 420 : this.kind === "human" ? 300 : this.kind === "rocket" ? 520 : this.kind === "tornado" ? 40 : 180;
      this.onHit(car);
      if (source) this.onHitBy(car, source);
    }
    if (old) return;
    const h: Hit = { car, t: 0, length, node: null, layers: [], bolts: [], smoke: null, smokePos: new Vector3(), nextArc: 0, dancer: null, stride: 0, ring: null, side: car.id.charCodeAt(car.id.length - 1) % 2 ? 1 : -1, toss: null, melt: null, bed: null, burning: false };
    this.buildHit(h);
    this.hits.push(h);
  }

  private endHit(h: Hit): void {
    const car = h.car;
    if (this.kind === "ice" || this.kind === "snow" || this.kind === "human" || this.kind === "icecream") {
      // The ice breaks / the heap falls apart / a puff of magic as the human (or the ice cream) turns back into a car.
      this.burstPos.copyFrom(car.pose.position);
      this.burst.manualEmitCount = this.kind === "snow" ? 260 : this.kind === "human" || this.kind === "icecream" ? 300 : 220;
    }
    this.clearHit(h);
    if (!hitsAll(this.kind)) this.onEnd(car);
    else if (this.hits.every((x) => x === h)) this.onDance(false);
  }

  /** Removes what a hit drew and puts the car back as it was (when not `disposing`: the race is over). */
  private clearHit(h: Hit, disposing = false): void {
    const root = h.car.visual.root;
    if (h.toss) {
      h.toss.river.dispose();
      // Put down where the path ends (the physics may not have got there yet).
      if (!disposing && !h.car.remote) h.car.vehicle.endCarry();
    }
    // The hold ends with the effect (physics and frames can drift apart a little).
    if (this.kind !== "food" && this.kind !== "human" && this.kind !== "icecream" && this.kind !== "backwards") h.car.vehicle.stunTime = 0;
    if (this.kind === "backwards") h.car.vehicle.rollTime = 0;
    if (this.kind === "human" || this.kind === "icecream") {
      h.car.vehicle.speedCap = Infinity;
      h.car.vehicle.throttleScale = 1;
      root.scaling.setAll(1);
      root.setEnabled(true);
    }
    if (this.kind === "food") {
      h.car.vehicle.speedCap = Infinity;
      h.car.vehicle.throttleScale = 1;
      root.scaling.setAll(1);
    }
    if (this.kind === "sleep") root.scaling.setAll(1);
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    h.node?.dispose(false, false);
    h.ring?.dispose();
    h.ring = null;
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
      case "rocket": {
        // A white rocket with a red nose and fins, facing +z (lookAt points it
        // at the target); the child rolls it round its axis.
        const spin = own(new TransformNode("rocketSpin", scene));
        spin.parent = root;
        this.rocketSpin = spin;
        const white = flat("rocketBody", new Color3(0.93, 0.93, 0.9), 0.35);
        const red = flat("rocketRed", new Color3(0.88, 0.1, 0.07), 0.4);
        const dark = flat("rocketNozzle", new Color3(0.15, 0.15, 0.16), 0.5);
        const put = (m: Mesh, mat: StandardMaterial | PBRMaterial, z: number, parent: TransformNode = spin) => {
          add(m, mat).parent = parent;
          m.rotation.x = Math.PI / 2;
          m.position.z = z;
          return m;
        };
        put(MeshBuilder.CreateCylinder("rocketTube", { diameter: 0.3, height: 1.2, tessellation: 16 }, scene), white, 0);
        put(MeshBuilder.CreateCylinder("rocketNose", { diameterTop: 0, diameterBottom: 0.3, height: 0.45, tessellation: 16 }, scene), red, 0.825);
        put(MeshBuilder.CreateCylinder("rocketBand", { diameter: 0.32, height: 0.12, tessellation: 16 }, scene), red, 0.3);
        put(MeshBuilder.CreateCylinder("rocketNozzle", { diameterTop: 0.22, diameterBottom: 0.27, height: 0.16, tessellation: 14 }, scene), dark, -0.68);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          const fin = add(MeshBuilder.CreateBox("rocketFin", { width: 0.03, height: 0.34, depth: 0.38 }, scene), red);
          fin.parent = spin;
          fin.position.set(Math.cos(a) * 0.27, Math.sin(a) * 0.27, -0.42);
          fin.rotation.z = a - Math.PI / 2;
        }
        // The exhaust flame, pointing back (it flickers in flight).
        const flame = own(new TransformNode("rocketFlame", scene));
        flame.parent = spin;
        flame.position.z = -0.76;
        this.rocketFlame = flame;
        const outer = glow("rocketFlameOuter", new Color3(1, 0.45, 0.08));
        const inner = glow("rocketFlameInner", new Color3(1, 0.9, 0.55));
        for (const m of [outer, inner]) {
          m.alphaMode = Constants.ALPHA_ADD;
          m.disableDepthWrite = true;
          m.alpha = 0.9;
        }
        put(MeshBuilder.CreateCylinder("rocketFlameOuter", { diameterTop: 0.26, diameterBottom: 0, height: 1.1, tessellation: 12 }, scene), outer, -0.55, flame);
        put(MeshBuilder.CreateCylinder("rocketFlameInner", { diameterTop: 0.15, diameterBottom: 0, height: 0.6, tessellation: 12 }, scene), inner, -0.3, flame);
        root.scaling.setAll(1.3);
        // The wreck burns, and the blast ring on the road.
        this.fireMat = own(createFireMaterial(scene, quality.tier, "weaponFire"));
        const blast = (this.blastMat = glow("rocketBlast", new Color3(1, 0.55, 0.15)));
        blast.alphaMode = Constants.ALPHA_ADD;
        blast.disableDepthWrite = true;
        blast.alpha = 0.9;
        break;
      }
      case "tornado": {
        // A small dark storm funnel, spinning fast.
        this.windMat = own(windMaterial(scene, new Color3(0.4, 0.43, 0.48)));
        add(tornadoMesh(scene, 0.2, 1.1, 2.2), this.windMat).position.y = -1;
        const inner = add(tornadoMesh(scene, 0.1, 0.6, 1.8), this.windMat);
        inner.position.y = -0.9;
        inner.rotation.y = 1.7;
        this.waterMat = own(waterMaterial(scene));
        break;
      }
      case "backwards": {
        // A glowing rewind sign ⏪, always facing the camera, round a bright core.
        this.rewindMat = own(rewindMaterial(scene));
        rewindSign(scene, this.rewindMat, root, 1.2);
        add(MeshBuilder.CreateSphere("rewindCore", { diameter: 0.35, segments: 8 }, scene), glow("rewindCore", new Color3(0.85, 1, 1)));
        break;
      }
      case "human": {
        add(MeshBuilder.CreateSphere("magicCore", { diameter: 0.4, segments: 10 }, scene), glow("magicCore", new Color3(1, 0.9, 1)));
        const shell = add(MeshBuilder.CreateSphere("magicShell", { diameter: 1.1, segments: 12 }, scene), glow("magicShell", new Color3(0.7, 0.35, 1)));
        (shell.material as StandardMaterial).alpha = 0.4;
        // Four star points, spinning with the projectile.
        const star = glow("magicStar", new Color3(1, 0.75, 1));
        for (let i = 0; i < 4; i++) {
          const p = add(MeshBuilder.CreateBox("magicRay", { width: 0.08, height: 1.5, depth: 0.08 }, scene), star);
          p.rotation.z = (i * Math.PI) / 4;
        }
        this.danceMats = humanMats(flat);
        break;
      }
      case "icecream": {
        // A little cone with two scoops and a cherry, tumbling through the air.
        const m = (this.iceCreamMats = {
          waffle: flat("icWaffle", new Color3(0.86, 0.6, 0.3), 0.85),
          pink: flat("icPink", new Color3(1, 0.55, 0.72), 0.45),
          cream: flat("icCream", new Color3(1, 0.95, 0.82), 0.45),
          choc: flat("icChoc", new Color3(0.42, 0.24, 0.12), 0.45),
          cherry: flat("icCherry", new Color3(0.85, 0.05, 0.1), 0.25),
        });
        const cone = add(MeshBuilder.CreateCylinder("icCone", { diameterTop: 0.5, diameterBottom: 0.02, height: 0.8, tessellation: 14 }, scene), m.waffle);
        cone.position.y = -0.2;
        add(MeshBuilder.CreateSphere("icScoop1", { diameter: 0.55, segments: 10 }, scene), m.pink).position.y = 0.25;
        add(MeshBuilder.CreateSphere("icScoop2", { diameter: 0.45, segments: 10 }, scene), m.cream).position.y = 0.6;
        add(MeshBuilder.CreateSphere("icCherry", { diameter: 0.14, segments: 8 }, scene), m.cherry).position.y = 0.86;
        break;
      }
      case "sleep": {
        // A flying pillow; the fire is for the bed later.
        const m = (this.bedMats = bedMats(scene, flat, own));
        const pillow = add(MeshBuilder.CreateSphere("sleepPillow", { diameter: 1, segments: 12 }, scene), m.sheet);
        pillow.scaling.set(1.15, 0.42, 0.8);
        const band = add(MeshBuilder.CreateTorus("sleepPillowBand", { diameter: 0.86, thickness: 0.07, tessellation: 20 }, scene), m.cap);
        band.scaling.set(1.15, 1, 0.8);
        this.fireMat = own(createFireMaterial(scene, quality.tier, "weaponFire"));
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
      // On the roof; in a car without one, among the seats.
      const stage = b.cabin.open ? Math.max(...b.top.map((p) => p[1])) : b.cabin.roofHeight;
      h.dancer = buildDancer(scene, m, shirt, car.visual.root, ground + stage - 0.02);
      return;
    }
    if (this.kind === "rocket") {
      // Flames burning on the wreck (on the car itself, so they go up and over with it).
      const node = new TransformNode(`weaponHit_${car.id}`, scene);
      h.node = node;
      node.parent = car.visual.root;
      node.position.y = ground;
      const top = (t: number) => {
        const p = b.top;
        for (let i = 1; i < p.length; i++) if (t <= p[i][0]) return p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * (t - p[i - 1][0])) / (p[i][0] - p[i - 1][0]);
        return p[p.length - 1][1];
      };
      const spots: [number, number, number, number][] = [
        [0, b.cabin.roofHeight - 0.08, b.length * ((b.cabin.roofStart + b.cabin.roofEnd) / 2 - 0.5), 0.3],
        [b.width * 0.12, top(0.88) - 0.05, b.length * 0.38, 0.26],
        [-b.width * 0.2, top(0.1) - 0.05, -b.length * 0.4, 0.22],
      ];
      spots.forEach(([x, y, z, r], i) => {
        const m = fireRing(scene, this.fireMat!, r, r * 0.85, 0.8 + r * 2, 0, i * 2.3);
        m.position.set(x, y, z);
        m.parent = node;
        m.isPickable = false;
        m.scaling.y = 0.01;
        h.layers.push(m);
      });
      // A ring of fire racing out over the road from the blast.
      const ring = MeshBuilder.CreateTorus(`rocketBlast_${car.id}`, { diameter: 2, thickness: 0.3, tessellation: 32 }, scene);
      ring.material = this.blastMat;
      ring.parent = car.pose;
      ring.position.y = ground + 0.15;
      ring.isPickable = false;
      h.ring = ring;
      h.smoke = smokeSystem(scene, this.particleTexture, h.smokePos, this.particleScale * 1.6);
      return;
    }
    if (this.kind === "tornado") {
      // A big storm funnel round the car (not parented: it keeps its own spin
      // and stays upright while the car tumbles inside).
      const node = new TransformNode(`weaponHit_${car.id}`, scene);
      h.node = node;
      for (let i = 0; i < 3; i++) {
        const m = tornadoMesh(scene, 1.2 + i * 0.4, 4.2 + i * 0.8, 11 - i * 1.5);
        m.material = this.windMat;
        m.rotation.y = i * 2.1;
        m.parent = node;
        h.layers.push(m);
      }
      node.position.copyFrom(car.pose.position);
      node.position.y += ground;
      node.scaling.setAll(0.01);
      if (this.road) {
        h.toss = this.planToss(car, h.length);
        // Another player's car is carried by their own game: here it only gets the look.
        if (!car.remote) car.vehicle.carry(h.length, h.toss.path);
      }
      return;
    }
    if (this.kind === "backwards") {
      // A rewind sign floating over the roof, its arrows pointing back.
      const node = new TransformNode(`weaponHit_${car.id}`, scene);
      h.node = node;
      node.parent = car.pose;
      node.position.y = ground + b.cabin.roofHeight + 0.9;
      h.layers.push(rewindSign(scene, this.rewindMat!, node, 1.8));
      node.scaling.setAll(0.01);
      return;
    }
    if (this.kind === "human") {
      // On the road where the car was, facing the way the car drives, in a shirt the car's colour.
      const m = this.danceMats!;
      const shirt = new PBRMaterial(`humanShirt_${car.id}`, scene);
      shirt.albedoColor = Color3.FromHexString(car.visual.paint.slice(0, 7)).toLinearSpace();
      shirt.metallic = 0;
      shirt.roughness = 0.7;
      const d = (h.dancer = buildDancer(scene, m, shirt, car.pose, ground));
      d.root.rotation.y = 0;
      d.root.scaling.setAll(0.01);
      d.root.onDisposeObservable.add(() => shirt.dispose());
      return;
    }
    if (this.kind === "icecream") {
      this.buildIceCream(h);
      return;
    }
    if (this.kind === "sleep") {
      const node = new TransformNode(`weaponHit_${car.id}`, scene);
      h.node = node;
      node.parent = car.pose;
      node.position.y = ground;
      h.bed = buildBed(scene, this.bedMats!, car.def, node);
      // Flames round the bed and on the blanket, lit when the sleep is over.
      const a = b.length / 2 + 0.9;
      const c = b.width / 2 + 0.7;
      for (const [x, z, height, y, u] of [[c, a, 2.4, -0.1, 0], [c * 0.5, a * 0.6, 1.9, b.cabin.roofHeight * 0.7, 4.1]]) {
        const m = fireRing(scene, this.fireMat!, z, x, height, y, u);
        m.parent = node;
        m.isPickable = false;
        m.setEnabled(false);
        h.layers.push(m);
      }
      drawBed(h.bed, car.def, car.visual.root, 0, 0, 0.01);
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
    if (this.kind === "human") {
      this.drawHuman(h, dt);
      return;
    }
    if (this.kind === "icecream") {
      this.drawIceCream(h);
      return;
    }
    if (this.kind === "rocket") {
      this.drawWreck(h);
      return;
    }
    if (this.kind === "sleep") {
      this.drawSleep(h, k);
      return;
    }
    if (this.kind === "tornado") {
      this.drawTornado(h, dt, k);
      return;
    }
    if (this.kind === "backwards") {
      // The sign bobs and pulses over the car.
      const node = h.node!;
      node.scaling.setAll(k * (1 + Math.sin(h.t * 6) * 0.06));
      node.position.y = -car.def.cogHeight + car.def.body.cabin.roofHeight + 1.1 + Math.sin(h.t * 3) * 0.12;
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

  /**
   * Rocket: the blast throws the car up and rolls it right over, then it lies
   * there tilted, burning and smoking, until it is put right at the end.
   */
  private drawWreck(h: Hit): void {
    const car = h.car;
    const root = car.visual.root;
    const u = Math.min(1, h.t / ROCKET_FLIP);
    const end = Math.max(0, Math.min(1, (h.length - h.t) / 0.4));
    root.position.y = 4 * ROCKET_JUMP * u * (1 - u);
    // One whole roll (and the tilt it lands with), the nose kicked up in the air.
    root.rotation.z = u < 1 ? h.side * (Math.PI * 2 * easeInOut(u) + 0.14 * u) : h.side * 0.14 * end;
    root.rotation.x = u < 1 ? -0.35 * Math.sin(Math.PI * u) : -0.04 * end;
    // The flames catch after the blast and die down at the end.
    const k = Math.max(0.01, Math.min(1, (h.t - 0.15) / 0.4, (h.length - h.t) / 0.5));
    for (const m of h.layers) m.scaling.y = k;
    if (h.ring) {
      const rt = h.t / 0.55;
      if (rt >= 1) {
        h.ring.dispose();
        h.ring = null;
      } else {
        h.ring.scaling.set(1 + rt * 8, 1 + rt * 2, 1 + rt * 8);
        h.ring.visibility = 1 - rt;
      }
    }
    h.smokePos.copyFrom(car.pose.position);
    h.smokePos.y += car.def.body.cabin.roofHeight - car.def.cogHeight;
    if (h.smoke) h.smoke.emitRate = h.t > h.length - 1.2 ? 0 : 30 * this.particleScale;
  }

  /**
   * Tornado: plans the toss. The river is on the side of the road whose ground
   * is nearest the road's height (worked out from the track alone, so every
   * game in an online race puts it on the same side). The car goes up in the
   * funnel, spinning, falls into the river, floats along it to the near bank
   * and hops back onto the road.
   */
  private planToss(car: RaceCar, length: number): Toss {
    const { spline, runoff, floor, overRoad } = this.road!;
    /** The ground (or the sea or lava over it) */
    const heightAt = (x: number, z: number) => Math.max(this.road!.heightAt(x, z), floor);
    const p = car.pose.position;
    const near = spline.nearest(p.x, p.y, p.z, car.state.trackIndex);
    const step = spline.length / spline.count;
    const ahead = (m: number) => near.index + Math.round(m / step);
    const edge = (j: number) => spline.sample(j).width / 2 + runoff;
    /** A point lat m right of the centre line at sample j (level, at the road's height) */
    const at = (j: number, lat: number) => {
      const s = spline.sample(j);
      const r = Math.hypot(s.right.x, s.right.z) || 1;
      return new Vector3(s.pos.x + (s.right.x / r) * lat, s.pos.y, s.pos.z + (s.right.z / r) * lat);
    };
    let side = 1;
    let bestErr = Infinity;
    for (const sd of [1, -1]) {
      let err = 0;
      for (let m = -15; m <= 35; m += 5) {
        const j = ahead(m);
        const q = at(j, sd * (edge(j) + RIVER_MID));
        err += Math.abs(heightAt(q.x, q.z) - q.y);
      }
      if (err < bestErr - 0.5) {
        side = sd;
        bestErr = err;
      }
    }
    // The water: just over the ground there (the highest of three points across,
    // so the ground never pokes through), or a little under the road where the
    // ground is far above or below it.
    const j0 = ahead(-15);
    const n = ahead(35) - j0 + 1;
    const raw: number[] = [];
    for (let k = 0; k < n; k++) {
      const j = j0 + k;
      const roadY = spline.sample(j).pos.y;
      let g = -Infinity;
      for (const l of [RIVER_IN, RIVER_MID, RIVER_OUT]) {
        const q = at(j, side * (edge(j) + l));
        g = Math.max(g, heightAt(q.x, q.z));
      }
      raw.push(Math.max(Math.abs(g - roadY) < 3 ? g + 0.15 : roadY - 0.4, roadY + overRoad));
    }
    const near2 = (arr: number[], k: number, f: (a: number, b: number) => number, init: number) => {
      let v = init;
      for (let d = -2; d <= 2; d++) if (k + d >= 0 && k + d < n) v = f(v, arr[k + d]);
      return v;
    };
    const high = raw.map((_, k) => near2(raw, k, Math.max, -Infinity));
    const water = high.map((_, k) => near2(high, k, (a, b) => a + b, 0) / near2(high, k, (a) => a + 1, 0));

    // The river: a ribbon of water along the road, narrowing at both ends.
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k < n; k++) {
      const j = j0 + k;
      const taper = Math.max(0, Math.min(1, k / (n * 0.15), (n - 1 - k) / (n * 0.15)));
      const hw = (RIVER_MID - RIVER_IN) * (0.1 + 0.9 * Math.sqrt(taper));
      for (const l of [RIVER_MID - hw, RIVER_MID + hw]) {
        const q = at(j, side * (edge(j) + l));
        pos.push(q.x, water[k], q.z);
      }
      uv.push(0, (k * step) / 6, 1, (k * step) / 6);
      if (k < n - 1) idx.push(k * 2, k * 2 + 2, k * 2 + 1, k * 2 + 1, k * 2 + 2, k * 2 + 3);
    }
    const vd = new VertexData();
    vd.positions = pos;
    vd.uvs = uv;
    vd.indices = idx;
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    vd.normals = normals;
    const river = new Mesh(`tornadoRiver_${car.id}`, this.scene);
    vd.applyToMesh(river);
    river.material = this.waterMat;
    river.isPickable = false;
    river.visibility = 0;

    // The path.
    const cog = car.def.cogHeight;
    const kOf = (m: number) => Math.max(0, Math.min(n - 1, ahead(m) - j0));
    const kR = kOf(4);
    const kB = kOf(16);
    const jR = j0 + kR;
    const jB = j0 + kB;
    const start = p.clone();
    const rot0 = (car.pose.rotationQuaternion ?? Quaternion.Identity()).clone();
    // In the river (sitting low in the water), and where it climbs out at the near bank.
    const inRiver = at(jR, side * (edge(jR) + RIVER_MID));
    inRiver.y = water[kR] + cog - 0.35;
    const splash = inRiver.clone();
    splash.y = water[kR];
    const top = inRiver.clone();
    top.y = Math.max(start.y, inRiver.y) + TORNADO_LIFT;
    const bank = at(jB, side * (edge(jB) + RIVER_IN + 1.7));
    bank.y = water[kB] + cog - 0.35;
    // Back on the road, near its edge, facing the way the race goes.
    const sB = spline.sample(jB);
    const lat = side * Math.max(0, sB.width / 2 - 1.6);
    const end = new Vector3(sB.pos.x + sB.right.x * lat, sB.pos.y + sB.right.y * lat + cog + 0.15, sB.pos.z + sB.right.z * lat);
    const tR = spline.sample(jR).tangent;
    const rotWater = lookRotation(new Vector3(tR.x, 0, tR.z).normalize(), Vector3.Up());
    const rotEnd = lookRotation(new Vector3(sB.tangent.x, sB.tangent.y, sB.tangent.z), new Vector3(sB.up.x, sB.up.y, sB.up.z));
    const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
    const lift = clamp(length * 0.3, 0.6, 1.8);
    const drop = clamp(length * 0.1, 0.25, 0.5);
    const back = clamp(length * 0.2, 0.5, 1.4);
    const floatEnd = length - back;
    const turn = new Quaternion();
    const tmp = new Quaternion();
    const path = (t: number, out: Vector3, rot: Quaternion) => {
      let spin = 0;
      let rx = 0;
      let rz = 0;
      if (t < lift + drop) {
        // Up in the funnel, spinning (fast at first) and tumbling, then the fall.
        const u = t / (lift + drop);
        spin = TORNADO_TURNS * 2 * Math.PI * (1 - (1 - u) * (1 - u));
        if (t < lift) {
          const a = t / lift;
          Vector3.LerpToRef(start, top, easeInOut(a), out);
          out.y = start.y + (top.y - start.y) * easeOut(a);
        } else {
          const b = (t - lift) / drop;
          out.copyFrom(top);
          out.y = top.y + (inRiver.y - top.y) * b * b;
        }
        Quaternion.SlerpToRef(rot0, rotWater, Math.min(1, u * 1.2), rot);
        rx = 0.35 * Math.sin(Math.PI * u) * Math.sin(t * 7);
        rz = 0.3 * Math.sin(Math.PI * u) * Math.cos(t * 5);
      } else if (t < floatEnd) {
        // Floating slowly along the river to the bank, bobbing and rocking (hard just after the splash).
        const s = t - lift - drop;
        Vector3.LerpToRef(inRiver, bank, easeInOut(Math.min(1, s / Math.max(0.01, floatEnd - lift - drop))), out);
        const settle = Math.exp(-s * 2);
        out.y += Math.sin(s * 2.6) * (0.08 + 0.3 * settle) - 0.25 * settle;
        rot.copyFrom(rotWater);
        rx = Math.sin(s * 2.3) * (0.04 + 0.1 * settle);
        rz = Math.sin(s * 1.9) * (0.06 + 0.12 * settle);
      } else {
        // A hop up the bank onto the road.
        const c = Math.min(1, (t - floatEnd) / back);
        Vector3.LerpToRef(bank, end, easeInOut(c), out);
        out.y += Math.sin(Math.PI * c) * 1.2;
        Quaternion.SlerpToRef(rotWater, rotEnd, easeInOut(c), rot);
      }
      if (spin || rx || rz) {
        Quaternion.RotationYawPitchRollToRef(spin, rx, rz, turn);
        rot.multiplyToRef(turn, tmp);
        rot.copyFrom(tmp);
      }
    };
    return { path, lift, drop, river, splash, splashed: false };
  }

  /** Tornado: the funnel follows the car up, then breaks up; the river fades in and out; the splash. */
  private drawTornado(h: Hit, dt: number, k: number): void {
    const car = h.car;
    const node = h.node!;
    const toss = h.toss;
    h.layers.forEach((m, i) => (m.rotation.y += dt * (8 + i * 2.5)));
    if (!toss) {
      node.position.copyFrom(car.pose.position);
      node.position.y -= car.def.cogHeight;
      node.scaling.setAll(k);
      return;
    }
    const after = h.t - toss.lift;
    if (after < 0) {
      node.position.x = car.pose.position.x;
      node.position.z = car.pose.position.z;
    }
    const s = Math.min(1, h.t / 0.25, Math.max(0, 1 - after / 0.7));
    node.setEnabled(s > 0);
    // Breaking up: it thins out and stretches up into the sky.
    node.scaling.set(Math.max(0.01, s), Math.max(0.01, s) * (1 + Math.max(0, after) * 0.8), Math.max(0.01, s));
    toss.river.visibility = Math.max(0, Math.min(1, h.t / 0.4, (h.length - h.t) / 0.6));
    if (!toss.splashed && h.t >= toss.lift + toss.drop) {
      toss.splashed = true;
      this.burstPos.copyFrom(toss.splash);
      this.burst.manualEmitCount = 450;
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

  /**
   * Hu-Changer: the car shrinks away in a puff as the human pops up, then the
   * human runs (stride by how fast the car moves) until the change back.
   */
  private drawHuman(h: Hit, dt: number): void {
    const car = h.car;
    const d = h.dancer!;
    const k = Math.max(0, Math.min(1, h.t / HUMAN_MORPH, (h.length - h.t) / HUMAN_MORPH));
    const root = car.visual.root;
    root.setEnabled(k < 0.98);
    root.scaling.setAll(Math.max(0.01, 1 - k));
    d.root.scaling.setAll(Math.max(0.01, k * HUMAN_SCALE));
    const speed = Math.abs(car.vehicle.speed);
    const run = Math.min(1, speed / 2);
    h.stride += (dt * speed * 2 * Math.PI) / HUMAN_STRIDE;
    const swing = Math.sin(h.stride);
    d.legL.rotation.x = swing * 0.85 * run;
    d.legR.rotation.x = -swing * 0.85 * run;
    // Arms swing against the legs, bent forward a little.
    d.armL.rotation.set(-swing * 0.8 * run - 0.15 * run, 0, -0.12);
    d.armR.rotation.set(swing * 0.8 * run - 0.15 * run, 0, 0.12);
    d.hips.position.y = 0.5 + Math.abs(Math.cos(h.stride)) * 0.06 * run;
    // Leaning into the run, the head bobbing.
    d.hips.rotation.x = 0.18 * run;
    d.head.rotation.x = -0.1 * run;
    d.hips.rotation.y = swing * 0.12 * run;
  }

  /**
   * Turn Ice Cream: a giant cone on the road where the car was (the car hides
   * inside), strawberry, vanilla and chocolate scoops with a cherry, drips
   * running down and a puddle underneath.
   */
  private buildIceCream(h: Hit): void {
    const car = h.car;
    const scene = this.scene;
    const m = this.iceCreamMats!;
    const node = new TransformNode(`weaponHit_${car.id}`, scene);
    h.node = node;
    node.parent = car.pose;
    node.position.y = -car.def.cogHeight;
    // About as tall as a car is long (bigger for the big machines).
    const s = 0.75 * Math.max(1, car.def.body.length / 4.2);
    const put = (mesh: Mesh, mat: PBRMaterial, parent: TransformNode, y: number) => {
      mesh.material = mat;
      mesh.parent = parent;
      mesh.position.y = y;
      mesh.isPickable = false;
      h.layers.push(mesh);
      return mesh;
    };
    const coneH = 2.6 * s;
    put(MeshBuilder.CreateCylinder(`iceCone_${car.id}`, { diameterTop: 1.9 * s, diameterBottom: 0.12 * s, height: coneH, tessellation: 18 }, scene), m.waffle, node, coneH / 2);
    const scoops = new TransformNode(`iceScoops_${car.id}`, scene);
    scoops.parent = node;
    scoops.position.y = coneH;
    put(MeshBuilder.CreateSphere(`iceStrawberry_${car.id}`, { diameter: 2.1 * s, segments: 14 }, scene), m.pink, scoops, 0.35 * s);
    put(MeshBuilder.CreateSphere(`iceVanilla_${car.id}`, { diameter: 1.8 * s, segments: 14 }, scene), m.cream, scoops, 1.35 * s);
    put(MeshBuilder.CreateSphere(`iceChocolate_${car.id}`, { diameter: 1.4 * s, segments: 12 }, scene), m.choc, scoops, 2.2 * s);
    put(MeshBuilder.CreateSphere(`iceCherry_${car.id}`, { diameter: 0.4 * s, segments: 10 }, scene), m.cherry, scoops, 2.95 * s);
    // Drips running down over the rim of the cone.
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const drip = put(MeshBuilder.CreateSphere(`iceDrip_${car.id}`, { diameter: 0.32 * s, segments: 8 }, scene), i % 2 ? m.cream : m.pink, scoops, -(0.15 + (i % 3) * 0.12) * s);
      drip.position.x = Math.cos(a) * 0.88 * s;
      drip.position.z = Math.sin(a) * 0.88 * s;
      drip.scaling.y = 1.8 + (i % 3) * 0.4;
    }
    // The melted puddle on the road (a disc facing up).
    const puddle = put(MeshBuilder.CreateDisc(`icePuddle_${car.id}`, { radius: 1, tessellation: 28 }, scene), m.pink, node, 0.03);
    puddle.rotation.x = Math.PI / 2;
    puddle.scaling.set(0.01, 0.01, 1);
    h.melt = { scoops, puddle };
    node.scaling.setAll(0.01);
  }

  /**
   * Turn Ice Cream: the car shrinks away as the cone pops up; the cone
   * crawls along wobbling, its scoops sagging and the puddle spreading as it
   * melts, until it turns back into the car.
   */
  private drawIceCream(h: Hit): void {
    const car = h.car;
    const k = Math.max(0, Math.min(1, h.t / ICE_CREAM_MORPH, (h.length - h.t) / ICE_CREAM_MORPH));
    const root = car.visual.root;
    root.setEnabled(k < 0.98);
    root.scaling.setAll(Math.max(0.01, 1 - k));
    const node = h.node!;
    node.scaling.setAll(Math.max(0.01, k));
    const melt = Math.min(1, h.t / h.length);
    const { scoops, puddle } = h.melt!;
    scoops.scaling.set(1 + melt * 0.18, 1 - melt * ICE_CREAM_SAG, 1 + melt * 0.18);
    // It wobbles as it crawls.
    const move = Math.min(1, Math.abs(car.vehicle.speed) / 2);
    node.rotation.z = Math.sin(h.t * 5) * 0.06 * move;
    node.rotation.x = Math.sin(h.t * 3.3) * 0.04 * move;
    const r = PUDDLE_START + (PUDDLE_END - PUDDLE_START) * melt;
    puddle.scaling.set(r, r, 1);
  }

  /** Sleep: the car breathes in its bed under floating Zs, then the bed burns down under it. */
  private drawSleep(h: Hit, k: number): void {
    const from = sleepEnd(h.length);
    const burning = h.t >= from;
    if (burning !== h.burning) {
      h.burning = burning;
      for (const m of h.layers) m.setEnabled(burning);
      if (burning) this.onBurn(h.car);
    }
    const burnt = burning ? Math.min(1, (h.t - from) / (h.length - from)) : 0;
    drawBed(h.bed!, h.car.def, h.car.visual.root, h.t, burnt, k);
    if (!burning) return;
    const flame = Math.max(0.01, Math.min(1, (h.t - from) / 0.35, (h.length - h.t) / 0.4));
    for (const m of h.layers) m.scaling.y = flame;
    h.smoke ??= smokeSystem(this.scene, this.particleTexture, h.smokePos, this.particleScale * 1.4);
    h.smokePos.copyFrom(h.car.pose.position);
    h.smokePos.y += h.car.def.body.cabin.roofHeight + 0.5 - h.car.def.cogHeight;
  }

  /** Food: a third of the speed the car would do here (but it keeps moving). */
  private foodCap(car: RaceCar): number {
    return Math.max(7, this.normalSpeed(car) / FOOD_SCALE);
  }

  dispose(): void {
    for (const s of this.shots)
      if (!s.own) {
        s.node.dispose(false, false);
        s.trail.dispose();
      }
    this.shots.length = 0;
    for (const h of this.hits) this.clearHit(h, true);
    this.hits.length = 0;
    for (const d of this.disposables.reverse()) d.dispose();
  }
}

const easeOut = (x: number) => 1 - (1 - x) * (1 - x);
const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x));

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

/** Pale wind streaks that wrap around the funnel (tinted: Tornado's are storm grey). */
function windMaterial(scene: Scene, tint = new Color3(0.85, 0.85, 0.8)): StandardMaterial {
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
  m.emissiveColor = tint;
  m.disableLighting = true;
  m.backFaceCulling = false;
  m.alpha = 0.85;
  m.disableDepthWrite = true;
  m.onDisposeObservable.add(() => tex.dispose());
  return m;
}

/** River water: blue-green with pale ripples drawn long along the flow (v). */
function waterMaterial(scene: Scene): StandardMaterial {
  const size = 256;
  const tex = new DynamicTexture("riverWater", { width: size, height: size }, scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.fillStyle = "#2c6a86";
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rx = 3 + Math.random() * 5;
    const ry = 12 + Math.random() * 26;
    g.strokeStyle = `rgba(205,235,255,${0.15 + Math.random() * 0.35})`;
    g.lineWidth = 1 + Math.random() * 2;
    // Drawn again across the edges, so it tiles.
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        g.beginPath();
        g.ellipse(x + ox, y + oy, rx, ry, 0, -Math.PI / 2, Math.PI / 2);
        g.stroke();
      }
  }
  tex.update(true);
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const m = new StandardMaterial("riverWater", scene);
  m.diffuseTexture = tex;
  m.specularColor = new Color3(0.6, 0.7, 0.8);
  m.specularPower = 48;
  m.emissiveColor = new Color3(0.08, 0.17, 0.24);
  m.alpha = 0.9;
  m.backFaceCulling = false;
  m.twoSidedLighting = true;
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

/** The rewind sign of the Backwards weapon (⏪): a glowing card always facing the camera, `size` m high, in `parent`. */
function rewindSign(scene: Scene, mat: StandardMaterial, parent: TransformNode, size: number): Mesh {
  const m = MeshBuilder.CreatePlane("rewindSign", { width: size * 2, height: size }, scene);
  m.billboardMode = Mesh.BILLBOARDMODE_ALL;
  m.material = mat;
  m.parent = parent;
  m.isPickable = false;
  return m;
}

/** Two cyan arrows pointing left (rewind), with a soft glow, on a clear card. */
function rewindMaterial(scene: Scene): StandardMaterial {
  const W = 256;
  const H = 128;
  const tex = new DynamicTexture("rewindSign", { width: W, height: H }, scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.clearRect(0, 0, W, H);
  const arrow = (x: number) => {
    g.beginPath();
    g.moveTo(x, H / 2);
    g.lineTo(x + 92, 18);
    g.lineTo(x + 92, H - 18);
    g.closePath();
  };
  // Glow, then a white-hot core inside a cyan rim.
  g.shadowColor = "rgba(80, 230, 255, 1)";
  g.shadowBlur = 18;
  g.fillStyle = "rgb(70, 220, 255)";
  for (const x of [22, 112]) {
    arrow(x);
    g.fill();
  }
  g.shadowBlur = 0;
  g.fillStyle = "rgb(225, 255, 255)";
  g.save();
  for (const x of [22, 112]) {
    g.save();
    g.translate(x + 60, H / 2);
    g.scale(0.62, 0.62);
    g.translate(-(x + 60), -H / 2);
    arrow(x);
    g.fill();
    g.restore();
  }
  g.restore();
  tex.update(true);
  tex.hasAlpha = true;
  const m = new StandardMaterial("rewindSign", scene);
  m.diffuseTexture = tex;
  m.emissiveTexture = tex;
  m.useAlphaFromDiffuseTexture = true;
  m.disableLighting = true;
  m.backFaceCulling = false;
  m.onDisposeObservable.add(() => tex.dispose());
  return m;
}

/** Skin, trousers, helmet and visor for the Hu-Changer's human (the shirt is the car's colour). */
function humanMats(flat: (name: string, c: Color3, rough?: number) => PBRMaterial): DanceMats {
  return {
    skin: flat("humanSkin", new Color3(0.95, 0.75, 0.6)),
    pants: flat("humanPants", new Color3(0.15, 0.18, 0.35)),
    helmet: flat("humanHelmet", new Color3(0.95, 0.95, 0.95), 0.3),
    visor: flat("humanVisor", new Color3(0.05, 0.05, 0.08), 0.1),
    shirts: [],
  };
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
