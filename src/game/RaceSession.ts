import { PhysicsMotionType, PhysicsPrestepType, Quaternion, TransformNode, Vector3 } from "@babylonjs/core";
import { netCar, netCarId } from "../net/NetCar";
import { INTERP_DELAY, RemoteDriver } from "../net/RemoteDriver";
import type { CarSnapshot, PlayerInfo } from "../net/NetClient";
import { ReplayRecorder } from "./Replay";
import { applyUpgrades, type UpgradeLevels } from "../vehicles/Upgrades";
import type { CarClass } from "../vehicles/CarDefinitions";
import { PHYSICS_DT, type World } from "../core/World";
import { Vehicle, emptyInput, type VehicleInput } from "../physics/Vehicle";
import { CarVisual } from "../vehicles/CarVisual";
import { CARS, classIndex, getCar, type CarDef } from "../vehicles/CarDefinitions";
import { BOOST_TIME, Pickups, type CoinKind } from "./Pickups";
import { Hazards, PUDDLE_SLOWDOWN } from "./Hazards";
import { BURN_TIME, LavaDrops } from "./LavaDrops";
import { Popcorn } from "./Popcorn";
import { OceanLeaks } from "./OceanLeaks";
import { Asteroids } from "./Asteroids";
import { BlackHole, type BlackHoleEvent } from "./BlackHole";
import { FallingRocks, type RockHit } from "./FallingRocks";
import { ARRIVAL_DIST, BUBBLE_DIST } from "../tracks/Space";
import { Weapons, hitsAll, type WeaponId } from "./Weapons";
import { weaponFor } from "./WeaponDefs";
import { BOOSTER_ACCEL, BOOSTER_TIME, Booster } from "./Booster";
import { FlyUnit, type FlyResult } from "./FlyUnit";
import type { DifficultyDef } from "./Difficulty";
import { AIDriver, AI_NAMES, type RaceCarState } from "../ai/AIDriver";
import { aiSpeedOptions } from "../ai/RacingLine";
import { CarParticles } from "../graphics/Effects";
import type { AudioManager, EngineVoice } from "../audio/AudioManager";
import type { Input } from "../input/Input";
import type { TrackDef, TimeOfDay, Weather } from "../tracks/TrackDefinitions";
import { SURFACES, surfaceGrip } from "../physics/Surfaces";
import { Ghost, GhostRecorder, type GhostData } from "./Ghost";
import { lookRotation } from "../core/MathUtil";
import { RacingLineGuide } from "../graphics/RacingLineGuide";
import type { Assists } from "./Difficulty";

export type RaceMode = "race" | "timetrial" | "elimination" | "drift";

/** Drift scoring: angle × speed × combo, banked when a slide ends cleanly. */
export interface DriftState {
  score: number;
  /** Points of the slide in progress (lost on a crash or off-track) */
  chain: number;
  combo: number;
  angle: number;
  active: boolean;
  /** Last banked chain and when, for the HUD */
  lastBank: number;
  lastBankTime: number;
  lastFail: number;
}

export interface RaceConfig {
  mode: RaceMode;
  /** The player's name in the standings (default "You") */
  playerName?: string;
  track: TrackDef;
  carId: string;
  paint: string;
  /** The player's window tint, underglow and rim colour (Garage) */
  glass?: string;
  underglow?: string | null;
  rim?: string;
  difficulty: DifficultyDef;
  laps: number;
  opponents: number;
  timeOfDay: TimeOfDay;
  weather: Weather;
  manualGearbox: boolean;
  /** Opponents' class (default: the player's class) */
  aiClass?: CarClass;
  /** Fixed opponent names (championships) */
  aiNames?: string[];
  /** Player's car upgrades */
  upgrades?: UpgradeLevels;
  /** The player's weapon (races with opponents only) */
  weapon?: WeaponId;
  /** Player's own driving aids (Settings → Controls); default: the difficulty's */
  assists?: Omit<Assists, "autoGearbox">;
  /** Steering limiter: auto = on for keys and touch buttons */
  steeringLimiter?: "auto" | "on" | "off";
  /** How fast the front wheels follow the input */
  steerRateScale?: number;
  /** Online race: no AI, one car per player in the room */
  online?: OnlineRace;
}

export interface OnlineRace {
  /** This player's id */
  you: string;
  /** Every player, in grid order (this player included) */
  grid: PlayerInfo[];
  /** The shared race time (s since the green light); null until everyone has loaded */
  clock: () => number | null;
  /** The room races with weapons */
  weapons: boolean;
}

/** Physics steps between two states sent to the other players (120 Hz / 6 = 20 a second) */
const SNAPSHOT_STEPS = 6;
/** Online: how long a weapon hit holds a car (s) */
const ONLINE_EFFECT_TIME = 3;

export interface RaceCar {
  id: string;
  name: string;
  isPlayer: boolean;
  def: CarDef;
  vehicle: Vehicle;
  visual: CarVisual;
  /**
   * What is drawn: the physics pose interpolated between the last two
   * physics steps, so motion is smooth at any refresh rate (the physics runs
   * at a fixed 120 Hz, the screen at 60, 75, 144... Hz).
   */
  pose: TransformNode;
  prevPos: Vector3;
  prevRot: Quaternion;
  particles: CarParticles | null;
  engine: EngineVoice | null;
  ai: AIDriver | null;
  /** Another player's car (online): moved by the states they send, not simulated here */
  remote: RemoteDriver | null;
  state: RaceCarState;
  lastDist: number;
  lapsDone: number;
  lapStart: number;
  lapTimes: number[];
  bestLap: number;
  finished: boolean;
  finishTime: number;
  position: number;
  upsideDown: number;
  eliminated: boolean;
  /** Accumulated crash damage 0..1 */
  damage: number;
  /** Puddle the car is in (index in hazards.puddles, -1 = none) */
  puddle: number;
  /** Inside the fire section */
  inFire: boolean;
  /** Race time it last hit a fallen tree (Forest) */
  treeHit: number;
  /** NEXUS R-1 can fly (null: another car) */
  fly: FlyUnit | null;
}

export interface RaceResult {
  position: number;
  name: string;
  carName: string;
  isPlayer: boolean;
  time: number;
  bestLap: number;
  finished: boolean;
  eliminated: boolean;
}

export type RacePhase = "countdown" | "racing" | "finished";

