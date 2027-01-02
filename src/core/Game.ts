import { Engine, TransformNode, Vector3 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import havokWasmUrl from "@babylonjs/havok/lib/esm/HavokPhysics.wasm?url";
import { World } from "./World";
import { SaveManager, type ChampionshipState, type Settings } from "../save/SaveManager";
import { Input } from "../input/Input";
import { AudioManager } from "../audio/AudioManager";
import { DynamicResolution, PRESETS, detectTier, isMobileDevice, type QualityPreset, type Tier } from "../graphics/Quality";
import { Menus, ordinal, type ResultsInfo, type SetupChoice, type SetupKind } from "../ui/Menus";
import { isCustomMap } from "../game/CustomMaps";
import { Hud } from "../ui/Hud";
import { RaceSession, type RaceConfig, type RaceMode } from "../game/RaceSession";
import { getTrack, TRACKS, type TimeOfDay, type Weather } from "../tracks/TrackDefinitions";
import { DIFFICULTIES } from "../game/Difficulty";
import { CarVisual } from "../vehicles/CarVisual";
import { findCar, getCar, type CarDef } from "../vehicles/CarDefinitions";
import { type CarBuild } from "../vehicles/CarBuild";
import { CAMERA_NAMES, OrbitShowcase } from "../graphics/Cameras";
import type { GhostData } from "../game/Ghost";
import { ReplayPlayer } from "../game/Replay";
import { CAREER, CAREER_EVENTS, CHAMPIONSHIPS, CHAMPIONSHIP_POINTS, CHAMPIONSHIP_RIVALS, lapTargets, starsFor, type CareerEvent, type ChampionshipDef } from "../game/Career";
import { surfaceGrip } from "../physics/Surfaces";
import { beginBoot, bootStage, finishBoot } from "./BootGuard";
import { showBanner } from "../ui/Banner";
import { formatTime } from "../ui/dom";
import { shapeAxis } from "../input/Filters";
import { COIN_KINDS } from "../game/Pickups";
import { SLEEP, weaponFor, type WeaponId } from "../game/WeaponDefs";
import { keyLabel } from "../input/Bindings";
import { FULL_UPGRADES } from "../vehicles/Upgrades";
import { myNetCarId, netBuild } from "../net/NetCar";
import { NetClient, serverUrl, type PlayerInfo, type PlayerJoin, type RaceSetup, type RoomInfo } from "../net/NetClient";
import type { LobbyScreen, OnlineScreen } from "../ui/Menus";
import { Account } from "../net/Account";

type State = "boot" | "menu" | "loading" | "race" | "paused" | "results" | "replay";

/** What the current race belongs to (decides rewards and what comes next). */
type Activity =
  | { kind: "quick" }
  | { kind: "timetrial" }
  | { kind: "career"; event: CareerEvent }
  | { kind: "championship"; def: ChampionshipDef }
  | { kind: "online" };

const STAR_PAY = [0.15, 0.45, 0.7, 1];

/** How often the Multiplayer screen asks for the room list (ms) */
const ROOM_LIST_REFRESH_MS = 3000;

const WEAPON_HIT_TEXT: Record<WeaponId, (name: string) => string> = {
  fire: (n) => `🔥 ${n} is trapped in fire!`,
  wind: (n) => `🌪️ ${n} is spinning!`,
  food: (n) => `🍔 ${n} ate too much!`,
  ice: (n) => `🧊 ${n} is frozen!`,
  electro: (n) => `⚡ ${n} is shocked!`,
  dabcha: () => "🕺 Dabcha! Everybody dance!",
  snow: (n) => `❄️ ${n} is buried in snow!`,
  human: (n) => `🏃 ${n} is a human now! Run!`,
  backwards: (n) => `⏪ ${n} is going backwards!`,
  tornado: (n) => `🌀 ${n} is thrown into the river!`,
  rocket: (n) => `🚀 ${n} was hit by a rocket!`,
  icecream: (n) => `🍦 ${n} is an ice cream now! It melts…`,
  sleep: (n) => `😴 ${n} is asleep in bed! Zzz…`,
};

/** Online: another player's weapon hit you */
const HIT_BY_TEXT: Record<WeaponId, (shooter: string) => string> = {
  fire: (n) => `🔥 ${n} set you on fire!`,
  wind: (n) => `🌪️ ${n} spun you round!`,
  food: (n) => `🍔 ${n} fed you a giant burger!`,
  ice: (n) => `🧊 ${n} froze you!`,
  electro: (n) => `⚡ ${n} shocked you!`,
  dabcha: (n) => `🕺 ${n} made you dance!`,
  snow: (n) => `❄️ ${n} buried you in snow!`,
  human: (n) => `🏃 ${n} turned you into a human! Run!`,
  backwards: (n) => `⏪ ${n} sent you backwards!`,
  tornado: (n) => `🌀 ${n} threw you into the river!`,
  rocket: (n) => `🚀 ${n} hit you with a rocket!`,
  icecream: (n) => `🍦 ${n} turned you into an ice cream!`,
  sleep: (n) => `😴 ${n} put you to bed! Zzz…`,
};

export class Game {
  private engine!: Engine;
  private havok: unknown;
  readonly save: SaveManager;
  readonly input = new Input();
  readonly audio = new AudioManager();
  private menus!: Menus;
  private hud: Hud | null = null;
  private world: World | null = null;
  private worldKey = "";
  private session: RaceSession | null = null;
  private state: State = "boot";
  private quality!: QualityPreset;
  private dynRes!: DynamicResolution;
  private showcaseNode: TransformNode | null = null;
  private showcaseCar: CarVisual | null = null;
  private showcase: OrbitShowcase | null = null;
  /** Turntable under the showcase car: it turns while the Garage is open */
  private showcaseSpin: TransformNode | null = null;
  private showcaseYaw = 0;
  /** The side of the car the Workshop shows (rad from its front; null: it keeps turning) */
  private showcaseFace: number | null = null;
  /** Place of the showcase car on the screen (see OrbitShowcase) */
  private showcaseFrame = { aside: 0, raised: 0, distance: 1 };
  /** A car is being built: the progress must not be replaced under it */
  private inWorkshop = false;
  private inGarage = false;
  /** The showcase car is a locked one: shown as a black silhouette */
  private showcaseLocked = false;
  /** Window tint and underglow on the turntable car (the Garage may be trying some on) */
  private showcaseLook: { carId: string; glass: string; glow: string | null; rim: string } | null = null;
  private setup: SetupChoice;
  private lastConfig: RaceConfig | null = null;
  private activity: Activity = { kind: "quick" };
  private targets: [number, number, number] | null = null;
  private lastResults: { info: ResultsInfo; actions: Parameters<Menus["showResults"]>[1] } | null = null;
  private replay: ReplayPlayer | null = null;
  private replayTick: (() => void) | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  /** The player's account (progress kept on the server), when logged in */
  private readonly account: Account;
  private building = false;
  /** Multiplayer: the server connection, and the screen showing it (if one is open) */
  private net: NetClient | null = null;
  private onlineScreen: OnlineScreen | null = null;
  private changeMeTimer: ReturnType<typeof setTimeout> | undefined;
  private roomsTimer: ReturnType<typeof setInterval> | undefined;
  private connecting: Promise<NetClient> | null = null;
  /** The car picked in an All cars room (any car, owned or not) */
  private onlineCar: string | null = null;
  private lobby: LobbyScreen | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly uiRoot: HTMLElement,
  ) {
    const store = window.localStorage;
    this.save = new SaveManager(store, isMobileDevice());
    this.account = new Account(store, this.save, isMobileDevice());
    // The account's progress may arrive from the server: not in the middle of a race.
    this.account.canReplace = () => (this.state === "menu" && !this.inWorkshop) || this.state === "boot";
    this.account.onReplaced = () => this.progressReplaced();
    const pr = this.save.data.progress;
    const g = this.save.data.garage;
    this.save.fixSelected();
    this.setup = {
      mode: "race",
      trackKey: TRACKS[0].key,
      carId: g.selected,
      paint: this.save.paintOf(g.selected),
      difficulty: pr.lastDifficulty,
      laps: pr.lastLaps,
      opponents: pr.lastOpponents,
      timeOfDay: "noon",
      weather: "clear",
    };
  }

  async start(): Promise<void> {
    // A previous start that never finished (the phone killed the tab, or it
    // hung): fall back to the lightest settings this time.
    const boot = beginBoot();
    if (boot.crashed && this.save.data.settings.quality !== "low") {
      this.save.data.settings.quality = "low";
      this.save.save();
      showBanner(`The last start did not finish (at “${boot.stage}”), so the graphics quality was set to Low. You can change it in Settings.`);
    } else if (boot.crashed && boot.attempts >= 3) {
      showBanner(`Roman Race keeps failing to start on this device (last step: “${boot.stage}”). Close other tabs and apps, then reload.`, "error");
    }
    bootStage("graphics");
    this.engine = new Engine(this.canvas, true, { stencil: true, preserveDrawingBuffer: false, powerPreference: "high-performance", antialias: false }, false);
    this.engine.enableOfflineSupport = false;
    this.menus = new Menus(this.uiRoot, this.save, () => this.audio.click(), this.account);
    this.account.onChange = () => this.menus.accountChanged();
    this.menus.showLoading("Starting engines");
    this.menus.setLoading(0.02, "Loading physics engine");
    this.engine.onContextLostObservable.add(() => showBanner("The graphics memory was reset by the device. If the screen stays black, reload the page.", "error"));
    this.startLoadingWatchdog();
    bootStage("physics engine");
    this.havok = await HavokPhysics({ locateFile: () => havokWasmUrl });

    this.applyQuality();
    if (this.save.recoveredFrom === "backup") console.warn("Save was damaged; restored the backup copy.");
    void (navigator.storage as StorageManager | undefined)?.persist?.().catch(() => false);

    this.input.createTouchControls(this.uiRoot);
    this.applySettings(this.save.data.settings);
    this.input.on("pause", () => (this.state === "replay" ? this.exitReplay() : this.togglePause()));
    this.input.on("camera", () => this.cycleCamera());
    this.input.on("reset", () => this.session?.resetPlayer());
    this.input.on("lights", () => this.toggleHeadlights());
    this.input.on("weapon", () => this.useWeapon());
    this.input.on("boost", () => this.useBooster());
    this.input.on("fly", () => this.useFly());

    // Audio can only start after a user gesture.
    const unlock = () => {
      this.audio.unlock();
      this.audio.setVolumes(this.save.data.settings.masterVolume, this.save.data.settings.sfxVolume, this.save.data.settings.musicVolume);
    };
    // Show the title of each song as it starts in a race (after the countdown, not over it).
    this.audio.onSong = (title) => {
      const s = this.session;
      const wait = s && s.phase === "countdown" ? -s.time * 1000 + 500 : 0;
      setTimeout(() => this.hud?.message(`♪ ${title}`, 3), Math.max(0, wait));
    };
    window.addEventListener("pointerdown", unlock, { once: false });
    window.addEventListener("keydown", unlock, { once: false });

    window.addEventListener("resize", () => this.engine.resize());
    window.addEventListener("orientationchange", () => setTimeout(() => this.engine.resize(), 300));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.save.save();
        this.account.flush();
        if (this.state === "race") this.togglePause();
      }
    });
    window.addEventListener("pagehide", () => {
      this.save.save();
      this.account.flush();
    });

    await this.ensureWorld(this.setup.trackKey, this.setup.timeOfDay);
    this.showMenu();
    finishBoot();
    let last = performance.now();
    this.engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.frame(dt);
    });
  }

  private loadingStage = "Loading physics engine";
  private loadingProgressAt = performance.now();

  /** While loading, notice when nothing has happened for a long time and offer a way out. */
  private startLoadingWatchdog(): void {
    const timer = setInterval(() => {
      if (this.state !== "boot" && this.state !== "loading") {
        if (this.state === "menu") clearInterval(timer);
        return;
      }
      if (performance.now() - this.loadingProgressAt < 20000) return;
      this.menus.showLoadingStalled(this.loadingStage, {
        lowQuality: () => {
          this.save.data.settings.quality = "low";
          this.save.save();
          location.reload();
        },
        reload: () => location.reload(),
      });
    }, 2000);
  }

  private applyQuality(): void {
    // ?quality=low|medium|high|ultra in the URL overrides the setting (handy for testing).
    const urlQ = new URLSearchParams(location.search).get("quality");
    const setting = urlQ && urlQ in PRESETS ? (urlQ as Tier) : this.save.data.settings.quality;
    const tier: Tier = setting === "auto" ? detectTier(this.engine) : setting;
    this.quality = PRESETS[tier];
    if (!this.dynRes) this.dynRes = new DynamicResolution(this.engine, this.quality);
    else this.dynRes.setPreset(this.quality);
  }

  private applySettings(s: Settings): void {
    this.input.steeringMode = s.steeringMode;
    this.input.sensitivity = s.steeringSensitivity;
    this.input.vibration = s.vibration;
    this.input.bindings = s.keyBindings;
    this.input.steerResponse = s.steerResponse;
    this.input.gamepadDeadzone = s.gamepadDeadzone;
    this.input.gamepadLinearity = s.gamepadLinearity;
    this.input.applySteeringMode();
    this.audio.setVolumes(s.masterVolume, s.sfxVolume, s.musicVolume);
    this.audio.setMusicSource(s.raceMusic);
    if (this.hud) {
      this.hud.units = s.units;
      this.hud.showFps = s.showFps;
      this.hud.colorblind = s.colorblind;
      this.hud.setScale(s.hudScale);
    }
    document.body.classList.toggle("colorblind", s.colorblind);
    document.body.classList.toggle("reduced-motion", s.reducedMotion);
    if (this.world) {
      this.world.camera.mode = s.camera;
      this.world.camera.reducedMotion = s.reducedMotion;
      this.world.post.setMotionBlur(!s.reducedMotion);
    }
  }

  // ---------------------------------------------------------------- World management
  /** The game's frame changed size (a window resize, or turned on an upright phone) */
  resize(): void {
    this.engine.resize();
  }

  private async ensureWorld(trackKey: string, tod: TimeOfDay, weather: Weather = "clear"): Promise<void> {
    const key = `${trackKey}|${tod}|${weather}|${this.quality.tier}`;
    if (this.world && this.worldKey === key) return;
    this.building = true;
    const prevState = this.state;
    this.state = "loading";
    this.disposeShowcase();
    this.session?.dispose();
    this.session = null;
    this.world?.dispose();
    this.world = null;
    const def = getTrack(trackKey);
    this.menus.showLoading(`${def.name} · ${def.layout}`);
    const progress = async (f: number, label: string) => {
      this.menus.setLoading(f, label);
      this.loadingStage = label;
      this.loadingProgressAt = performance.now();
      bootStage(label);
      // Let the browser paint the progress bar (with a timer as a fallback:
      // some browsers pause animation frames, e.g. in a background tab).
      await new Promise((r) => {
        requestAnimationFrame(() => r(null));
        setTimeout(() => r(null), 100);
      });
    };
    this.world = await World.create(this.engine, def, tod, weather, this.quality, this.havok, progress);
    this.worldKey = key;
    // Compile the post-processing shaders for every render scale the dynamic
    // resolution can pick, now (behind the loading screen) instead of as a
    // freeze in the middle of a race.
    this.dynRes.prewarm(() => this.world?.scene.render());
    this.applySettings(this.save.data.settings);
    this.building = false;
    this.state = prevState === "boot" ? "menu" : prevState;
  }

  private createShowcase(def = getCar(this.setup.carId)): void {
    if (!this.world) return;
    // Keep the camera where it was when only the car changes (garage slides).
    const orbitAngle = this.showcase?.angle ?? 0;
    this.disposeShowcase();
    const grid = this.world.track.grid[0];
    this.showcaseNode = new TransformNode("showcase", this.world.scene);
    this.showcaseNode.position = grid.pos.add(new Vector3(0, def.cogHeight + 0.012, 0));
    this.showcaseNode.rotationQuaternion = grid.rot.clone();
    this.showcaseSpin = new TransformNode("showcaseSpin", this.world.scene);
    this.showcaseSpin.parent = this.showcaseNode;
    this.showcaseSpin.rotation.y = this.showcaseYaw;
    const look = this.showcaseLook?.carId === def.id ? this.showcaseLook : { glass: this.save.glassOf(def.id), glow: this.save.glowOf(def.id), rim: this.save.rimOf(def.id) };
    this.showcaseCar = new CarVisual(this.world.scene, def, this.showcaseSpin, this.setup.paint, "showcase", { glass: look.glass, glow: look.glow, rim: look.rim });
    this.showcaseCar.setSilhouette(this.showcaseLocked);
    this.world.env.addShadowCaster(this.showcaseCar.body, false);
    for (let k = 0; k < 4; k++) {
      const front = k < 2;
      const left = k % 2 === 0;
      this.showcaseCar.wheels[k].position = new Vector3(
        (left ? -1 : 1) * def.track * 0.5,
        -def.cogHeight + def.wheelRadius,
        front ? def.wheelbase * (1 - def.frontWeight) : -def.wheelbase * def.frontWeight,
      );
    }
    this.showcase = new OrbitShowcase(this.world.camera.camera);
    this.showcase.angle = orbitAngle;
    this.showcase.speed = this.inGarage ? 0 : 0.12;
    Object.assign(this.showcase, this.showcaseFrame);
    this.world.scene.activeCamera = this.world.camera.camera;
  }

  private disposeShowcase(): void {
    this.showcaseCar?.dispose();
    this.showcaseNode?.dispose();
    this.showcaseCar = null;
    this.showcaseNode = null;
    this.showcaseSpin = null;
    this.showcase = null;
  }

  /**
   * Shows another car (or paint, window tint, underglow) on the menu
   * turntable; `locked` shows it as a black silhouette. What is not given is
   * what the player has on that car.
   */
  private previewCar(carId: string, paint?: string, locked = false, glass?: string, glow?: string | null, rim?: string): void {
    const p = paint ?? this.save.paintOf(carId);
    this.showcaseLocked = locked;
    this.showcaseLook = { carId, glass: glass ?? this.save.glassOf(carId), glow: glow === undefined ? this.save.glowOf(carId) : glow, rim: rim ?? this.save.rimOf(carId) };
    if (carId !== this.setup.carId || !this.showcaseCar) {
      this.setup.carId = carId;
      this.setup.paint = p;
      this.createShowcase();
    } else {
      this.setup.paint = p;
      this.showcaseCar.setPaint(p);
      this.showcaseCar.setGlass(this.showcaseLook.glass);
      this.showcaseCar.setUnderglow(this.showcaseLook.glow);
      this.showcaseCar.setRim(this.showcaseLook.rim);
      this.showcaseCar.setSilhouette(locked);
    }
  }

  /** Shows a car that is being built (not saved yet) on the turntable. */
  private previewBuild(def: CarDef, look: CarBuild["look"]): void {
    this.showcaseLocked = false;
    this.setup.carId = def.id;
    this.setup.paint = look.paint;
    this.showcaseLook = { carId: def.id, glass: look.glass, glow: look.glow, rim: look.rim };
    this.createShowcase(def);
  }

  // ---------------------------------------------------------------- Screens
  private showMenu(): void {
    this.state = "menu";
    this.endRaceUi();
    // The turntable always shows the selected car (briefings may have previewed others).
    const g = this.save.data.garage;
    if (!this.showcaseCar || this.setup.carId !== g.selected) this.previewCar(g.selected);
    this.input.setTouchVisible(false);
    this.audio.playMusic("menu");
    // Back in the menus: send what was played, and get what other devices played.
    this.account.refresh();
    this.menus.showMain({
      career: () => this.showCareer(),
      race: () => this.showSetup("quick"),
      custom: () => this.showCustomMaps(),
      championship: () => this.showChampionships(),
      trial: () => this.showSetup("timetrial"),
      multiplayer: () => this.showMultiplayer(),
      garage: () => this.showGarage(),
      workshop: () => this.showGarage(this.save.data.garage.selected, true),
      records: () => this.menus.showRecords(() => this.showMenu()),
      settings: () => this.showSettings(() => this.showMenu()),
      credits: () => this.menus.showCredits(() => this.showMenu()),
      account: () => this.menus.showAccount(() => this.showMenu()),
    });
  }

  /** The progress was replaced (logged in or out, or another device's progress arrived): show the new one. */
  private progressReplaced(): void {
    const d = this.save.data;
    const g = d.garage;
    this.save.fixSelected();
    this.setup.difficulty = d.progress.lastDifficulty;
    this.setup.laps = d.progress.lastLaps;
    this.setup.opponents = d.progress.lastOpponents;
    if (this.state !== "menu") {
      this.setup.carId = g.selected;
      this.setup.paint = this.save.paintOf(g.selected);
      return;
    }
    this.previewCar(g.selected);
    if (this.menus.onMainMenu) this.showMenu();
  }

  /**
   * Console command: setCredits(1000000). Sets the player's credits and, when
   * logged in, sends them to the account. Returns what happened, as text.
   */
  async setCredits(credits: number): Promise<string> {
    if (!Number.isSafeInteger(credits) || credits < 0) return "Give a whole number, 0 or more: setCredits(1000000)";
    if (this.state !== "menu" || this.inWorkshop) return "Go back to the main menu first";
    const { account, save } = this;
    // The newest progress first: merging with another device's could bring its credits back.
    await account.sync();
    save.data.profile.credits = credits;
    save.save();
    await account.sync();
    this.progressReplaced();
    if (!account.username) return `Credits: ${credits}, on this device only (not logged in)`;
    if (account.status === "synced" && save.data.profile.credits === credits) return `Credits: ${credits}, synced to ${account.username}`;
    return `Credits here: ${save.data.profile.credits}, not synced yet (${account.status})`;
  }

  private showSetup(kind: SetupKind): void {
    this.menus.showSetup(
      kind,
      this.setup,
      (c) => {
        const carChanged = c.carId !== this.setup.carId;
        this.setup = c;
        if (carChanged) this.createShowcase();
        else this.showcaseCar?.setPaint(c.paint);
      },
      (c) => {
        this.setup = c;
        void this.startRace(c, kind === "timetrial" ? { kind: "timetrial" } : { kind: "quick" });
      },
      // A custom map goes back to the list of maps.
      () => (isCustomMap(kind) ? this.showCustomMaps() : this.showMenu()),
    );
  }

  // ---------------------------------------------------------------- Multiplayer
  private showMultiplayer(status?: string): void {
    this.lobby = null;
    const screen = (this.onlineScreen = this.menus.showOnline({
      name: this.save.data.settings.playerName || "",
      server: serverUrl(),
      create: (code, name, options) => void this.connectOnline(name, (net, player) => net.create(player, code || undefined, options)),
      join: (code, name, password) => void this.connectOnline(name, (net, player) => net.join(code, player, password)),
      back: () => {
        this.leaveOnline();
        this.showMenu();
      },
    }));
    if (status) screen.status(status, true);
    void this.watchRooms(screen);
  }

  /** The server connection: the open one, or a new one (one at a time). */
  private ensureNet(): Promise<NetClient> {
    if (this.net?.connected) return Promise.resolve(this.net);
    this.connecting ??= NetClient.connect(serverUrl())
      .then((net) => {
        this.attachNet(net);
        return net;
      })
      .finally(() => (this.connecting = null));
    return this.connecting;
  }

  /** Keeps the room list of the Multiplayer screen fresh while it is open. */
  private async watchRooms(screen: OnlineScreen): Promise<void> {
    clearInterval(this.roomsTimer);
    let net: NetClient;
    try {
      net = await this.ensureNet();
    } catch {
      if (this.onlineScreen === screen) screen.rooms(null);
      return;
    }
    if (this.onlineScreen !== screen || !screen.isOpen()) return;
    net.listRooms();
    this.roomsTimer = setInterval(() => {
      if (this.onlineScreen !== screen || !screen.isOpen() || this.net !== net) clearInterval(this.roomsTimer);
      else net.listRooms();
    }, ROOM_LIST_REFRESH_MS);
  }

  /**
   * The car this player races online (one of the game's or one they built):
   * their pick in an All cars room, else the Garage's.
   */
  private onlineCarId(): string {
    return this.onlineCar && this.net?.room?.cars === "all" && findCar(this.onlineCar) ? this.onlineCar : this.save.data.garage.selected;
  }

  /** The player as the others see them: their car, as it is painted, and their weapon. */
  private onlinePlayer(name: string): PlayerJoin {
    const carId = this.onlineCarId();
    const c = this.baseConfig(carId);
    const { builds, owned } = this.save.data.garage;
    const build = builds[carId];
    return { name, ...(build ? { carId: owned[0], build: netBuild(carId, build) } : { carId }), paint: c.paint, glass: c.glass, underglow: c.underglow, rim: c.rim, weapon: weaponFor(this.save.data.settings.weapon, carId) };
  }

  /**
   * Connects and sends the create or join message (`enter`). The server
   * answers with the room (the lobby opens) or an error.
   */
  private async connectOnline(name: string, enter: (net: NetClient, player: PlayerJoin) => void): Promise<void> {
    const ui = this.onlineScreen;
    this.save.data.settings.playerName = name;
    this.save.save();
    ui?.busy(true);
    ui?.status("Connecting…");
    let net: NetClient;
    try {
      net = await this.ensureNet();
    } catch {
      ui?.busy(false);
      ui?.status("Could not reach the multiplayer server.", true);
      return;
    }
    ui?.status("");
    enter(net, this.onlinePlayer(name));
  }

  private attachNet(net: NetClient): void {
    this.net = net;
    net.onRoom = (room) => this.onRoom(room);
    net.onRooms = (rooms) => this.onlineScreen?.rooms(rooms);
    net.onError = (message) => {
      this.onlineScreen?.busy(false);
      if (this.lobby?.isOpen()) this.lobby.status(message, true);
      else if (this.onlineScreen?.isOpen()) this.onlineScreen.status(message, true);
      else this.hud?.message(message, 2);
    };
    net.onStart = (setup, grid) => void this.startOnlineRace(setup, grid);
    net.onState = (id, s) => {
      if (this.session?.config.online) this.session.receiveRemote(id, s);
    };
    net.onShot = (from, kind, to, targets) => {
      if (this.session?.config.online) this.session.receiveShot(from, kind, to, targets);
    };
    net.onClose = () => {
      if (this.net !== net) return;
      this.net = null;
      if (this.session?.config.online && (this.state === "race" || this.state === "paused")) this.hud?.message("Lost the connection to the server", 3);
      else if (this.lobby?.isOpen() || this.onlineScreen?.isOpen()) this.showMultiplayer("Lost the connection to the server.");
    };
  }

  private onRoom(room: RoomInfo): void {
    // Players who left disappear from the race.
    const s = this.session;
    if (s?.config.online) {
      const ids = new Set(room.players.map((p) => p.id));
      for (const id of s.remoteIds) if (!ids.has(id)) s.removeRemote(id);
    }
    if (this.lobby?.isOpen()) this.lobby.update(room);
    else if (this.onlineScreen?.isOpen()) this.showLobby();
  }

  private showLobby(): void {
    const net = this.net;
    if (!net?.room) return this.showMultiplayer("Lost the connection to the server.");
    this.onlineScreen = null;
    this.lobby = this.menus.showLobby({
      room: net.room,
      you: net.id,
      carId: this.onlineCarId(),
      // The car turns on the turntable behind the lobby, as in the Garage.
      preview: (carId) => this.previewCar(carId),
      changeSetup: (setup) => net.setup(setup),
      changeCar: (carId) => {
        // In an All cars room the pick stays online; in an Own cars room it is the Garage's car.
        if (net.room?.cars === "all") this.onlineCar = carId;
        else {
          this.save.data.garage.selected = carId;
          this.save.save();
        }
        this.changeMe();
      },
      changeMe: () => this.changeMe(),
      ready: (on) => net.setReady(on),
      start: () => {
        // A change not sent yet goes first, so the race has it.
        if (this.changeMeTimer !== undefined) {
          clearTimeout(this.changeMeTimer);
          this.changeMeTimer = undefined;
          net.updatePlayer(this.onlinePlayer(this.save.data.settings.playerName || "Racer"));
        }
        net.start();
      },
      leave: () => {
        this.leaveOnline();
        this.showMultiplayer();
      },
    });
  }

  /** A new car or weapon: sent once the clicking stops (each change goes to the whole room). */
  private changeMe(): void {
    clearTimeout(this.changeMeTimer);
    this.changeMeTimer = setTimeout(() => {
      this.changeMeTimer = undefined;
      this.net?.updatePlayer(this.onlinePlayer(this.save.data.settings.playerName || "Racer"));
    }, 300);
  }

  private leaveOnline(): void {
    clearInterval(this.roomsTimer);
    clearTimeout(this.changeMeTimer);
    this.changeMeTimer = undefined;
    this.onlineCar = null;
    this.net?.close();
    this.net = null;
    this.lobby = null;
    this.onlineScreen = null;
  }

  /** The host started a race: build the track, then tell the server this player is ready. */
  private async startOnlineRace(setup: RaceSetup, grid: PlayerInfo[]): Promise<void> {
    const net = this.net;
    const me = grid.find((p) => p.id === net?.id);
    if (!net || !me) return;
    this.lobby = null;
    this.onlineScreen = null;
    const carId = myNetCarId(me);
    const config: RaceConfig = {
      ...this.baseConfig(carId),
      mode: "race",
      track: getTrack(setup.trackKey),
      difficulty: DIFFICULTIES[this.setup.difficulty],
      laps: setup.laps,
      opponents: 0,
      timeOfDay: setup.timeOfDay,
      weather: setup.weather,
      online: { you: net.id, grid, clock: () => net.raceTime(), weapons: net.room?.weapons !== false },
      weapon: net.room?.weapons === false ? undefined : weaponFor(me.weapon ?? "fire", carId),
    };
    // All cars room: every car at full power.
    if (net.room?.cars === "all") config.upgrades = FULL_UPGRADES;
    await this.launch(config, { kind: "online" });
    const s = this.session;
    if (!s || s.config !== config || this.net !== net) return;
    s.onSnapshot = (snap) => net.sendState(snap);
    s.onShot = (kind, to, targets) => net.sendShot(kind, to, targets);
    net.loaded();
    if (net.raceTime() === null) this.hud?.message("Waiting for the other players…", 2.5);
  }

  /** After an online race: back to the room, ready for the next one. */
  private backToLobby(): void {
    this.exitReplayState();
    this.bankCoins();
    this.session?.dispose();
    this.session = null;
    this.endRaceUi();
    this.releaseWakeLock();
    this.state = "menu";
    this.input.setTouchVisible(false);
    this.audio.playMusic("menu");
    if (!this.showcaseCar) this.createShowcase();
    if (this.net?.room) this.showLobby();
    else this.showMultiplayer("Lost the connection to the server.");
  }

  private showCustomMaps(): void {
    this.menus.showCustomMaps((m) => this.showSetup(m.id), () => this.showMenu());
  }

  /** The Garage, opened on `carId` (default: the car of the race setup); `workshop`: on the cars the player built. */
  private showGarage(carId = this.setup.carId, workshop = false): void {
    // The car turns on the turntable; the camera holds still.
    this.inGarage = true;
    if (this.showcase) this.showcase.speed = 0;
    this.menus.showGarage(carId, {
      workshop,
      preview: (id, look, locked) => this.previewCar(id, look.paint, locked, look.glass, look.glow, look.rim),
      previewBuild: (def, look) => this.previewBuild(def, look),
      build: (id, copy) => this.showBuilder(id, copy),
      back: () => {
        this.inGarage = false;
        if (this.showcase) this.showcase.speed = 0.12;
        const g = this.save.data.garage;
        this.previewCar(g.selected);
        this.showMenu();
      },
    });
  }

  /** The Workshop's builder: on a car the player built, a copy of one (`copy`), or a new one (null). */
  private showBuilder(id: string | null, copy = false): void {
    this.inWorkshop = true;
    this.menus.showBuilder({
      id: copy ? null : id,
      from: id ? this.save.data.garage.builds[id] : null,
      preview: (def, look) => this.previewBuild(def, look),
      face: (angle) => (this.showcaseFace = angle),
      turn: (by) => (this.showcaseFace = (this.showcaseFace ?? this.facing()) + by),
      frame: (aside, raised, distance) => {
        this.showcaseFrame = { aside, raised, distance };
        if (this.showcase) Object.assign(this.showcase, this.showcaseFrame);
      },
      done: (saved) => {
        this.inWorkshop = false;
        this.showcaseFace = null;
        this.showcaseFrame = { aside: 0, raised: 0, distance: 1 };
        if (this.showcase) Object.assign(this.showcase, this.showcaseFrame);
        this.showGarage(saved ?? id ?? undefined, true);
      },
    });
  }

  /** Which side of the showcase car the camera sees (rad from its front) */
  private facing(): number {
    if (!this.showcase || !this.showcaseNode?.rotationQuaternion) return 0;
    return this.showcaseNode.rotationQuaternion.toEulerAngles().y + this.showcaseYaw - this.showcase.angle;
  }

  private showCareer(): void {
    this.menus.showCareer((e) => this.showBriefing(e), () => this.showMenu());
  }

  private showBriefing(e: CareerEvent): void {
    this.menus.showEventBriefing(
      e,
      this.save.data.garage.selected,
      (id) => this.previewCar(id),
      (id) => this.startCareerEvent(e, id),
      () => this.showCareer(),
    );
  }

  private showChampionships(): void {
    this.menus.showChampionships(
      {
        enter: (def, carId) => {
          const points: Record<string, number> = { You: 0 };
          for (const n of CHAMPIONSHIP_RIVALS.slice(0, def.opponents)) points[n] = 0;
          this.save.data.progress.championship = { id: def.id, round: 0, carId, difficulty: def.difficulty, points, results: [] };
          this.save.save();
          this.startChampionshipRound();
        },
        resume: () => this.startChampionshipRound(),
        retire: () => {
          this.save.data.progress.championship = null;
          this.save.save();
          this.showChampionships();
        },
        preview: (id) => this.previewCar(id),
        back: () => this.showMenu(),
      },
      this.save.data.garage.selected,
    );
  }

  /** Tilt steering without motion access: say how to get it back. */
  private tiltDenied(): void {
    showBanner("Tilt steering needs motion access, and it was not given. On iPhone: remove Roman Race from the Home Screen and add it again (in Safari: Settings → Apps → Safari → Advanced → Website Data, delete the site), then allow Motion & Orientation when asked. Until then, use Buttons or Slider in Settings.", "error");
  }

  private showSettings(back: () => void): void {
    let steering = this.save.data.settings.steeringMode;
    this.menus.showSettings(
      (s) => {
        // Picking Tilt is a tap too: ask for motion access right away.
        if (s.steeringMode === "tilt" && steering !== "tilt") {
          void this.input.requestTiltPermission().then((ok) => ok || this.tiltDenied());
        }
        steering = s.steeringMode;
        const qualityChanged = this.quality.tier !== (s.quality === "auto" ? detectTier(this.engine) : s.quality);
        this.applySettings(s);
        this.save.save();
        if (qualityChanged) {
          this.applyQuality();
          if (this.state === "menu") {
            void this.ensureWorld(this.setup.trackKey, this.setup.timeOfDay).then(() => {
              this.createShowcase();
              this.showSettings(back);
            });
          }
        }
      },
      back,
      () => {
        this.save.reset();
        const g = this.save.data.garage;
        this.previewCar(g.selected);
      },
      () => this.showControls(() => this.showSettings(back)),
    );
  }

  private showControls(back: () => void): void {
    this.menus.showControls({
      onChange: (s) => this.applySettings(s),
      onBack: back,
      captureKey: (cb) => (this.input.capture = cb),
      stick: () => {
        const pad = (navigator.getGamepads?.() ?? []).find((p) => p && p.mapping === "standard");
        if (!pad) return null;
        const st = this.save.data.settings;
        const raw = pad.axes[0] ?? 0;
        return { raw, shaped: shapeAxis(raw, st.gamepadDeadzone, st.gamepadLinearity, st.steeringSensitivity), name: pad.id.replace(/s*(.*)s*/g, " ").trim() || "Gamepad" };
      },
    });
  }

  // ---------------------------------------------------------------- Race lifecycle
  private baseConfig(carId: string): Pick<RaceConfig, "carId" | "paint" | "glass" | "underglow" | "rim" | "manualGearbox" | "upgrades" | "assists" | "steeringLimiter" | "steerRateScale"> {
    const g = this.save.data.garage;
    const st = this.save.data.settings;
    return {
      carId,
      paint: this.save.paintOf(carId),
      glass: this.save.glassOf(carId),
      underglow: this.save.glowOf(carId),
      rim: this.save.rimOf(carId),
      manualGearbox: st.manualGearbox,
      upgrades: g.upgrades[carId],
      assists: st.assistMode === "custom" ? st.customAssists : undefined,
      steeringLimiter: st.steeringLimiter,
      steerRateScale: { smooth: 0.8, normal: 1, quick: 1.25 }[st.steerResponse] ?? 1,
    };
  }

  private async startRace(c: SetupChoice, activity: Activity): Promise<void> {
    const g = this.save.data.garage;
    g.selected = c.carId;
    this.save.setPaint(c.carId, c.paint);
    const pr = this.save.data.progress;
    pr.lastDifficulty = c.difficulty;
    pr.lastLaps = c.laps;
    pr.lastOpponents = c.opponents;
    this.save.save();
    const mode: RaceMode = activity.kind === "timetrial" ? "timetrial" : c.mode;
    const opponents = Math.min(c.opponents, this.quality.opponentsCap);
    await this.launch(
      {
        ...this.baseConfig(c.carId),
        mode,
        track: getTrack(c.trackKey),
        difficulty: DIFFICULTIES[c.difficulty],
        // Elimination: one car out per lap until one remains.
        laps: mode === "elimination" ? opponents : c.laps,
        opponents,
        timeOfDay: c.timeOfDay,
        weather: c.weather,
      },
      activity,
    );
  }

  private startCareerEvent(e: CareerEvent, carId: string): void {
    this.save.data.garage.selected = carId;
    this.save.save();
    const mode: RaceMode = e.type === "timeattack" ? "timetrial" : e.type === "duel" ? "race" : e.type;
    const opponents = Math.min(e.opponents, this.quality.opponentsCap);
    void this.launch(
      {
        ...this.baseConfig(carId),
        mode,
        track: getTrack(e.trackKey),
        difficulty: DIFFICULTIES[e.difficulty],
        laps: mode === "elimination" ? opponents : e.laps,
        opponents,
        timeOfDay: e.timeOfDay,
        weather: e.weather,
        aiClass: e.maxClass,
      },
      { kind: "career", event: e },
    );
  }

  private startChampionshipRound(): void {
    const st = this.save.data.progress.championship;
    const def = st && CHAMPIONSHIPS.find((c) => c.id === st.id);
    if (!st || !def) return this.showMenu();
    const round = def.rounds[st.round];
    void this.launch(
      {
        ...this.baseConfig(st.carId),
        mode: "race",
        track: getTrack(round.trackKey),
        difficulty: DIFFICULTIES[def.difficulty],
        laps: round.laps,
        opponents: def.opponents,
        timeOfDay: round.timeOfDay,
        weather: round.weather,
        aiClass: def.maxClass,
        aiNames: CHAMPIONSHIP_RIVALS,
      },
      { kind: "championship", def },
    );
  }

  private async launch(config: RaceConfig, activity: Activity): Promise<void> {
    if (this.building) return;
    this.audio.unlock();
    if (isMobileDevice()) {
      // iOS only shows the motion prompt while the tap is still being handled:
      // ask first, before anything is awaited.
      const tilt = this.save.data.settings.steeringMode === "tilt" ? this.input.requestTiltPermission() : null;
      try {
        // Fullscreen, but the screen may turn: held upright, the game turns itself (Rotate.ts).
        await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
      } catch {
        /* optional */
      }
      if (tilt && !(await tilt)) this.tiltDenied();
    }
    config.playerName = this.save.data.settings.playerName || "You";
    // Weapons are for races against opponents.
    const versus = (config.mode === "race" || config.mode === "elimination") && config.opponents > 0;
    // A car's own weapon (the gRSport cannon) only goes with that car.
    // Online, each player picked theirs in the lobby.
    config.weapon = config.online ? config.weapon : versus ? weaponFor(this.save.data.settings.weapon, config.carId) : undefined;
    this.activity = activity;
    this.lastConfig = config;
    await this.ensureWorld(config.track.key, config.timeOfDay, config.weather);
    this.beginSession(config);
  }

  private beginSession(config: RaceConfig): void {
    if (!this.world) return;
    this.exitReplayState();
    this.disposeShowcase();
    this.bankCoins(); // a restart mid-race keeps the coins picked up so far
    this.session?.dispose();
    this.endRaceUi();
    const ghost = config.mode === "timetrial" ? this.save.loadGhost<GhostData>(config.track.key) : null;
    const session = new RaceSession(this.world, config, this.input, this.audio, ghost);
    this.session = session;
    this.menus.hide();
    this.hud = new Hud(this.uiRoot, {
      pause: () => this.togglePause(),
      camera: () => this.cycleCamera(),
      reset: () => this.session?.resetPlayer(),
      lights: () => this.toggleHeadlights(),
      weapon: () => this.useWeapon(),
      boost: () => this.useBooster(),
    });
    this.hud.setWeapon(session.weapons?.kind ?? null, this.input.usingTouch || isMobileDevice() ? "" : keyLabel(this.save.data.settings.keyBindings.weapon[0]));
    this.hud.setBoosterKey(this.input.usingTouch || isMobileDevice() ? "" : keyLabel(this.save.data.settings.keyBindings.boost[0]));
    this.input.touchFly = false;
    if (session.player.fly)
      this.hud.setFly(this.input.usingTouch || isMobileDevice() ? "" : keyLabel(this.save.data.settings.keyBindings.fly[0]), (on) => {
        this.input.touchFly = on;
        if (on) this.useFly();
      });
    this.hud.setTrack(this.world.spline);
    this.applySettings(this.save.data.settings);
    // Pick the render scale while the countdown runs.
    this.dynRes.calibrate();
    // Time-attack targets depend on the car (and its upgrades) and the weather.
    this.targets = null;
    if (this.activity.kind === "career" && this.activity.event.type === "timeattack") {
      const look = this.world.weatherFx.look;
      this.targets = lapTargets(this.world.line, session.player.def, surfaceGrip(this.world.roadSurface, look.wetness, session.player.def.tires.loose) * look.grip);
    }
    this.hud.setTargets(this.targets);
    this.input.setTouchVisible(this.input.usingTouch || isMobileDevice());
    this.audio.playMusic("race");
    this.audio.setMusicIntensity(0);
    session.onCountdown = (n) => this.hud?.countdown(n);
    session.onLap = (lap, time, best) => {
      if (config.mode === "elimination") return;
      if (lap < config.laps) this.hud?.message(`${best ? "Best lap! " : ""}Lap ${lap}: ${formatTime(time)}`);
      if (lap === config.laps - 1) {
        this.audio.setMusicIntensity(1);
        setTimeout(() => this.hud?.message("Final lap!"), 2300);
      }
    };
    session.onCheckpoint = (i, total, split, delta) => this.hud?.checkpoint(i, total, split, delta);
    session.onCoins = (kinds) => {
      const value = kinds.reduce<number>((s, k) => s + COIN_KINDS[k].value, 0);
      const best = Math.max(...kinds) as number;
      this.hud?.coinPickup(value, best === 3);
      this.audio.coin(best);
      this.input.rumble(0.15, 40);
    };
    session.onLavaBurn = () => this.hud?.message("🔥 Lava! Your car is burning: −20% speed", 1.8);
    session.onBlackHoleWarn = (left) => this.hud?.message(left === 20 ? "🕳️ A black hole is coming! 20 s" : left >= 5 ? `🕳️ Black hole: ${left} s!` : `🕳️ ${left}…`, left >= 5 ? 1.8 : 0.9);
    session.onBlackHole = (e) =>
      this.hud?.message(e === "swallowed" ? "🕳️ Swallowed by the black hole!" : e === "spat" ? "⚪ Out of the white hole! Back on the road in 3 s" : "🛣️ Back on the road!", e === "spat" ? 2.6 : 1.6);
    session.onAsteroid = (direct) => this.hud?.message(direct ? "☄️ Asteroid hit! −40% speed" : "🔥 Burning crater! −22% speed", 1.6);
    session.onRock = (how) => this.hud?.message(how === "direct" ? "🪨 Falling rock! −45% speed" : "🪨 You hit a rock! −35% speed", 1.6);
    session.onSand = () => this.hud?.message("🏜️ Sand on the road! It drags and slides", 1.6);
    session.onPopcorn = (direct) => this.hud?.message(direct ? "🍿 Popcorn hit! Down to 18 km/h" : "🍿 Stuck in the popcorn! Down to 18 km/h", 1.6);
    session.onBubble = () => this.hud?.message(`🫧 Back to the Earth! Lap ${Math.min(session.laps, session.player.lapsDone + 1)}/${session.laps}`, 1.8);
    session.onMessage = (text) => this.hud?.message(text, 1.6);
    session.onBoost = () => {
      this.audio.boost();
      this.input.rumble(0.35, 180);
    };
    session.onWeaponHit = (kind, name) => {
      this.hud?.message(WEAPON_HIT_TEXT[kind](name), 1.8);
      this.audio.weaponHit(kind, session.weaponEffectTime);
    };
    session.onHitByPlayer = (kind, shooter) => {
      this.hud?.message(HIT_BY_TEXT[kind](shooter), 1.8);
      this.audio.weaponHit(kind, session.weaponEffectTime);
      this.input.rumble(0.7, 350);
    };
    session.onBedBurns = (name) => {
      this.hud?.message(name ? `🔥 ${name}'s bed is burning!` : "🔥 Your bed is burning!", 1.6);
      this.audio.fireRoar(session.config.online ? 1 : SLEEP.burn);
    };
    session.onWeaponEnd = (kind) => {
      if (kind === "ice") this.audio.iceBreak();
      else if (kind === "human") this.audio.weaponPoof();
    };
    session.onEliminated = (name, isPlayer) => {
      this.hud?.message(isPlayer ? "You are eliminated!" : `${name} is eliminated`, 2.6);
      if (session.activeCars.length === 2) this.audio.setMusicIntensity(1);
    };
    session.onFinish = () => setTimeout(() => this.finishRace(), 1800);
    this.state = "race";
    this.requestWakeLock();
  }

  private finishRace(): void {
    const s = this.session;
    if (!s || !this.lastConfig || this.session !== s || this.state === "menu") return;
    const cfg = this.lastConfig;
    const results = s.results();
    const me = results.find((r) => r.isPlayer)!;
    const diff = cfg.difficulty;
    const field = s.cars.length;
    const lapFactor = 0.6 + Math.min(cfg.laps, 8) * 0.2;
    const placeFactor = Math.max(0, (field - me.position + 1) / field);
    let credits = 0;
    let xp = 0;
    let stars: number | null = null;
    const lines: string[] = [];
    let title = "";
    let win = me.position === 1;
    let next: { label: string; run: () => void } | undefined;
    let again: (() => void) | undefined = () => this.beginSession(cfg);
    const p = this.save.data.profile;
    p.races++;

    // Title by mode.
    if (cfg.mode === "drift") {
      title = `Drift score ${s.drift.score.toLocaleString()}`;
      win = false;
    } else if (cfg.mode === "timetrial") {
      title = s.player.bestLap ? `Best lap ${formatTime(s.player.bestLap)}` : "Time Trial";
      win = false;
    } else if (cfg.mode === "elimination") {
      title = me.eliminated ? `Eliminated · ${ordinal(me.position)}` : "Last one standing!";
    } else {
      title = me.position === 1 ? "Victory!" : `${ordinal(me.position)} place`;
    }

    const act = this.activity;
    if (act.kind === "career") {
      const e = act.event;
      const value = e.type === "drift" ? s.drift.score : e.type === "timeattack" ? s.player.bestLap || 0 : me.position;
      stars = starsFor(e, value, this.targets ?? undefined);
      const before = this.save.totalStars;
      const prevStars = this.save.data.progress.career[e.id]?.stars ?? 0;
      this.save.recordEvent(e.id, stars, e.type === "timeattack" && !value ? 9999 : value, e.type !== "drift");
      credits = e.reward * STAR_PAY[stars] * (stars > prevStars ? 1 : 0.35);
      xp = (120 + stars * 110) * (1 + (e.tier - 1) * 0.35);
      if (this.targets) lines.push(`Targets ★★★ ${formatTime(this.targets[0])} · ★★ ${formatTime(this.targets[1])} · ★ ${formatTime(this.targets[2])}`);
      if (e.type === "drift" && e.driftTargets) lines.push(`Targets ★ ${e.driftTargets[0].toLocaleString()} · ★★ ${e.driftTargets[1].toLocaleString()} · ★★★ ${e.driftTargets[2].toLocaleString()}`);
      const after = this.save.totalStars;
      const unlocked = CAREER.find((t) => before < t.starsToUnlock && after >= t.starsToUnlock);
      if (unlocked) lines.push(`New career tier unlocked: ${unlocked.name}!`);
      if (stars === 3) win = true;
      const i = CAREER_EVENTS.indexOf(e);
      const n = CAREER_EVENTS[i + 1];
      const nTier = n && CAREER.find((t) => t.tier === n.tier);
      if (n && nTier && after >= nTier.starsToUnlock) next = { label: "Next event", run: () => this.goToBriefing(n) };
    } else if (act.kind === "championship") {
      const st = this.save.data.progress.championship!;
      const def = act.def;
      for (const r of results) {
        if (r.name in st.points || r.isPlayer) st.points[r.isPlayer ? "You" : r.name] = (st.points[r.isPlayer ? "You" : r.name] ?? 0) + (CHAMPIONSHIP_POINTS[r.position - 1] ?? 0);
      }
      st.results.push(me.position);
      st.round++;
      credits = (600 + 1800 * placeFactor) * diff.rewardMultiplier * lapFactor;
      xp = (120 + 260 * placeFactor) * diff.rewardMultiplier * lapFactor;
      lines.push(`+${CHAMPIONSHIP_POINTS[me.position - 1] ?? 0} championship points`);
      const finished = st.round >= def.rounds.length;
      let prize = 0;
      if (finished) {
        const order = Object.entries(st.points).sort((a, b) => b[1] - a[1]);
        const place = order.findIndex(([n]) => n === "You") + 1;
        prize = def.prizes[place - 1] ?? 0;
        if (place === 1 && !this.save.data.progress.championshipsWon.includes(def.id)) this.save.data.progress.championshipsWon.push(def.id);
        if (prize) lines.push(`Championship prize: ${prize.toLocaleString()} ¢`);
        credits += prize;
        this.save.data.progress.championship = null;
      }
      const snapshot: ChampionshipState = JSON.parse(JSON.stringify(st));
      again = undefined;
      next = {
        label: "Standings",
        run: () =>
          this.menus.showStandings(def, snapshot, finished, {
            next: () => this.startChampionshipRound(),
            menu: () => this.quitToMenu(),
          }),
      };
    } else if (cfg.mode === "drift") {
      credits = Math.min(5000, s.drift.score * 0.15) * diff.rewardMultiplier;
      xp = Math.min(700, 60 + s.drift.score * 0.03);
    } else if (cfg.mode === "timetrial") {
      credits = 300 * cfg.laps;
      xp = 80 * cfg.laps;
    } else {
      credits = (800 + 2200 * placeFactor) * diff.rewardMultiplier * lapFactor;
      xp = (100 + 300 * placeFactor) * diff.rewardMultiplier * lapFactor;
    }

    // Online: the next race is the host's to start.
    if (act.kind === "online") {
      again = undefined;
      next = { label: "Back to lobby", run: () => this.backToLobby() };
    }

    // Coins picked up on the road are paid on top.
    const coins = s.pickups.bank();
    if (coins > 0) {
      credits += coins;
      lines.push(`Coins collected: ${s.pickups.collectedCount} (+${coins.toLocaleString()} ¢)`);
    }

    if ((cfg.mode === "race" || cfg.mode === "elimination") && me.position === 1) p.wins++;
    const newRecord = this.save.recordRace(cfg.track.key, cfg.carId, s.player.bestLap, cfg.mode === "race" && me.finished ? me.time : 0);
    const { levelUp, newCars } = this.save.addRewards(credits, xp);
    if (s.bestGhostCandidate) {
      const old = this.save.loadGhost<GhostData>(cfg.track.key);
      if (!old || s.bestGhostCandidate.lapTime < old.lapTime) this.save.saveGhost(cfg.track.key, s.bestGhostCandidate);
    }
    this.save.save();
    this.state = "results";
    this.input.setTouchVisible(false);
    this.releaseWakeLock();
    this.audio.setMusicIntensity(0);
    const info: ResultsInfo = {
      title,
      win,
      mode: cfg.mode,
      results,
      lapTimes: s.player.lapTimes,
      reward: { credits: Math.round(credits), xp: Math.round(xp), levelUp, newRecord, newCars },
      stars,
      lines,
    };
    const actions = { again, next, replay: () => this.startReplay(), menu: () => this.quitToMenu() };
    this.lastResults = { info, actions };
    this.menus.showResults(info, actions);
    // A new level gave a car: say so (once, not again after a replay). Online
    // the room stays open, so there is no way to the Garage from here.
    if (newCars.length) this.menus.showNewCars(newCars, act.kind === "online" ? undefined : (id) => {
      this.quitToMenu();
      this.showGarage(id);
    });
  }

  private goToBriefing(e: CareerEvent): void {
    this.session?.dispose();
    this.session = null;
    this.endRaceUi();
    this.state = "menu";
    this.audio.playMusic("menu");
    if (!this.showcaseCar) this.createShowcase();
    this.showBriefing(e);
  }

  // ---------------------------------------------------------------- Replay
  private useWeapon(): void {
    if (this.state !== "race" || !this.session || !this.hud) return;
    const kind = this.session.weapons?.kind;
    const r = this.session.fireWeapon();
    if (r === "fired" && kind) {
      this.audio.weaponLaunch(kind);
      this.input.rumble(0.3, 120);
    } else if (r === "noTarget" || r === "charging") {
      this.hud.weaponRefused();
      if (r === "noTarget") this.hud.message(kind === "dabcha" ? (this.session.config.online ? "Nobody ahead of you to dance" : "Nobody left to dance") : "No car ahead to hit", 1.2);
    }
  }

  private useBooster(): void {
    if (this.state !== "race" || !this.session || !this.hud) return;
    const r = this.session.useBooster();
    if (r === "boosted") {
      this.audio.booster();
      this.input.rumble(0.5, 300);
      this.hud.message("🚀 BOOSTER!", 1.1);
    } else if (r === "charging") {
      this.hud.boosterRefused();
    }
  }

  /** NEXUS R-1: takes off, or comes down again. */
  private useFly(): void {
    if (this.state !== "race" || !this.session || !this.hud) return;
    const r = this.session.useFly();
    if (r === "flying") {
      this.input.rumble(0.35, 220);
      this.hud.message("🛸 FLYING!", 1.1);
    } else if (r === "charging" || r === "blocked") this.hud.flyRefused();
  }

  private toggleHeadlights(): void {
    if (this.state !== "race" || !this.session || !this.hud) return;
    const on = this.session.toggleHeadlights();
    this.hud.setLights(on);
    this.audio.click();
  }

  private startReplay(): void {
    const s = this.session;
    const w = this.world;
    if (!s || !w || s.replay.frames < 4) return;
    this.state = "replay";
    if (this.hud) this.hud.root.style.display = "none";
    // Silence the cars: the replay has only music and ambience.
    for (const car of s.cars) {
      car.engine?.update(car.def.engine.idleRpm, 0, 0, false);
      car.fly?.hush();
    }
    this.audio.updateRaceLayers(0, 0, 0);
    const cars = s.cars.map((c) => {
      c.vehicle.node.setEnabled(true);
      return { id: c.id, name: c.name, node: c.pose, visual: c.visual, data: s.replay.data(c.id) };
    });
    const player = new ReplayPlayer(cars, s.replay.frames, w.camera.camera, w.spline, w.terrain.heightAt, s.config.track.runoff);
    player.focus = s.cars.indexOf(s.player);
    this.replay = player;
    const speeds = [1, 0.5, 0.25, 2];
    let speedIndex = 0;
    this.replayTick = this.menus.showReplayBar({
      length: player.length,
      time: () => player.time,
      focusName: () => player.focusName,
      camera: () => {
        const m = player.cycleCamera();
        return m === "tv" ? "TV" : m === "chase" ? "Chase" : "Orbit";
      },
      paused: () => player.paused,
      togglePause: () => {
        if (player.time >= player.length) player.seek(0);
        player.paused = !player.paused;
      },
      seek: (t) => player.seek(t),
      speed: () => {
        speedIndex = (speedIndex + 1) % speeds.length;
        player.speed = speeds[speedIndex];
        return player.speed;
      },
      nextCar: () => player.nextCar(),
      exit: () => this.exitReplay(),
    });
  }

  /** Leaves the replay without showing anything (a new race or the menu follows). */
  private exitReplayState(): void {
    if (!this.replay) return;
    this.replay = null;
    this.replayTick = null;
    for (const c of this.session?.cars ?? []) if (c.eliminated && !c.isPlayer) c.vehicle.node.setEnabled(false);
    if (this.hud) this.hud.root.style.display = "";
  }

  private exitReplay(): void {
    if (this.state !== "replay") return;
    this.exitReplayState();
    this.state = "results";
    if (this.lastResults) this.menus.showResults(this.lastResults.info, this.lastResults.actions);
  }

  /** Coins of a race left before the finish are still paid out. */
  private bankCoins(): void {
    const v = this.session?.pickups.bank() ?? 0;
    if (v > 0) {
      this.save.addRewards(v, 0);
      this.save.save();
    }
  }

  private quitToMenu(): void {
    if (this.activity.kind === "online") this.leaveOnline();
    this.bankCoins();
    this.exitReplayState();
    this.session?.dispose();
    this.session = null;
    this.releaseWakeLock();
    this.showMenu();
  }

  private togglePause(): void {
    if (this.state === "race") {
      this.state = "paused";
      // A render scale change queued during the race: now nobody sees the hitch.
      this.dynRes.applyDeferred();
      this.audio.setPaused(true);
      this.input.setTouchVisible(false);
      // Online the race goes on behind the menu (the car just gets no input), and cannot be restarted.
      const online = !!this.session?.config.online;
      if (this.session) this.session.inputLocked = online;
      this.menus.showPause({
        resume: () => this.togglePause(),
        restart: online
          ? undefined
          : () => {
              this.audio.setPaused(false);
              if (this.lastConfig) this.beginSession(this.lastConfig);
            },
        settings: () => this.showSettings(() => {
          this.state = "race";
          this.togglePause();
        }),
        quit: () => {
          this.audio.setPaused(false);
          this.quitToMenu();
        },
      });
    } else if (this.state === "paused") {
      this.state = "race";
      if (this.session) this.session.inputLocked = false;
      this.audio.setPaused(false);
      this.menus.hide();
      this.input.setTouchVisible(this.input.usingTouch || isMobileDevice());
    }
  }

  private cycleCamera(): void {
    if (!this.world) return;
    if (this.state === "replay") {
      this.replay?.cycleCamera();
      return;
    }
    if (this.state !== "race" && this.state !== "paused") return;
    const mode = this.world.camera.cycle();
    this.save.data.settings.camera = mode;
    this.hud?.message(`View: ${CAMERA_NAMES[mode]}`, 1.2);
  }

  private endRaceUi(): void {
    this.hud?.dispose();
    this.hud = null;
  }

  private requestWakeLock(): void {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    wl?.request("screen").then((l) => (this.wakeLock = l)).catch(() => undefined);
  }

  private releaseWakeLock(): void {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  // ---------------------------------------------------------------- Frame
  private frame(dt: number): void {
    const w = this.world;
    if (!w || this.building) return;
    if (this.state === "replay" && this.replay) {
      this.replay.update(dt);
      w.aimHeadlight(this.session?.player.visual ?? null);
      const focus = this.replay.cars[this.replay.focus]?.node.position ?? w.camera.camera.position;
      w.updateEnvironment(dt, focus);
      this.replayTick?.();
    } else if (this.state === "race" || this.state === "results" || (this.state === "paused" && this.session?.config.online)) {
      this.session?.update(dt);
      if (this.hud && this.session) this.hud.update(this.session, dt, this.engine.getFps());
    } else if (this.showcase && this.showcaseNode) {
      if (this.inGarage && this.showcaseSpin) {
        if (this.showcaseFace === null) this.showcaseYaw = (this.showcaseYaw + dt * 0.5) % (Math.PI * 2);
        else {
          // Turn the short way round to the side that is asked for.
          const off = this.showcaseFace - this.facing();
          this.showcaseYaw += Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-dt * 6));
        }
        this.showcaseSpin.rotation.y = this.showcaseYaw;
      }
      this.showcase.update(this.showcaseNode.position, dt, w.terrain.heightAt);
      w.updateEnvironment(dt, this.showcaseNode.position);
    }
    this.dynRes.update(dt * 1000);
    w.scene.render();
  }
}