export class RaceSession {
  readonly cars: RaceCar[] = [];
  player!: RaceCar;
  phase: RacePhase = "countdown";
  /** Seconds since the green light (negative during the countdown) */
  time = -3.6;
  private accumulator = 0;
  wrongWay = false;
  private wrongWayTimer = 0;
  private finishOrder: RaceCar[] = [];
  onCountdown: (n: number) => void = () => undefined;
  onLap: (lap: number, time: number, best: boolean) => void = () => undefined;
  onFinish: (results: RaceResult[]) => void = () => undefined;
  onMessage: (text: string) => void = () => undefined;
  /** Player passed checkpoint `index` (0-based) of `total`; delta vs the best lap's split, null on the first lap */
  onCheckpoint: (index: number, total: number, split: number, delta: number | null) => void = () => undefined;
  private cpNext = 0;
  private lapSplits: number[] = [];
  private bestSplits: number[] | null = null;
  private lastCount = 4;
  private ghost: Ghost | null = null;
  private recorder: GhostRecorder | null = null;
  bestGhostCandidate: GhostData | null = null;
  private ghostLapStart = 0;
  /** Lap time of the ghost currently shown (Infinity when none) */
  ghostLapTime = Infinity;
  private finishAnnounced = false;
  private impactCooldown = 0;
  readonly drift: DriftState = { score: 0, chain: 0, combo: 1, angle: 0, active: false, lastBank: 0, lastBankTime: -10, lastFail: -10 };
  private driftCalm = 0;
  /** Elimination: cars knocked out, in order */
  private eliminatedOrder: RaceCar[] = [];
  private eliminationLap = 0;
  onEliminated: (name: string, isPlayer: boolean) => void = () => undefined;
  /** Player picked up coins (kinds, see COIN_KINDS) */
  onCoins: (kinds: CoinKind[]) => void = () => undefined;
  /** Player drove over a boost pad */
  onBoost: () => void = () => undefined;
  /** The player's weapon hit a car / its effect wore off */
  onWeaponHit: (kind: WeaponId, target: string) => void = () => undefined;
  /** Online: another player's weapon hit this player's car */
  onHitByPlayer: (kind: WeaponId, shooter: string) => void = () => undefined;
  /** Online: the player threw their weapon at another player (send it to them) */
  onShot: ((kind: WeaponId, targetNetId: string, targets?: string[]) => void) | null = null;
  onWeaponEnd: (kind: WeaponId) => void = () => undefined;
  /** Sleep: the bed of car `name` burns (null: this player's own) */
  onBedBurns: (name: string | null) => void = () => undefined;
  /** Null when the player races without one (solo modes, no weapon picked) */
  readonly weapons: Weapons | null = null;
  /** Online: the other players' weapons, one set per kind, flying their shots here */
  private readonly remoteWeapons = new Map<WeaponId, Weapons>();
  /** The player's booster (every car, every mode) */
  readonly booster = new Booster();
  /** Boost pads and coins on the road */
  readonly pickups: Pickups;
  /** Fire section and puddles */
  readonly hazards: Hazards;
  /** Volcano: lava falling on the road */
  readonly lava: LavaDrops | null = null;
  /** The player drove through lava and is burning */
  onLavaBurn: () => void = () => undefined;
  /** Ocean: leaks from the tube roof and fish on the road */
  readonly leaks: OceanLeaks | null = null;
  /** Space: asteroids falling on the road */
  readonly asteroids: Asteroids | null = null;
  /** The player was slowed by an asteroid (`direct`: hit by it, else drove through its crater) */
  onAsteroid: (direct: boolean) => void = () => undefined;
  /** Space: the black hole that comes for the player and the white hole that spits them back out */
  readonly blackHole: BlackHole | null = null;
  /** The black hole is coming (seconds left before it strikes) */
  onBlackHoleWarn: (secondsLeft: number) => void = () => undefined;
  /** The player was swallowed, spat out of the white hole, or is back on the road */
  onBlackHole: (e: BlackHoleEvent) => void = () => undefined;
  /** Unicorns: popcorn falling on the road */
  readonly popcorn: Popcorn | null = null;
  /** The player was slowed by popcorn (`direct`: hit by it, else drove into the heap) */
  onPopcorn: (direct: boolean) => void = () => undefined;
  /** Pyramids: rocks falling on the road */
  readonly rocks: FallingRocks | null = null;
  /** The player was slowed by a rock (hit by a falling one, or ran into a boulder) */
  onRock: (how: RockHit) => void = () => undefined;
  /** Pyramids: the player drove onto a drift of sand */
  onSand: () => void = () => undefined;
  private sandTimer = 0;
  private onSandBefore = false;
  /** Space: the bubble on the Moon carried the player back to the Earth */
  onBubble: () => void = () => undefined;
  readonly replay: ReplayRecorder;
  /** Physics steps since the start (for sampling) */
  private steps = 0;
  private guide: RacingLineGuide | null = null;
  /** Driving aids the player races with */
  readonly playerAssists: Assists;
  /** Braking assist is pressing the brake (for the HUD) */
  brakeAssistActive = false;

  constructor(
    readonly world: World,
    readonly config: RaceConfig,
    readonly input: Input,
    readonly audio: AudioManager,
    storedGhost: GhostData | null,
  ) {
    const spline = world.spline;
    const solo = config.mode === "timetrial" || config.mode === "drift";
    this.pickups = new Pickups(world.scene, spline, config.track.key, world.forestLayout?.reserved);
    const env = world.def.environment;
    const undersea = env.waterSurface !== undefined;
    this.hazards = new Hazards(world.scene, spline, config.track.key, this.pickups.used, world.quality, world.particleTexture, env.lavaLevel === undefined && !undersea && !env.space && !env.sky && !env.pyramids, !undersea && !env.space && !env.forest && !env.sky && !env.pyramids);
    if (env.pyramids) {
      const rocks = (this.rocks = new FallingRocks(world.scene, spline, world.quality, world.particleTexture));
      rocks.onHit = (car, how) => {
        if (!car.isPlayer) return;
        this.audio.impact(how === "direct" ? 0.9 : 0.75);
        this.input.rumble(how === "direct" ? 0.85 : 0.7, how === "direct" ? 380 : 300);
        this.onRock(how);
      };
      rocks.onImpact = (p) => {
        const d = Vector3.Distance(p, world.camera.camera.position);
        if (d < 100) this.audio.asteroid(0.8 * (1 - d / 100));
      };
    }
    if (env.sky) {
      const pop = (this.popcorn = new Popcorn(world.scene, spline, world.quality, world.particleTexture));
      pop.onHit = (car, direct) => {
        if (!car.isPlayer) return;
        this.audio.impact(direct ? 0.6 : 0.3);
        this.input.rumble(direct ? 0.7 : 0.45, direct ? 320 : 220);
        this.onPopcorn(direct);
      };
      pop.onImpact = (p) => {
        const d = Vector3.Distance(p, world.camera.camera.position);
        if (d < 90) this.audio.popcorn(1 - d / 90);
      };
    }
    if (world.space) {
      const rocks = (this.asteroids = new Asteroids(world.scene, spline, world.quality, world.particleTexture));
      rocks.onHit = (car, direct) => {
        if (!car.isPlayer) return;
        this.audio.impact(direct ? 0.9 : 0.4);
        if (!direct) this.audio.fireRoar(1.2);
        this.input.rumble(direct ? 0.8 : 0.45, direct ? 350 : 200);
        this.onAsteroid(direct);
      };
      rocks.onImpact = (p) => {
        const d = Vector3.Distance(p, world.camera.camera.position);
        if (d < 110) this.audio.asteroid(1 - d / 110);
      };
      const hole = (this.blackHole = new BlackHole(world.scene, spline, world.quality, world.particleTexture, world.camera.camera.maxZ));
      hole.onWarn = (left) => {
        if (left >= 10) this.audio.blackHoleWarning();
        this.onBlackHoleWarn(left);
      };
      let rumbleAt = 0;
      hole.onPull = (k) => {
        if (k <= 0 || this.time < rumbleAt) return;
        rumbleAt = this.time + 0.45;
        this.input.rumble(0.15 + 0.5 * k, 380);
      };
      hole.onEvent = (car, e) => {
        // (No light pool on the road while there is no road under the car.)
        if (e === "swallowed") car.visual.setBeam(0);
        else if (e === "landed") car.visual.setBeam(this.beamFor(car.isPlayer));
        if (!car.isPlayer) return;
        if (e === "swallowed") {
          this.audio.blackHoleSwallow();
          this.input.rumble(1, 900);
        } else if (e === "spat") {
          this.audio.whiteHoleSpit();
          this.input.rumble(0.7, 400);
        } else this.input.rumble(0.5, 250);
        this.onBlackHole(e);
      };
    }
    if (world.ocean) {
      const leaks = (this.leaks = new OceanLeaks(world.scene, spline, world.ocean.leakSites, world.quality, world.particleTexture));
      leaks.onPuddle = (car) => {
        this.splashBurst(car, 70);
        if (!car.isPlayer) return;
        this.audio.splash(Math.min(1, car.vehicle.absSpeed / 30));
        this.input.rumble(0.4, 200);
        this.onMessage("💧 The tube is leaking! −30% speed");
      };
      leaks.onFish = (car) => {
        if (!car.isPlayer) return;
        this.audio.impact(0.15);
        this.input.rumble(0.3, 140);
        this.onMessage("🐟 Fish on the road!");
      };
      leaks.onFishLanded = (p) => {
        const d = Vector3.Distance(p, world.camera.camera.position);
        if (d < 60) this.audio.splash(0.5 * (1 - d / 60));
      };
    }
    if (world.def.environment.lavaLevel !== undefined) {
      const lava = (this.lava = new LavaDrops(world.scene, spline, world.quality, world.particleTexture));
      lava.onBurn = (car) => {
        if (!car.isPlayer) return;
        this.audio.fireRoar(BURN_TIME * 0.8);
        this.input.rumble(0.6, 300);
        this.onLavaBurn();
      };
      lava.onImpact = (p) => {
        const d = Vector3.Distance(p, world.camera.camera.position);
        if (d < 70) this.audio.impact(0.35 * (1 - d / 70));
      };
    }
    if (config.weapon && !solo) {
      // Online, a hit holds a car for a short moment only.
      const w = (this.weapons = new Weapons(world.scene, config.weapon, world.quality, world.particleTexture, config.online ? ONLINE_EFFECT_TIME : undefined));
      w.onHit = (car) => {
        if (!car.isPlayer) this.onWeaponHit(w.kind, car.name);
      };
      w.onHitBy = (car, source) => {
        if (car.isPlayer) this.onHitByPlayer(w.kind, source.name);
      };
      w.onBurn = (car) => this.onBedBurns(car.name);
      w.onEnd = () => this.onWeaponEnd(w.kind);
      w.onDance = (on) => (on ? this.onWeaponHit(w.kind, "") : this.onWeaponEnd(w.kind));
      w.normalSpeed = (car) => Math.min(world.line.speedAt(car.state.trackIndex), car.def.stats.topSpeedKmh / 3.6);
      w.road = tornadoRoad(world);
      w.fieldSize = () => this.cars.length;
    }
    if (config.online?.weapons) {
      for (const p of config.online.grid) {
        const kind = weaponFor(p.weapon ?? "fire", netCarId(p));
        if (p.id === config.online.you || this.remoteWeapons.has(kind)) continue;
        const w = new Weapons(world.scene, kind, world.quality, world.particleTexture, ONLINE_EFFECT_TIME);
        w.onHitBy = (car, source) => {
          if (car.isPlayer) this.onHitByPlayer(kind, source.name);
        };
        w.onBurn = (car) => {
          if (car.isPlayer) this.onBedBurns(null);
        };
        w.normalSpeed = (car) => Math.min(world.line.speedAt(car.state.trackIndex), car.def.stats.topSpeedKmh / 3.6);
        w.road = tornadoRoad(world);
        this.remoteWeapons.set(kind, w);
      }
    }
    const opponents = solo ? 0 : Math.min(config.opponents, world.quality.opponentsCap, world.track.grid.length - 1);
    // The player starts at the back of the grid in a race, on pole when alone.
    const playerSlot = solo ? 0 : opponents;
    const names = [...AI_NAMES].sort(() => Math.random() - 0.5);
    // Opponents drive cars of the player's class (and the next class up if the class is small).
    const myClass = classIndex(config.aiClass ?? getCar(config.carId).carClass);
    // Special player-only cars (monster truck, shark) never race as opponents.
    const aiCars = CARS.filter((c) => !c.playerOnly);
    let pool = aiCars.filter((c) => classIndex(c.carClass) === myClass);
    if (pool.length < 2) pool = aiCars.filter((c) => Math.abs(classIndex(c.carClass) - myClass) <= 1);

    const playerLook = { glass: config.glass, glow: config.underglow, rim: config.rim };
    const playerDef = () => applyUpgrades(getCar(config.carId), config.upgrades);
    const online = config.online;
    if (online) {
      // One car per player, in the grid order the server gave.
      online.grid.slice(0, world.track.grid.length).forEach((p, slot) => {
        if (p.id === online.you) {
          this.player = this.addCar(slot, "player", config.playerName || "You", true, playerDef(), config.paint, playerLook);
          return;
        }
        const car = this.addCar(slot, `net_${p.id}`, p.name, false, netCar(p), p.paint, { glass: p.glass, glow: p.underglow, rim: p.rim });
        car.remote = new RemoteDriver(p.id);
        // Moved to where its driver says it is; it still pushes the cars it touches.
        car.vehicle.body.setMotionType(PhysicsMotionType.ANIMATED);
      });
      if (!this.player) throw new Error("This player is not on the grid");
    } else {
      for (let slot = 0; slot <= opponents; slot++) {
        if (slot === playerSlot) {
          this.player = this.addCar(slot, "player", config.playerName || "You", true, playerDef(), config.paint, playerLook);
          continue;
        }
        const aiIndex = slot < playerSlot ? slot : slot - 1;
        const name = config.aiNames?.[aiIndex] ?? names[slot % names.length];
        const car = this.addCar(slot, `ai${slot}`, name, false, pool[(aiIndex + 1) % pool.length], AI_PAINTS[slot % AI_PAINTS.length], {});
        car.ai = new AIDriver(car.state, world.line, spline, config.difficulty, {
          name,
          skill: 0.985 + Math.random() * 0.03 - slot * 0.004,
          aggression: config.difficulty.aiAggression,
          lineBias: (Math.random() - 0.5) * 1.2,
        });
      }
    }
    // Speed profile for the AI cars, using their tire grip.
    const aiDef = pool[0];
    const look = world.weatherFx.look;
    world.line.computeSpeeds(aiSpeedOptions(aiDef.tires.mu * surfaceGrip(world.roadSurface, look.wetness) * look.grip));
    this.playerAssists = this.player.vehicle.assists;
    this.player.vehicle.steerRateScale = config.steerRateScale ?? 1;
    if (this.playerAssists.racingLine) this.guide = new RacingLineGuide(world.scene, spline, world.line);

    if (config.mode === "timetrial") {
      this.recorder = new GhostRecorder();
      if (storedGhost) {
        this.ghost = new Ghost(world.scene, getCar(storedGhost.carId), storedGhost, world.spline);
        this.ghostLapTime = storedGhost.lapTime;
      }
    }
    world.skids.clear();
    world.camera.snap();
    audio.startRaceLayers();
    this.replay = new ReplayRecorder(this.cars.map((c) => c.id), this.time);
  }

  /** Builds a car on grid slot `slot` and adds it to the race. */
  private addCar(slot: number, id: string, name: string, isPlayer: boolean, def: CarDef, paint: string, look: { glass?: string; glow?: string | null; rim?: string }): RaceCar {
    const { world, config } = this;
    const spline = world.spline;
    const node = new TransformNode(`car_${id}`, world.scene);
    node.rotationQuaternion = new Quaternion();
    const g = world.track.grid[slot];
    const groundOffset = def.cogHeight + 0.05;
    node.position = g.pos.add(new Vector3(0, groundOffset, 0));
    node.rotationQuaternion.copyFrom(g.rot);
    const assists = isPlayer
      ? { ...config.difficulty.assists, ...(config.assists ?? {}), autoGearbox: !config.manualGearbox }
      : { abs: true, tcs: true, stability: 0.5, steering: 0, braking: 0, racingLine: false, autoGearbox: true };
    const vehicle = new Vehicle(world.scene, node, def, world.physics, assists, world.surfaceOf);
    vehicle.wetness = world.weatherFx.look.wetness;
    vehicle.gripScale = world.weatherFx.look.grip;
    vehicle.roadSurface = world.roadSurface;
    const pose = new TransformNode(`carPose_${id}`, world.scene);
    pose.position.copyFrom(node.position);
    pose.rotationQuaternion = node.rotationQuaternion.clone();
    const visual = new CarVisual(world.scene, def, pose, paint, id, look);
    visual.setDetailDistance(world.quality.carDetailDistance);
    // Night: a light pool on the road ahead, except for the player when the
    // scene has a real headlight for them.
    visual.setBeam(this.beamFor(isPlayer));
    world.env.addShadowCaster(visual.body, false);
    const particles = new CarParticles(world.scene, world.particleTexture, world.quality, isPlayer ? [2, 3] : [3]);
    const engine = this.audio.createEngine(def.cylinders, !isPlayer);
    const state: RaceCarState = { vehicle, progress: 0, trackIndex: 0, lateral: 0 };
    const near = spline.nearest(node.position.x, node.position.y, node.position.z);
    state.trackIndex = near.index;
    state.lateral = near.lateral;
    // Cars behind the start line begin with negative progress (relative to it
    // when the start is not the finish line: Space).
    state.progress = spline.startDist + spline.delta(spline.startDist, near.dist);
    const car: RaceCar = {
      id,
      name,
      isPlayer,
      def,
      vehicle,
      visual,
      pose,
      prevPos: node.position.clone(),
      prevRot: node.rotationQuaternion.clone(),
      particles,
      engine,
      ai: null,
      remote: null,
      state,
      lastDist: near.dist,
      lapsDone: 0,
      lapStart: 0,
      lapTimes: [],
      bestLap: 0,
      finished: false,
      finishTime: 0,
      position: slot + 1,
      upsideDown: 0,
      eliminated: false,
      damage: 0,
      puddle: -1,
      inFire: false,
      treeHit: -100,
      fly: null,
    };
    if (def.nexus) car.fly = new FlyUnit(car, world, this.audio);
    this.cars.push(car);
    return car;
  }

  get mode(): RaceMode {
    return this.config.mode;
  }

  /** Cars still racing (not eliminated). */
  get activeCars(): RaceCar[] {
    return this.cars.filter((c) => !c.eliminated);
  }

  /** Cars that are simulated and drawn (an eliminated player keeps driving). */
  get runningCars(): RaceCar[] {
    return this.cars.filter((c) => !c.eliminated || c.isPlayer);
  }

  get laps(): number {
    return this.config.laps;
  }

  /** Cars that what falls or lies on the road can touch: not one that flies over it (NEXUS R-1). */
  private get exposedCars(): RaceCar[] {
    return this.runningCars.filter((c) => !c.fly?.flying);
  }

  /** Called once per rendered frame. */
  update(frameDt: number): void {
    const dt = Math.min(frameDt, 0.1);
    this.accumulator += this.simulationTime(dt);
    let steps = 0;
    const playerInput = this.inputLocked ? this.idleInput : this.input.update(dt);
    while (this.accumulator >= PHYSICS_DT && steps < 8) {
      this.fixedStep(playerInput);
      this.accumulator -= PHYSICS_DT;
      steps++;
    }
    if (steps === 8) this.accumulator = 0;
    this.frameUpdate(dt);
  }

  /**
   * Seconds to simulate this frame. Offline: the frame time. Online: up to
   * the shared race time, so every player's countdown and race clock agree
   * (nothing moves until the server has set the green light).
   */
  private simulationTime(dt: number): number {
    const clock = this.config.online?.clock;
    if (!clock) return dt;
    const t = clock();
    if (t === null) return 0;
    // Far behind (loaded late, or the tab was hidden): jump to the race time.
    if (t - this.time > 1) {
      this.time = t - PHYSICS_DT;
      this.accumulator = 0;
    }
    return Math.max(0, Math.min(0.25, t - this.time - this.accumulator));
  }

  /** Online: the player's car gets no input (the pause menu is open; the race goes on) */
  inputLocked = false;
  private readonly idleInput: VehicleInput = emptyInput();
  /** Online: called about 20 times a second with the player's car state, to send to the others */
  onSnapshot: ((s: CarSnapshot) => void) | null = null;

  private fixedStep(playerInput: VehicleInput): void {
    const dt = PHYSICS_DT;
    this.time += dt;

    if (this.phase === "countdown") {
      const n = Math.ceil(-this.time);
      if (n !== this.lastCount && n <= 3 && n >= 0) {
        this.lastCount = n;
        this.onCountdown(n);
        this.audio.beep(n === 0 ? 1320 : 660, n === 0 ? 0.5 : 0.18, 0.3);
        // Space: the rocket beside the grid lifts off with the start.
        if (n === 2 && this.world.space) {
          this.world.space.launchPadRocket();
          this.audio.fireRoar(6);
        }
      }
      if (this.time >= 0) {
        this.phase = "racing";
        for (const c of this.cars) c.lapStart = 0;
        this.ghostLapStart = 0;
      }
    }

    const active = this.runningCars;
    const states = active.map((c) => c.state);
    const hold: VehicleInput = emptyInput();
    for (const car of active) {
      if (car.remote) {
        this.driveRemote(car);
        continue;
      }
      let input: VehicleInput;
      // Space: a car that has finished stops on the Moon.
      const parkOnMoon = car.finished && !!this.world.space;
      car.vehicle.parked = this.phase === "countdown" || parkOnMoon;
      if (parkOnMoon) car.vehicle.speedCap = Math.max(0, Math.min(car.vehicle.speedCap, car.vehicle.absSpeed) - 14 * dt);
      if (this.phase === "countdown") input = hold;
      else if (car.ai) {
        // A car held by a weapon isn't stuck: no reset to the track for it.
        if (car.vehicle.stunTime > 0 || car.vehicle.rollTime > 0 || car.vehicle.carried) car.ai.clearStuck();
        if (car.ai.update(dt, states)) this.resetCar(car);
        input = car.ai.input;
      } else input = this.playerAids(car, playerInput);
      car.fly?.step(dt);
      // Backwards: rolls the way the road came, where the car is now.
      if (car.vehicle.rollTime > 0) {
        const t = this.world.spline.sample(car.state.trackIndex).tangent;
        car.vehicle.rollDir.set(-t.x, 0, -t.z).normalize();
      }
      car.vehicle.step(dt, input);
      if (this.phase === "countdown" && car.isPlayer) {
        // Rev the engine on the grid.
        const e = car.def.engine;
        const target = e.idleRpm + playerInput.throttle * (e.redlineRpm * 0.85 - e.idleRpm);
        car.vehicle.drivetrain.rpm += (target - car.vehicle.drivetrain.rpm) * 0.08;
      }
    }
    for (const car of active) {
      car.prevPos.copyFrom(car.vehicle.node.position);
      car.prevRot.copyFrom(car.vehicle.node.rotationQuaternion!);
    }
    if (this.world.forest) this.checkTrees(active);
    this.world.stepPhysics();
    for (const car of active) this.track(car, dt);
    if (this.phase === "racing") {
      this.checkPickups(active);
      if (!this.player.finished && !this.player.eliminated) {
        this.weapons?.recharge(dt);
        this.booster.recharge(dt);
      }
    }
    if (this.config.mode === "elimination") this.checkElimination();
    if (this.config.mode === "drift" && this.phase === "racing" && !this.player.finished) this.scoreDrift(dt);
    this.rubberBand();
    this.recorder?.sample(this.time - this.ghostLapStart, this.player.vehicle.node);
    this.steps++;
    this.replay.sample(this.time, active);
    if (this.onSnapshot && this.steps % SNAPSHOT_STEPS === 0) this.onSnapshot(this.snapshot());
  }

  private readonly netPos = new Vector3();
  private readonly netRot = new Quaternion();

  /**
   * Another player's car: placed where its driver's states say it was a
   * moment ago (INTERP_DELAY), as an animated body so the physics still
   * makes it push cars it touches. Wheels, engine and lights follow the state.
   */
  private driveRemote(car: RaceCar): void {
    const r = car.remote!;
    const v = car.vehicle;
    const body = v.body;
    if (r.teleporting) {
      body.setPrestepType(PhysicsPrestepType.DISABLED);
      r.teleporting = false;
    }
    const s = r.sample(this.time - INTERP_DELAY, this.netPos, this.netRot);
    if (!s) return; // nothing heard yet: it waits on the grid
    const node = v.node;
    if (Vector3.DistanceSquared(node.position, this.netPos) > 15 * 15) {
      // A reset or the Space bubble: move it there at once.
      node.position.copyFrom(this.netPos);
      node.rotationQuaternion!.copyFrom(this.netRot);
      node.computeWorldMatrix(true);
      body.setPrestepType(PhysicsPrestepType.TELEPORT);
      // (A teleport keeps the velocity: it must not carry the car on from there.)
      body.setLinearVelocity(Vector3.Zero());
      body.setAngularVelocity(Vector3.Zero());
      r.teleporting = true;
    } else body.setTargetTransform(this.netPos, this.netRot);
    v.speed = s.sp;
    v.absSpeed = Math.hypot(s.v[0], s.v[1], s.v[2]);
    v.steerAngle = s.st;
    for (const w of v.wheels) {
      w.steerAngle = w.front ? s.st : 0;
      w.rollSpeed = s.sp;
    }
    v.drivetrain.rpm = s.rpm;
    v.drivetrain.gear = s.g;
    v.appliedThrottle = s.th;
    v.appliedBrake = s.br;
    v.boostTime = s.b ? 0.2 : 0;
    if (car.fly) car.fly.remote = !!s.fl;
  }

  /** The player's car state, for the other players. */
  snapshot(): CarSnapshot {
    const car = this.player;
    const v = car.vehicle;
    const p = v.node.position;
    const q = v.node.rotationQuaternion!;
    const vel = v.body.getLinearVelocity();
    const r = (x: number, k = 1000) => Math.round(x * k) / k;
    return {
      t: r(this.time, 10000),
      p: [r(p.x), r(p.y), r(p.z)],
      q: [r(q.x, 10000), r(q.y, 10000), r(q.z, 10000), r(q.w, 10000)],
      v: [r(vel.x, 100), r(vel.y, 100), r(vel.z, 100)],
      sp: r(v.speed, 100),
      st: r(v.steerAngle),
      rpm: Math.round(v.rpm),
      g: v.gear,
      th: r(v.appliedThrottle, 100),
      br: r(v.appliedBrake, 100),
      b: v.boostTime > 0 ? 1 : 0,
      ...(car.fly?.flying ? { fl: 1 as const } : {}),
      pr: r(car.state.progress, 100),
      lp: car.lapsDone,
      bl: r(car.bestLap),
      ft: car.finished ? r(car.finishTime) : 0,
    };
  }

  /** A state from another player (online). */
  receiveRemote(netId: string, s: CarSnapshot): void {
    this.cars.find((c) => c.remote?.netId === netId)?.remote!.push(s);
  }

  /** Another player left the race: their car disappears. */
  removeRemote(netId: string): void {
    const car = this.cars.find((c) => c.remote?.netId === netId);
    if (!car || car.eliminated) return;
    car.eliminated = true;
    this.eliminatedOrder.push(car);
    this.retire(car);
    this.onMessage(`${car.name} left the race`);
  }

  /** Ids of the other players still in this race */
  get remoteIds(): string[] {
    return this.cars.filter((c) => c.remote && !c.eliminated).map((c) => c.remote!.netId);
  }

  /** At the end of each lap of the leader, the last car still running is knocked out. */
  private checkElimination(): void {
    const active = this.activeCars;
    const leaderLaps = Math.max(...active.map((c) => c.lapsDone));
    if (leaderLaps <= this.eliminationLap || active.length < 2) return;
    this.eliminationLap = leaderLaps;
    const last = [...active].sort((a, b) => a.state.progress - b.state.progress)[0];
    this.eliminate(last);
    if (last.isPlayer) this.playerFinished();
    else if (this.activeCars.length === 1 && !this.player.eliminated) {
      this.player.finished = true;
      this.player.finishTime = this.time;
      this.finishOrder.push(this.player);
      this.playerFinished();
    }
  }

  private eliminate(car: RaceCar): void {
    car.eliminated = true;
    this.eliminatedOrder.push(car);
    this.onEliminated(car.name, car.isPlayer);
    if (car.isPlayer) return; // the player keeps driving the cool-down lap
    this.retire(car);
  }

  /** Takes a car off the road: hidden, silent, out of the physics. */
  private retire(car: RaceCar): void {
    car.fly?.stop();
    car.engine?.stop();
    car.engine = null;
    car.particles?.dispose();
    car.particles = null;
    car.vehicle.node.setEnabled(false);
    car.pose.setEnabled(false);
    const p = car.vehicle.node.position;
    car.vehicle.teleport(new Vector3(p.x, p.y - 400, p.z), car.vehicle.node.rotationQuaternion ?? Quaternion.Identity());
    car.vehicle.body.setMotionType(PhysicsMotionType.STATIC);
  }

  /** Drift points for the player: angle × speed × combo while sliding on the road. */
  private scoreDrift(dt: number): void {
    const v = this.player.vehicle;
    const d = this.drift;
    const angle = Math.abs(v.bodySlip) * (180 / Math.PI);
    d.angle = angle;
    const onRoad = v.wheels.every((w) => !w.grounded || w.surface === "asphalt" || w.surface === "curb");
    const sliding = !v.fly && v.absSpeed > 9 && angle > 12 && angle < 100 && v.speed > 0;
    if (!onRoad || v.lastImpactImpulse > 2500) {
      if (d.chain > 0) d.lastFail = this.time;
      d.chain = 0;
      d.combo = 1;
      d.active = false;
      return;
    }
    if (sliding) {
      d.active = true;
      this.driftCalm = 0;
      d.chain += dt * v.absSpeed * 3.6 * Math.min(angle, 60) * 0.06 * d.combo;
      d.combo = Math.min(5, d.combo + dt * 0.25);
    } else if (d.active) {
      this.driftCalm += dt;
      // A short straightening between two slides keeps the combo going.
      if (this.driftCalm > 0.9) {
        d.score += Math.round(d.chain);
        d.lastBank = Math.round(d.chain);
        d.lastBankTime = this.time;
        d.chain = 0;
        d.active = false;
        d.combo = Math.max(1, d.combo * 0.6);
      }
    } else {
      d.combo = Math.max(1, d.combo - dt * 0.2);
    }
  }

  /** Boost pads and puddles for every car, coins for the player. */
  private checkPickups(active: RaceCar[]): void {
    for (const car of active) {
      if (car.finished || car.remote) continue;
      // (Flying over it all: no water, no fire, no boost pads.)
      if (car.fly?.flying) {
        car.puddle = -1;
        car.inFire = false;
        continue;
      }
      const puddle = this.hazards.puddleAt(car.state.trackIndex, car.state.lateral);
      const pi = puddle ? this.hazards.puddles.indexOf(puddle) : -1;
      if (puddle && pi !== car.puddle) {
        if (puddle.full) car.vehicle.hitWater(PUDDLE_SLOWDOWN);
        if (car.isPlayer) this.audio.splash(Math.min(1, car.vehicle.absSpeed / 30) * (puddle.full ? 1 : 0.6));
        this.splashBurst(car, puddle.full ? 60 : 35);
      }
      car.puddle = pi;
      const fire = this.hazards.inFire(car.state.trackIndex);
      if (car.isPlayer && fire && !car.inFire && car.vehicle.absSpeed > 3) {
        const len = (this.hazards.fireK1 - this.hazards.fireK0) * this.world.spline.spacing;
        this.audio.fireRoar(Math.min(4, Math.max(1.2, len / car.vehicle.absSpeed)));
      }
      car.inFire = fire;
      const pad = this.pickups.padAt(car.state.trackIndex, car.state.lateral);
      if (!pad) continue;
      const v = car.vehicle;
      const fresh = v.boostTime < BOOST_TIME - 0.3;
      v.startBoost(BOOST_TIME);
      if (car.isPlayer && fresh) this.onBoost();
    }
    const p = this.player;
    if (p.finished || p.eliminated) return;
    const radius = 1.15 + p.def.body.width / 2;
    const got = this.pickups.collect(p.vehicle.node.position, p.state.trackIndex, radius, this.time);
    if (got.length) this.onCoins(got);
  }

  /**
   * Forest: a car running into a fallen tree is thrown over it: up into the
   * air, sideways towards the roots and tumbling, losing much of its speed.
   * It may land off the road (then it is put back). A slow touch just stops
   * against the trunk.
   */
  private checkTrees(active: RaceCar[]): void {
    const forest = this.world.forest!;
    for (const car of active) {
      if (car.remote || this.time - car.treeHit < 1.5) continue;
      const v = car.vehicle;
      const m = v.node.getWorldMatrix();
      const fwd = Vector3.TransformNormal(Vector3.Forward(), m).normalize();
      const right = Vector3.TransformNormal(Vector3.Right(), m).normalize();
      const vel = v.body.getLinearVelocity();
      // Look a few hundredths of a second ahead: throw it before the bumper digs into the trunk.
      const at = v.node.position.add(vel.scale(0.05));
      const b = car.def.body;
      const bottom = at.y - car.def.cogHeight + b.rideHeight;
      const tree = forest.treeHit(at, fwd, right, b.length / 2, b.width / 2, bottom, car.state.trackIndex);
      if (!tree) continue;
      car.treeHit = this.time;
      const speed = v.absSpeed;
      if (speed < 6) continue;
      const s = this.world.spline.sample(car.state.trackIndex);
      const out = new Vector3(s.right.x, 0, s.right.z).normalize().scaleInPlace(tree.side);
      const dv = new Vector3(-vel.x * 0.4, Math.min(8.5, 3.5 + speed * 0.13), -vel.z * 0.4).addInPlace(out.scale(Math.min(6, 1.5 + speed * 0.1)));
      const spin = fwd.scale(tree.side * (1.8 + speed * 0.04)).addInPlace(new Vector3(0, (Math.random() - 0.5) * 3, 0)).addInPlace(right.scale(-1.2));
      v.kick(dv, spin);
      car.ai?.clearStuck();
      if (car.isPlayer) {
        this.audio.impact(1);
        this.input.rumble(1, 450);
        this.onMessage("🌲 Fallen tree! Drive round it on the other side");
      }
    }
  }

  /** Water thrown up by all four wheels of a car (only near the camera). */
  private splashBurst(car: RaceCar, amount: number): void {
    const cam = this.world.camera.camera.position;
    const v = car.vehicle;
    if (Vector3.DistanceSquared(v.position, cam) > 90 * 90) return;
    for (const w of v.wheels) if (w.grounded) this.hazards.splashAt(w.contactPoint, v.absSpeed, amount);
  }

  private track(car: RaceCar, dt: number): void {
    const spline = this.world.spline;
    const p = car.vehicle.node.position;
    // Space: in the black hole or flying back from the white hole, nothing counts
    // until it lands; then the way it was carried counts as driven.
    const hole = this.blackHole;
    if (hole?.riding(car)) {
      // Out in space the camera holds right behind the car (far too fast to trail it).
      if (car.isPlayer && (hole.takeJump(car) || hole.flying(car))) this.world.camera.snap();
      if (car.vehicle.carried) return;
      const from = hole.land(car)!;
      const landed = spline.nearest(p.x, p.y, p.z);
      car.state.progress += spline.delta(from, landed.dist);
      car.lastDist = landed.dist;
      car.state.trackIndex = landed.index;
      car.state.lateral = landed.lateral;
      car.upsideDown = 0;
      car.ai?.clearStuck();
      return;
    }
    const near = spline.nearest(p.x, p.y, p.z, car.state.trackIndex, 25);
    const delta = spline.delta(car.lastDist, near.dist);
    car.lastDist = near.dist;
    car.state.trackIndex = near.index;
    car.state.lateral = near.lateral;
    if (car.remote) {
      this.trackRemote(car);
      return;
    }
    if (this.phase === "countdown") return;
    if (!car.finished) car.state.progress += delta;

    // Checkpoints (player): split time against the best lap of this race.
    if (car.isPlayer && !car.finished && this.phase === "racing") {
      const cps = this.world.trackside.checkpoints;
      const lapDist = car.state.progress - car.lapsDone * spline.length;
      while (this.cpNext < cps.length && lapDist >= cps[this.cpNext].dist) {
        const split = this.time - car.lapStart;
        const best = this.bestSplits?.[this.cpNext];
        this.lapSplits[this.cpNext] = split;
        this.world.trackside.trigger(this.cpNext);
        this.onCheckpoint(this.cpNext, cps.length, split, best === undefined ? null : split - best);
        this.cpNext++;
      }
    }

    // Lap completed?
    const lapsNow = Math.floor(car.state.progress / spline.length);
    if (lapsNow > car.lapsDone && !car.finished) {
      car.lapsDone = lapsNow;
      const lapTime = this.time - car.lapStart;
      car.lapStart = this.time;
      car.lapTimes.push(lapTime);
      const best = car.bestLap === 0 || lapTime < car.bestLap;
      if (best) car.bestLap = lapTime;
      if (car.isPlayer) {
        this.pickups.respawn();
        if (best && this.lapSplits.length) this.bestSplits = this.lapSplits.slice();
        this.lapSplits = [];
        this.cpNext = 0;
        this.onLap(car.lapsDone, lapTime, best);
        if (this.recorder) {
          const frames = this.recorder.finish(lapTime, car.def.id);
          if (frames && (!this.bestGhostCandidate || lapTime < this.bestGhostCandidate.lapTime)) this.bestGhostCandidate = frames;
          this.ghostLapStart = this.time;
          // A new best lap becomes the ghost for the following laps straight away.
          if (frames && (!this.ghost || lapTime < this.ghostLapTime)) {
            this.ghost?.dispose();
            this.ghost = new Ghost(this.world.scene, getCar(frames.carId), frames, this.world.spline);
            this.ghostLapTime = lapTime;
          }
        }
      }
      if (car.lapsDone >= this.config.laps && this.config.mode !== "elimination") {
        car.finished = true;
        car.finishTime = this.time;
        this.finishOrder.push(car);
        if (car.isPlayer) this.playerFinished();
      }
    }

    // Space: past the finish line on the Moon, the bubble carries a car still
    // racing back to the start on the Earth (the last lap ends on the Moon).
    if (this.world.space && !car.finished && near.dist >= BUBBLE_DIST && near.dist < BUBBLE_DIST + 90) {
      this.beamToEarth(car, near.lateral, near.dist);
      return;
    }

    // Upside down or far outside the track -> reset.
    const up = car.vehicle.node.getWorldMatrix().getRow(1)!;
    if (up.y < 0.3 && car.vehicle.absSpeed < 3) car.upsideDown += dt;
    else car.upsideDown = 0;
    // (Forest: thrown over the fence by a fallen tree, the car is among the trees.)
    const lostLat = this.world.forest ? 1.5 : 6;
    const lost = Math.abs(near.lateral) > spline.sample(near.index).width / 2 + this.world.def.runoff + lostLat || p.y < near.roadY - 12;
    // (Tornado: carried off the road on purpose; it is put back by itself.)
    if (car.vehicle.carried) car.upsideDown = 0;
    else if (car.upsideDown > 2 || lost) this.resetCar(car);

    // Wrong way (player only)
    if (car.isPlayer && !car.finished && !car.vehicle.carried) {
      const s = spline.sample(near.index);
      const vel = car.vehicle.body.getLinearVelocity();
      const along = vel.x * s.tangent.x + vel.z * s.tangent.z;
      // Sent backwards (Backwards): the wrong way all the time it lasts, online too
      // (there it lasts 3 s, too short and slow for the usual check).
      if (car.vehicle.rollTime > 0) this.wrongWayTimer = 2;
      else this.wrongWayTimer = along < -3 ? this.wrongWayTimer + dt : Math.max(0, this.wrongWayTimer - dt * 2);
      this.wrongWay = this.wrongWayTimer > 1.5;
    }
  }

  /** Another player's race: distance, laps and finish as their game counted them. */
  private trackRemote(car: RaceCar): void {
    const s = car.remote!.latest;
    if (!s) return;
    car.state.progress = s.pr;
    car.lapsDone = s.lp;
    car.bestLap = s.bl;
    if (s.ft > 0 && !car.finished) {
      car.finished = true;
      car.finishTime = s.ft;
      this.finishOrder.push(car);
    }
  }

  private rubberBand(): void {
    const rb = this.config.difficulty.rubberBand;
    for (const car of this.cars) {
      if (!car.ai) continue;
      if (this.player.finished) {
        car.ai.catchUp = 1;
        continue;
      }
      const gap = car.state.progress - this.player.state.progress;
      if (gap > 0) car.ai.catchUp = 1 - rb * Math.min(1, gap / 160) * 0.12;
      else car.ai.catchUp = 1 + rb * Math.min(1, -gap / 220) * 0.03;
    }
  }

  private playerFinished(): void {
    if (this.finishAnnounced) return;
    this.finishAnnounced = true;
    this.phase = "finished";
    // Bank a drift in progress.
    if (this.drift.chain > 0) {
      this.drift.score += Math.round(this.drift.chain);
      this.drift.chain = 0;
    }
    // An AI chauffeur takes over for the cool-down lap.
    const p = this.player;
    p.ai = new AIDriver(p.state, this.world.line, this.world.spline, { ...this.config.difficulty, aiPace: 0.6, aiMistakes: 0 }, {
      name: "You",
      skill: 1,
      aggression: 0,
      lineBias: 0,
    });
    p.vehicle.assists = { ...p.vehicle.assists, abs: true, tcs: true, stability: 1, steering: 0, autoGearbox: true };
    p.vehicle.keyAssist = false;
    p.fly?.land();
    this.onFinish(this.results());
  }

  results(): RaceResult[] {
    const unfinished = this.cars.filter((c) => !c.finished && !c.eliminated).sort((a, b) => b.state.progress - a.state.progress);
    // By finish time: another player's finish may be heard a moment after a later one.
    const finished = this.finishOrder.filter((c) => !c.eliminated).sort((a, b) => a.finishTime - b.finishTime);
    const order = [...finished, ...unfinished, ...[...this.eliminatedOrder].reverse()];
    const leader = order[0];
    return order.map((c, i) => ({
      position: i + 1,
      name: c.name,
      carName: c.def.name,
      isPlayer: c.isPlayer,
      // Unfinished cars get an estimated time from their remaining distance.
      time: c.finished
        ? c.finishTime
        : this.time + Math.max(0, leader.state.progress - c.state.progress) / Math.max(20, c.vehicle.absSpeed || 30),
      bestLap: c.bestLap,
      finished: c.finished,
      eliminated: c.eliminated,
    }));
  }

/** Player input after the control aids: steering limiter and braking assist. */
  private playerAids(car: RaceCar, input: VehicleInput): VehicleInput {
    const v = car.vehicle;
    const mode = this.config.steeringLimiter ?? "auto";
    v.keyAssist = mode === "on" || (mode === "auto" && !this.input.analogSteering);
    this.brakeAssistActive = false;
    const assist = this.playerAssists.braking;
    if (assist <= 0 || this.phase !== "racing" || v.speed < 8) return input;
    // Brake if faster than the racing line allows a little way ahead
    // (about 0.35 s of reaction), so the driver only has to steer.
    const spline = this.world.spline;
    const look = Math.round((v.speed * 0.35) / spline.spacing);
    const k = (car.state.trackIndex + look) % spline.count;
    const allowed = Math.min(this.world.line.speedAt(car.state.trackIndex), this.world.line.speedAt(k)) * 1.03;
    const over = v.speed - allowed;
    if (over <= 0) return input;
    const out = this.assistedInput;
    Object.assign(out, input);
    out.brake = Math.max(input.brake, Math.min(1, (over / 4) * assist));
    out.throttle = input.throttle * Math.max(0, 1 - over / 2);
    this.brakeAssistActive = out.brake > 0.1;
    return out;
  }

  private readonly assistedInput: VehicleInput = emptyInput();

  /** Night: how bright a car's light pool on the road is (0: none; the player has a real headlight where the scene gives one). */
  private beamFor(isPlayer: boolean): number {
    const env = this.world.env;
    return env.darkness >= 0.5 && !(isPlayer && env.headlight) ? (isPlayer ? 0.55 : 0.32) : 0;
  }

  resetCar(car: RaceCar): void {
    const spline = this.world.spline;
    // (Never into the stretch with no road: Space.)
    const idx = spline.onRoad((car.state.trackIndex - 3 + spline.count) % spline.count);
    const s = spline.sample(idx);
    // (Forest: never onto a fallen tree, always in the free lane beside it.)
    const line = this.world.line;
    const lat = Math.max(line.lo[idx], Math.min(line.hi[idx], car.ai ? line.offsets[idx] : 0));
    const pos = new Vector3(s.pos.x + s.right.x * lat, s.pos.y + s.right.y * lat + car.def.cogHeight + 0.4, s.pos.z + s.right.z * lat);
    const rot = lookRotation(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z), new Vector3(s.up.x, s.up.y, s.up.z));
    car.fly?.stop();
    car.vehicle.teleport(pos, rot);
    car.lastDist = s.dist;
    car.state.trackIndex = idx;
    car.upsideDown = 0;
    if (car.isPlayer) {
      this.world.camera.snap();
      this.input.reset();
      for (let i = 0; i < 4; i++) this.world.skids.lift(`${car.id}${i}`);
    }
  }

  /**
   * Space: moves a car from the bubble on the Moon to the start on the Earth,
   * at the same speed and in the same lane, a little past the start line.
   * Its progress counts the stretch with no road as driven.
   */
  private beamToEarth(car: RaceCar, lateral: number, fromDist: number): void {
    const spline = this.world.spline;
    const L = spline.length;
    const base = spline.startDist + ARRIVAL_DIST + Math.max(0, fromDist - BUBBLE_DIST);
    const place = (extra: number, l: number) => {
      const k = spline.indexAt(base + extra);
      const s = spline.sample(k);
      const right = new Vector3(s.right.x, s.right.y, s.right.z);
      const up = new Vector3(s.up.x, s.up.y, s.up.z);
      const room = s.width / 2 - 1.6;
      const lat = Math.max(-room, Math.min(room, l));
      const pos = new Vector3(s.pos.x, s.pos.y, s.pos.z).addInPlace(right.scale(lat)).addInPlace(up.scale(car.def.cogHeight + 0.1));
      // Room to the nearest car (other cars may be passing the start: never on top of one).
      let clear = Infinity;
      for (const o of this.runningCars) if (o !== car) clear = Math.min(clear, Vector3.Distance(o.vehicle.node.position, pos));
      return { k, s, lat, pos, up, clear };
    };
    // The same lane and distance if it is free, else the nearest free spot (a little further on or across).
    let best = place(0, lateral);
    if (best.clear < 7) {
      search: for (const extra of [0, 8, 16, 24, 32, 40]) {
        for (const l of [lateral, lateral - 4.5, lateral + 4.5, lateral - 9, lateral + 9, 0]) {
          const c = place(extra, l);
          if (c.clear >= 7) {
            best = c;
            break search;
          }
          if (c.clear > best.clear) best = c;
        }
      }
    }
    const { k, s, lat, pos, up } = best;
    const tangent = new Vector3(s.tangent.x, s.tangent.y, s.tangent.z);
    const rot = lookRotation(tangent, up);
    const v = car.vehicle;
    v.teleport(pos, rot, tangent.scale(Math.max(0, v.speed)));
    car.state.progress += ((((s.dist - fromDist) % L) + L) % L);
    car.lastDist = s.dist;
    car.state.trackIndex = k;
    car.state.lateral = lat;
    car.prevPos.copyFrom(pos);
    car.prevRot.copyFrom(rot);
    car.pose.position.copyFrom(pos);
    car.pose.rotationQuaternion?.copyFrom(rot);
    car.upsideDown = 0;
    car.ai?.clearStuck();
    for (let i = 0; i < 4; i++) this.world.skids.lift(`${car.id}${i}`);
    const cam = this.world.camera.camera.position;
    const near = car.isPlayer || Vector3.DistanceSquared(pos, cam) < 150 * 150;
    this.world.space?.beam(near);
    if (car.isPlayer) {
      this.world.camera.snap();
      this.audio.bubble();
      this.onBubble();
    }
  }

  /** Lets the AI drive the player's car (used by automated tests and demos). */
  enableAutopilot(pace = 0.95): void {
    this.player.vehicle.keyAssist = false;
    const p = this.player;
    p.ai = new AIDriver(p.state, this.world.line, this.world.spline, { ...this.config.difficulty, aiPace: pace, aiMistakes: 0 }, {
      name: p.name,
      skill: 1,
      aggression: 0.5,
      lineBias: 0,
    });
  }

  /** The car the player's weapon would hit now (null: none in range). */
  get weaponTarget(): RaceCar | null {
    const w = this.weapons;
    if (!w) return null;
    if (hitsAll(w.kind)) return this.weaponVictims[0] ?? null;
    // Online, Fire goes to the leader, however far ahead.
    if (this.config.online && w.kind === "fire") return Weapons.leaderAhead(this.player, this.cars);
    return Weapons.targetFor(this.player, this.cars, this.world.spline.length);
  }

  /** Every other car still racing (Dabcha); online, only the cars ahead of the player. */
  private get weaponVictims(): RaceCar[] {
    if (this.config.online) return Weapons.carsAhead(this.player, this.cars);
    return this.cars.filter((c) => c !== this.player && !c.eliminated && !c.finished);
  }

  /** Fires the player's weapon at the car ahead. */
  fireWeapon(): "fired" | "charging" | "noTarget" | "none" {
    const w = this.weapons;
    if (!w || this.phase !== "racing" || this.player.finished || this.player.eliminated) return "none";
    if (!w.ready || w.busy) return "charging";
    if (hitsAll(w.kind)) {
      const all = this.weaponVictims;
      if (!all.length) return "noTarget";
      w.fireAll(this.player, all);
      // The others are told exactly who dances, so every screen agrees.
      if (this.config.online) this.onShot?.(w.kind, "*", all.flatMap((c) => (c.remote ? [c.remote.netId] : [])));
      return "fired";
    }
    const target = this.weaponTarget;
    if (!target) return "noTarget";
    w.fire(this.player, target);
    if (target.remote) this.onShot?.(w.kind, target.remote.netId);
    return "fired";
  }

  /**
   * Online: player `from` threw their weapon at player `to` (this player or
   * another one). It flies here too; when it lands on this player's car, the
   * car is held.
   */
  receiveShot(from: string, kind: WeaponId, to: string, targets?: string[]): void {
    const w = this.remoteWeapons.get(kind);
    const you = this.config.online?.you;
    if (!w || !you || this.phase !== "racing") return;
    const car = (id: string) => (id === you ? this.player : this.cars.find((c) => c.remote?.netId === id));
    const source = car(from);
    if (!source || source.eliminated) return;
    if (hitsAll(kind)) {
      // The players the thrower picked (those ahead of them); from an older game, everyone but them.
      const hit = targets ? new Set(targets) : null;
      const all = this.cars.filter((c) => c !== source && !c.eliminated && !c.finished && (!hit || hit.has(c === this.player ? you : (c.remote?.netId ?? ""))));
      if (!all.length) return;
      w.fireAll(source, all);
      if (all.includes(this.player)) this.onHitByPlayer(kind, source.name);
      return;
    }
    const target = car(to);
    if (!target || source === target || target.eliminated || target.finished) return;
    w.fireFrom(source, target);
  }

  /** How long a weapon hit holds a car in this race (s; undefined: each weapon's own time) */
  get weaponEffectTime(): number | undefined {
    return this.config.online ? ONLINE_EFFECT_TIME : undefined;
  }

  /** Fires the booster: a hard push forward for a few seconds. */
  useBooster(): "boosted" | "charging" | "none" {
    if (this.phase !== "racing" || this.player.finished || this.player.eliminated) return "none";
    if (!this.booster.use()) return "charging";
    this.player.vehicle.startBoost(BOOSTER_TIME, BOOSTER_ACCEL);
    return "boosted";
  }

  /** NEXUS R-1: takes off, or comes down again. */
  useFly(): FlyResult {
    const p = this.player;
    if (!p.fly || this.phase !== "racing" || p.finished || p.eliminated) return "none";
    return p.fly.press();
  }

  resetPlayer(): void {
    if (this.phase === "racing") this.resetCar(this.player);
  }

  get playerPosition(): number {
    if (this.player.eliminated) return this.activeCars.length + 1;
    const sorted = [...this.activeCars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.state.progress - a.state.progress;
    });
    return sorted.indexOf(this.player) + 1;
  }

  /** Switches the player's headlights; returns whether they are now on. */
  toggleHeadlights(): boolean {
    const v = this.player.visual;
    v.setHeadlights(!v.headlightsOn);
    return v.headlightsOn;
  }

  get currentLapTime(): number {
    return this.phase === "countdown" ? 0 : this.time - this.player.lapStart;
  }

  /** Seconds ahead (-) or behind (+) the ghost at the same point of the lap; null without a ghost. */
  get ghostDelta(): number | null {
    if (!this.ghost || this.phase === "countdown" || this.player.finished) return null;
    const lapDist = this.player.state.progress - this.player.lapsDone * this.world.spline.length;
    const t = this.ghost.timeAt(lapDist);
    return t === null ? null : this.currentLapTime - t;
  }

  /** Rendering-rate work: visuals, effects, camera, audio. */
  private frameUpdate(dt: number): void {
    const w = this.world;
    const cam = w.camera.camera.position;
    const alpha = Math.min(1, this.accumulator / PHYSICS_DT);
    for (const car of this.runningCars) {
      const n = car.vehicle.node;
      // A teleport (reset, grid) is not interpolated.
      if (Vector3.DistanceSquared(car.prevPos, n.position) > 25) {
        car.prevPos.copyFrom(n.position);
        car.prevRot.copyFrom(n.rotationQuaternion!);
      }
      Vector3.LerpToRef(car.prevPos, n.position, alpha, car.pose.position);
      Quaternion.SlerpToRef(car.prevRot, n.rotationQuaternion!, alpha, car.pose.rotationQuaternion!);
    }
    w.aimHeadlight(this.player.visual);
    for (const car of this.runningCars) {
      car.visual.sync(car.vehicle, dt);
      const v = car.vehicle;
      // Skid marks
      for (let i = 0; i < 4; i++) {
        const wh = v.wheels[i];
        const key = `${car.id}${i}`;
        if (wh.grounded && wh.tire.sliding > 0.35 && SURFACES[wh.surface].skids) {
          const side = Vector3.TransformNormal(Vector3.Right(), v.node.getWorldMatrix()).normalize();
          w.skids.add(key, wh.contactPoint, side, wh.contactNormal, car.def.wheelWidth * 0.9, (wh.tire.sliding - 0.25) * 0.9);
        } else w.skids.lift(key);
      }
      // Spray while driving through water
      if (car.puddle >= 0 || this.leaks?.inPuddle(car)) this.splashBurst(car, 900 * dt);
      // Particles only near the camera
      if (car.particles) {
        if (car.isPlayer || Vector3.DistanceSquared(v.position, cam) < 90 * 90) car.particles.update(v);
      }
      // Engine sound
      if (car.engine) {
        const d = Vector3.Distance(v.position, cam);
        const vol = car.isPlayer ? 0.55 : Math.min(0.5, 0.5 * Math.max(0, 1 - d / 160));
        car.engine.update(v.rpm, v.appliedThrottle, vol, v.drivetrain.limiterCut);
        car.engine.setPosition(v.position.x, v.position.y, v.position.z);
      }
      // Impacts
      if (v.lastImpactImpulse > 2500) {
        const strength = Math.min(1, v.lastImpactImpulse / 25000);
        if (Vector3.DistanceSquared(v.lastImpactPoint, cam) < 80 * 80) w.sparks.burst(v.lastImpactPoint, v.lastImpactImpulse);
        this.applyDamage(car, v.lastImpactPoint, strength);
        if (car.isPlayer && this.impactCooldown <= 0) {
          this.audio.impact(strength);
          this.input.rumble(strength, 160);
          this.impactCooldown = 0.25;
        }
      }
      v.lastImpactImpulse = 0;
    }
    this.impactCooldown -= dt;
    w.skids.flush();
    if (this.player.fly) this.player.fly.climb = this.phase === "racing" && !this.inputLocked && this.input.flyHeld;
    for (const car of this.runningCars) car.fly?.frame(dt);

    const pv = this.player.vehicle;
    w.camera.update(pv, dt, this.input.lookBack, this.player.pose);
    w.updateEnvironment(dt, pv.position);
    const camM = w.camera.camera.getWorldMatrix();
    const f = Vector3.TransformNormal(Vector3.Forward(), camM);
    this.audio.setListener(cam.x, cam.y, cam.z, f.x, f.y, f.z);
    let offroad = 0;
    for (const wh of pv.wheels) if (wh.grounded && SURFACES[wh.surface].roughness > 0.03) offroad += 0.25;
    this.audio.updateRaceLayers(pv.absSpeed, pv.slideAmount, offroad);
    // Pyramids: tell the player once when they first drive onto sand (then not again for a while).
    if (w.sand) {
      const onSand = pv.wheels.some((wh) => wh.grounded && wh.surface === "sandRoad");
      this.sandTimer -= dt;
      if (onSand && !this.onSandBefore && this.sandTimer <= 0 && pv.absSpeed > 8 && this.phase === "racing") {
        this.sandTimer = 6;
        this.onSand();
      }
      this.onSandBefore = onSand;
    }
    this.ghost?.update(this.time - this.ghostLapStart);
    this.pickups.update(dt, this.time);
    this.hazards.update(dt);
    const exposed = this.exposedCars;
    this.lava?.update(dt, exposed, this.player, this.phase === "racing");
    this.popcorn?.update(dt, exposed, this.player, this.phase === "racing");
    this.asteroids?.update(dt, exposed, this.player, this.phase === "racing");
    this.blackHole?.update(dt, this.runningCars, this.player, this.phase === "racing", this.world.camera.camera.position);
    this.rocks?.update(dt, exposed, this.player, this.phase === "racing");
    this.leaks?.update(dt, exposed, this.phase === "racing");
    this.weapons?.update(dt);
    for (const w of this.remoteWeapons.values()) w.update(dt);
    this.guide?.update(this.player.state.trackIndex, pv.absSpeed, this.phase !== "finished" && !this.player.ai);
  }

  /** Dents (visual damage) and, on harder difficulties, mechanical damage. */
  private applyDamage(car: RaceCar, worldPoint: Vector3, strength: number): void {
    const mode = this.config.difficulty.damage;
    if (mode === "off" || strength < 0.12) return;
    const inv = car.vehicle.node.getWorldMatrix().clone().invert();
    car.visual.damage(Vector3.TransformCoordinates(worldPoint, inv), strength);
    car.damage = Math.min(1, car.damage + strength * 0.35);
    if (!car.isPlayer || mode === "visual") return;
    const maxLoss = mode === "full" ? 0.3 : 0.12;
    car.vehicle.powerScale = 1 - maxLoss * car.damage;
    if (mode === "full") car.vehicle.steerBias = 0.025 * car.damage * (car.id.length % 2 ? 1 : -1);
  }

  dispose(): void {
    this.weapons?.dispose(); // first: it puts grown or dancing cars back as they were
    for (const w of this.remoteWeapons.values()) w.dispose();
    this.remoteWeapons.clear();
    this.audio.stopDance();
    for (const car of this.cars) {
      car.fly?.dispose();
      car.engine?.stop();
      car.particles?.dispose();
      car.visual.dispose();
      car.vehicle.body.dispose();
      car.vehicle.node.dispose();
      car.pose.dispose();
    }
    this.ghost?.dispose();
    this.guide?.dispose();
    this.pickups.dispose();
    this.hazards.dispose();
    this.lava?.dispose();
    this.popcorn?.dispose();
    this.leaks?.dispose();
    this.asteroids?.dispose();
    this.blackHole?.dispose();
    this.rocks?.dispose();
    this.audio.stopRaceLayers();
  }
}

/** Tornado: the road and the ground beside it (with the sea or lava over it, where there is one), to find the river. */
function tornadoRoad(world: World): NonNullable<Weapons["road"]> {
  const env = world.def.environment;
  return {
    spline: world.spline,
    runoff: world.def.runoff,
    heightAt: world.terrain.heightAt,
    floor: Math.max(env.seaLevel ?? -Infinity, env.lavaLevel ?? -Infinity),
    // (Volcano: rivers of lava run beside the road, 0.55 m under it: the water goes over them.)
    overRoad: env.lavaLevel !== undefined ? -0.4 : -Infinity,
  };
}

const AI_PAINTS = ["#2e7d32", "#f5f5f5", "#6a1b9a", "#ef6c00", "#263238", "#00838f", "#ad1457", "#9e9d24"];
