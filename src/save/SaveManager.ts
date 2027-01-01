import type { Assists, DifficultyId } from "../game/Difficulty";
import { addNewDefaults, defaultBindings, normalizeBindings, type KeyBindings } from "../input/Bindings";

const BINDINGS_REVISION = 3;
import type { SteerResponseId } from "../input/Filters";
import type { UpgradeLevels } from "../vehicles/Upgrades";
import { isWeaponId, type WeaponId } from "../game/WeaponDefs";
import { CARS, CARS_BY_LEVEL, getCar, useBuiltCars, type CarDef } from "../vehicles/CarDefinitions";
import { assembleCar } from "../vehicles/AssembleCar";
import { cleanBuild, isBuiltId, missingItems, newBuildId, type CarBuild, type ShopItem } from "../vehicles/CarBuild";
import { isPaintUnlocked, paintPrice } from "../vehicles/Paints";
import { findGlow, glowPrice, isGlowUnlocked } from "../vehicles/Underglow";
import { GLASS_PRICE, factoryGlass, findGlass, isGlassUnlocked } from "../vehicles/Glass";
import { FACTORY_RIM, RIM_PRICE, isRimKnown, isRimUnlocked } from "../vehicles/Rims";

export const SAVE_KEY = "romanRace.save.v1";
export const BACKUP_KEY = SAVE_KEY + ".bak";
export const GHOST_PREFIX = "romanRace.ghost.";
export const SAVE_VERSION = 2;

export type QualityTier = "auto" | "low" | "medium" | "high" | "ultra";
export type SteeringMode = "buttons" | "tilt" | "slider";
export type CameraMode = "chase" | "far" | "heli" | "hood" | "bumper";
/** Background music (menus and races): the song files (src/audio/songs), the synth music, or none */
export type RaceMusic = "songs" | "synth" | "off";

export interface Settings {
  /** The player's name in races and standings ("" = "You") */
  playerName: string;
  /** Weapon picked for races */
  weapon: WeaponId;
  quality: QualityTier;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  raceMusic: RaceMusic;
  steeringMode: SteeringMode;
  steeringSensitivity: number;
  units: "kmh" | "mph";
  camera: CameraMode;
  manualGearbox: boolean;
  showFps: boolean;
  vibration: boolean;
  /** No camera shake, speed FOV or motion blur */
  reducedMotion: boolean;
  /** Blue/orange instead of green/red, plus symbols */
  colorblind: boolean;
  hudScale: "small" | "normal" | "large";
  /** Keyboard controls (two keys per action) */
  keyBindings: KeyBindings;
  /** Version of the default key set the bindings were last upgraded to */
  bindingsRevision: number;
  /** How quickly keys/buttons turn the wheel */
  steerResponse: SteerResponseId;
  /** Steering limiter: keeps the front tires at peak grip. Auto = on for keys and touch buttons. */
  steeringLimiter: "auto" | "on" | "off";
  /** Gamepad stick dead zone (0.02–0.3) and steering curve (1 = linear, 2.5 = very fine centre) */
  gamepadDeadzone: number;
  gamepadLinearity: number;
  /** Driving aids: from the difficulty, or the player's own choice */
  assistMode: "difficulty" | "custom";
  customAssists: Omit<Assists, "autoGearbox">;
}

/** Result of one career event. */
export interface EventResult {
  stars: number;
  /** Best position, lap time (s) or drift score, depending on the event type */
  best: number;
}

/** A car the player built, and when it was last changed (ms) */
export type SavedBuild = CarBuild & { at: number };

/** Most cars a player can have in the Workshop */
export const MAX_BUILDS = 20;

/** A championship in progress. */
export interface ChampionshipState {
  id: string;
  round: number;
  carId: string;
  difficulty: DifficultyId;
  /** Points per driver name ("You" for the player) */
  points: Record<string, number>;
  /** Finishing positions of the player per round */
  results: number[];
}

export interface LapRecord {
  bestLap: number;
  bestRace: number;
  carId: string;
  date: string;
}

export interface SaveData {
  version: number;
  createdAt: string;
  updatedAt: string;
  profile: { name: string; level: number; xp: number; credits: number; races: number; wins: number };
  garage: {
    owned: string[];
    selected: string;
    paint: Record<string, string>;
    upgrades: Record<string, UpgradeLevels>;
    /** Paints bought per car (the factory color is always available) */
    colors: Record<string, string[]>;
    /** Underglows bought per car (ids, see Underglow.ts) */
    glows: Record<string, string[]>;
    /** Underglow switched on per car (missing = off) */
    glow: Record<string, string>;
    /** Window tints bought per car (the factory tint is always available) */
    tints: Record<string, string[]>;
    /** Window tint on each car (missing = factory) */
    glass: Record<string, string>;
    /** Rim colours bought per car (the factory rims are always available) */
    wheels: Record<string, string[]>;
    /** Rim colour on each car (missing = factory) */
    rim: Record<string, string>;
    /** Cars the player built, by id (CarBuild.ts). Their colours are in the build itself. */
    builds: Record<string, SavedBuild>;
    /** Parts and special colours bought for built cars, good for all of them ("engine:v8", see ShopItem) */
    parts: string[];
    /** Ids of scrapped builds: another device that still has one must not bring it back */
    scrapped: string[];
  };
  progress: {
    unlockedTracks: string[];
    lastDifficulty: DifficultyId;
    lastLaps: number;
    lastOpponents: number;
    career: Record<string, EventResult>;
    championship: ChampionshipState | null;
    championshipsWon: string[];
  };
  records: Record<string, LapRecord>;
  settings: Settings;
}

/** Minimal Storage interface so tests can pass an in-memory fake. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export function defaultSettings(isMobile: boolean): Settings {
  return {
    playerName: "",
    weapon: "fire",
    quality: "auto",
    masterVolume: 0.8,
    musicVolume: 0.5,
    sfxVolume: 0.9,
    raceMusic: "songs",
    steeringMode: isMobile ? "buttons" : "buttons",
    steeringSensitivity: 1,
    units: "kmh",
    camera: "chase",
    manualGearbox: false,
    showFps: false,
    vibration: true,
    reducedMotion: false,
    colorblind: false,
    hudScale: isMobile ? "large" : "normal",
    keyBindings: defaultBindings(),
    bindingsRevision: BINDINGS_REVISION,
    steerResponse: "normal",
    steeringLimiter: "auto",
    gamepadDeadzone: 0.08,
    gamepadLinearity: 1.4,
    assistMode: "difficulty",
    customAssists: { abs: true, tcs: true, stability: 0.5, steering: 0.3, braking: 0, racingLine: true },
  };
}

/**
 * Gives the player, free, every car their level has reached that they don't
 * own yet (not the cars that must be bought). Returns the ids it gave.
 */
export function giveLevelCars(data: SaveData): string[] {
  const given: string[] = [];
  for (const car of CARS) {
    if (car.buyOnly || car.unlockLevel > data.profile.level || data.garage.owned.includes(car.id)) continue;
    data.garage.owned.push(car.id);
    given.push(car.id);
  }
  return given;
}

/** Fun cars every player gets from the start (player-only). */
const FREE_SPECIALS = ["titan", "squalo", "pipistrello"];

export function newSave(isMobile = false): SaveData {
  const now = new Date().toISOString();
  return {
    version: SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    profile: { name: "Driver", level: 1, xp: 0, credits: 5000, races: 0, wins: 0 },
    // The starter cars, and every other car of level 1 (Gold Car, for now).
    garage: { owned: [...new Set(["gladius", "fiora", ...FREE_SPECIALS, ...CARS.filter((c) => !c.buyOnly && c.unlockLevel <= 1).map((c) => c.id)])], selected: "gladius", paint: {}, upgrades: {}, colors: {}, glows: {}, glow: {}, tints: {}, glass: {}, wheels: {}, rim: {}, builds: {}, parts: [], scrapped: [] },
    progress: {
      unlockedTracks: ["coastal", "hills", "desert", "alpine", "antarctic", "volcano", "ocean", "forest", "pyramids", "space", "unicorns"],
      lastDifficulty: "amateur",
      lastLaps: 3,
      lastOpponents: 5,
      career: {},
      championship: null,
      championshipsWon: [],
    },
    records: {},
    settings: defaultSettings(isMobile),
  };
}

/** FNV-1a hash, enough to detect corruption (not tampering). */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

interface Envelope {
  checksum: string;
  data: SaveData;
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : []);

/** The built cars of a save, each one put right so that it can be assembled. */
function cleanBuilds(raw: unknown): Record<string, SavedBuild> {
  const out: Record<string, SavedBuild> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, b] of Object.entries(raw)) {
    const at = Number((b as SavedBuild | null)?.at);
    if (isBuiltId(id)) out[id] = { ...cleanBuild(b), at: Number.isFinite(at) ? at : 0 };
  }
  return out;
}

/** Upgrades older save formats. Add a case per version bump. */
export function migrate(raw: Record<string, unknown>, isMobile: boolean): SaveData {
  const base = newSave(isMobile);
  const data = raw as Partial<SaveData>;
  // v1 → v2: upgrades, career, championships and accessibility settings are
  // new; v1 players keep the three cars they already had.
  // Anything missing is filled in with defaults.
  const merged: SaveData = {
    ...base,
    ...data,
    profile: { ...base.profile, ...(data.profile ?? {}) },
    garage: { ...base.garage, ...(data.garage ?? {}), upgrades: { ...(data.garage?.upgrades ?? {}) }, colors: { ...(data.garage?.colors ?? {}) }, glows: { ...(data.garage?.glows ?? {}) }, glow: { ...(data.garage?.glow ?? {}) }, tints: { ...(data.garage?.tints ?? {}) }, glass: { ...(data.garage?.glass ?? {}) }, wheels: { ...(data.garage?.wheels ?? {}) }, rim: { ...(data.garage?.rim ?? {}) }, builds: cleanBuilds(data.garage?.builds), parts: texts(data.garage?.parts), scrapped: texts(data.garage?.scrapped) },
    progress: { ...base.progress, ...(data.progress ?? {}), career: { ...(data.progress?.career ?? {}) } },
    records: { ...(data.records ?? {}) },
    settings: { ...base.settings, ...(data.settings ?? {}), playerName: cleanName(data.settings?.playerName), customAssists: { ...base.settings.customAssists, ...(data.settings?.customAssists ?? {}) } },
    version: SAVE_VERSION,
  };
  // The gRSport cannon fired rockets before it fired snowflakes.
  if ((merged.settings.weapon as string) === "rocket") merged.settings.weapon = "snow";
  if (!isWeaponId(merged.settings.weapon)) merged.settings.weapon = "fire";
  merged.settings.keyBindings = normalizeBindings(merged.settings.keyBindings);
  // Once per save: new default keys (2 = V changes the camera).
  if ((data.settings?.bindingsRevision ?? 1) < BINDINGS_REVISION) merged.settings.keyBindings = addNewDefaults(merged.settings.keyBindings);
  merged.settings.bindingsRevision = BINDINGS_REVISION;
  for (const id of ["fiora", ...FREE_SPECIALS]) if (!merged.garage.owned.includes(id)) merged.garage.owned.push(id);
  // Levels give cars now: a player already past a car's level gets it.
  giveLevelCars(merged);
  // Paints became something to unlock: a color already on a car stays unlocked for it.
  for (const [carId, hex] of Object.entries(merged.garage.paint)) {
    if (typeof hex !== "string" || isPaintUnlocked(getCar(carId), merged.garage.colors[carId], hex)) continue;
    (merged.garage.colors[carId] ??= []).push(hex);
  }
  for (const t of base.progress.unlockedTracks) if (!merged.progress.unlockedTracks.includes(t)) merged.progress.unlockedTracks.push(t);
  return merged;
}

export class SaveManager {
  data: SaveData;
  /** Set when the main save was corrupted and the backup (or a new save) was used */
  recoveredFrom: "none" | "backup" | "new" = "none";
  /** Called after each save is written (the account sends it to the server) */
  onSaved: (() => void) | null = null;

  constructor(
    private readonly store: KeyValueStore,
    private readonly isMobile = false,
  ) {
    this.data = this.load();
    useBuiltCars((id) => this.builtCar(id));
  }

  private read(key: string): SaveData | null {
    const text = this.store.getItem(key);
    if (!text) return null;
    try {
      const env = JSON.parse(text) as Envelope;
      if (!env || typeof env !== "object" || !env.data) return null;
      if (checksum(JSON.stringify(env.data)) !== env.checksum) return null;
      return migrate(env.data as unknown as Record<string, unknown>, this.isMobile);
    } catch {
      return null;
    }
  }

  load(): SaveData {
    const main = this.read(SAVE_KEY);
    if (main) return main;
    const hadMain = this.store.getItem(SAVE_KEY) !== null;
    const backup = this.read(BACKUP_KEY);
    if (backup) {
      this.recoveredFrom = hadMain ? "backup" : "none";
      return backup;
    }
    this.recoveredFrom = hadMain ? "new" : "none";
    return newSave(this.isMobile);
  }

  save(): boolean {
    this.data.updatedAt = new Date().toISOString();
    const env: Envelope = { checksum: checksum(JSON.stringify(this.data)), data: this.data };
    const text = JSON.stringify(env);
    const prev = this.store.getItem(SAVE_KEY);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (prev) this.store.setItem(BACKUP_KEY, prev);
        this.store.setItem(SAVE_KEY, text);
        this.onSaved?.();
        return true;
      } catch (e) {
        // Storage full: drop the oldest ghost laps and try again.
        if (!this.freeSpace()) {
          console.warn("Save failed", e);
          return false;
        }
      }
    }
    return false;
  }

  /** Removes the oldest ghost. Returns false if there was nothing to remove. */
  freeSpace(): boolean {
    const ghosts: { key: string; date: number }[] = [];
    for (let i = 0; i < this.store.length; i++) {
      const key = this.store.key(i);
      if (!key || !key.startsWith(GHOST_PREFIX)) continue;
      try {
        const g = JSON.parse(this.store.getItem(key) ?? "{}") as { date?: number };
        ghosts.push({ key, date: g.date ?? 0 });
      } catch {
        ghosts.push({ key, date: 0 });
      }
    }
    if (ghosts.length === 0) return false;
    ghosts.sort((a, b) => a.date - b.date);
    this.store.removeItem(ghosts[0].key);
    return true;
  }

  saveGhost(trackKey: string, payload: object): void {
    const text = JSON.stringify({ ...payload, date: Date.now() });
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        this.store.setItem(GHOST_PREFIX + trackKey, text);
        return;
      } catch {
        if (!this.freeSpace()) return;
      }
    }
  }

  loadGhost<T>(trackKey: string): T | null {
    try {
      const text = this.store.getItem(GHOST_PREFIX + trackKey);
      return text ? (JSON.parse(text) as T) : null;
    } catch {
      return null;
    }
  }

  exportJson(): string {
    return JSON.stringify({ game: "roman-race", exportedAt: new Date().toISOString(), save: this.data }, null, 2);
  }

  /** Replaces the current progress with an exported file. Throws on invalid input. */
  importJson(text: string): void {
    const parsed = JSON.parse(text) as { game?: string; save?: Record<string, unknown> };
    if (parsed.game !== "roman-race" || !parsed.save || typeof parsed.save !== "object") {
      throw new Error("This file is not a Roman Race save.");
    }
    this.data = migrate(parsed.save, this.isMobile);
    this.save();
  }

  reset(): void {
    const settings = this.data.settings;
    this.data = newSave(this.isMobile);
    this.data.settings = settings;
    this.save();
  }

  /** Records a finished race. Returns true if the lap was a new record. */
  recordRace(trackKey: string, carId: string, bestLap: number, raceTime: number): boolean {
    const rec = this.data.records[trackKey];
    const valid = (t: number | undefined): t is number => typeof t === "number" && t > 0 && Number.isFinite(t);
    const newRecord = valid(bestLap) && (!rec || !valid(rec.bestLap) || bestLap < rec.bestLap);
    const newRace = valid(raceTime) && (!rec || !valid(rec.bestRace) || raceTime < rec.bestRace);
    this.data.records[trackKey] = {
      bestLap: newRecord ? bestLap : rec?.bestLap ?? 0,
      bestRace: newRace ? raceTime : rec?.bestRace ?? 0,
      carId: newRecord ? carId : rec?.carId ?? carId,
      date: newRecord ? new Date().toISOString() : rec?.date ?? new Date().toISOString(),
    };
    return newRecord;
  }

  /** Built cars as the game drives them (a build is replaced, never changed, when it is edited) */
  private readonly assembled = new WeakMap<CarBuild, CarDef>();

  private builtCar(id: string): CarDef | undefined {
    const build = isBuiltId(id) ? this.data.garage.builds[id] : undefined;
    if (!build) return undefined;
    let def = this.assembled.get(build);
    if (!def) this.assembled.set(build, (def = assembleCar(build, id)));
    return def;
  }

  /** What a build still needs before it can be driven. */
  missing(build: CarBuild): ShopItem[] {
    return missingItems(build, this.data.garage.parts, this.data.profile.level);
  }

  /** The player can race this car: one they own, or one they built with every part bought. */
  owns(carId: string): boolean {
    const g = this.data.garage;
    if (!isBuiltId(carId)) return g.owned.includes(carId);
    return !!g.builds[carId] && !this.missing(g.builds[carId]).length;
  }

  /** The cars of the Workshop, finished or not, oldest first. */
  builtCars(): CarDef[] {
    return Object.keys(this.data.garage.builds).sort().map(getCar);
  }

  /** Every car the player can race: the ones they own by level, then the ones they built. */
  cars(): CarDef[] {
    return [...CARS_BY_LEVEL(), ...this.builtCars()].filter((c) => this.owns(c.id));
  }

  /** The car picked in the Garage; another one if that is gone or not finished. */
  fixSelected(): string {
    const g = this.data.garage;
    if (!this.owns(g.selected)) g.selected = g.owned[0];
    return g.selected;
  }

  /** A built car racing in the championship under way: it can't be changed or scrapped until that is over. */
  isBusy(carId: string): boolean {
    return this.data.progress.championship?.carId === carId;
  }

  /** Stores a build (a new one without an id) and returns its id. Null if the Workshop is full or the car is busy. */
  saveBuild(build: CarBuild, id?: string): string | null {
    const g = this.data.garage;
    const old = id !== undefined && id in g.builds;
    if (old ? this.isBusy(id) : Object.keys(g.builds).length >= MAX_BUILDS) return null;
    const key = old ? id : newBuildId();
    g.builds[key] = { ...cleanBuild(build), at: Date.now() };
    this.fixSelected();
    this.save();
    return key;
  }

  /** Takes a built car apart: it and its upgrades are gone, the parts stay the player's. */
  scrapBuild(id: string): boolean {
    const g = this.data.garage;
    if (!(id in g.builds) || this.isBusy(id)) return false;
    delete g.builds[id];
    delete g.upgrades[id];
    g.scrapped = [...g.scrapped, id].slice(-200);
    this.fixSelected();
    this.save();
    return true;
  }

  /** Buys parts and colours for built cars. False (and nothing bought) if one needs a level or the credits are short. */
  buyItems(items: ShopItem[]): boolean {
    const g = this.data.garage;
    const wanted = items.filter((i) => !g.parts.includes(i.key));
    if (wanted.some((i) => i.level !== undefined)) return false;
    if (!this.spend(wanted.reduce((a, i) => a + (i.price ?? 0), 0))) return false;
    g.parts.push(...wanted.map((i) => i.key));
    this.save();
    return true;
  }

  /** The paint on a car. */
  paintOf(carId: string): string {
    return (isBuiltId(carId) ? undefined : this.data.garage.paint[carId]) ?? getCar(carId).colors.paint;
  }

  /** Puts a paint on a car (a built car's is part of its build). */
  setPaint(carId: string, hex: string): void {
    if (!isBuiltId(carId)) this.data.garage.paint[carId] = hex;
  }

  /** Spends credits if there are enough. */
  spend(amount: number): boolean {
    if (this.data.profile.credits < amount) return false;
    this.data.profile.credits -= amount;
    return true;
  }

  /** Buys a paint for a car and puts it on. False if it is not affordable. */
  unlockPaint(carId: string, hex: string): boolean {
    const g = this.data.garage;
    if (!isPaintUnlocked(getCar(carId), g.colors[carId], hex)) {
      if (!this.spend(paintPrice(hex))) return false;
      (g.colors[carId] ??= []).push(hex);
    }
    g.paint[carId] = hex;
    this.save();
    return true;
  }

  /** Buys an underglow for a car and switches it on. False if it is unknown or not affordable. */
  unlockGlow(carId: string, id: string): boolean {
    const g = this.data.garage;
    if (!findGlow(id)) return false;
    if (!isGlowUnlocked(g.glows[carId], id)) {
      if (!this.spend(glowPrice(id))) return false;
      (g.glows[carId] ??= []).push(id);
    }
    g.glow[carId] = id;
    this.save();
    return true;
  }

  /** Switches a bought underglow on, or the underglow off (null). False if it was not bought. */
  setGlow(carId: string, id: string | null): boolean {
    const g = this.data.garage;
    if (id === null) delete g.glow[carId];
    else if (!isGlowUnlocked(g.glows[carId], id)) return false;
    else g.glow[carId] = id;
    this.save();
    return true;
  }

  /** The underglow switched on for a car, or null. */
  glowOf(carId: string): string | null {
    if (isBuiltId(carId)) return this.data.garage.builds[carId]?.look.glow ?? null;
    const id = this.data.garage.glow[carId];
    return id && findGlow(id) && isGlowUnlocked(this.data.garage.glows[carId], id) ? id : null;
  }

  /** Buys a window tint for a car and puts it on. False if it is unknown or not affordable. */
  unlockGlass(carId: string, id: string): boolean {
    const g = this.data.garage;
    const car = getCar(carId);
    if (!findGlass(id)) return false;
    if (!isGlassUnlocked(car, g.tints[carId], id)) {
      if (!this.spend(GLASS_PRICE)) return false;
      (g.tints[carId] ??= []).push(id);
    }
    g.glass[carId] = id;
    this.save();
    return true;
  }

  /** The window tint on a car (its factory tint unless another was bought and put on). */
  glassOf(carId: string): string {
    const car = getCar(carId);
    if (isBuiltId(carId)) return this.data.garage.builds[carId]?.look.glass ?? factoryGlass(car);
    const id = this.data.garage.glass[carId];
    return id && findGlass(id) && isGlassUnlocked(car, this.data.garage.tints[carId], id) ? id : factoryGlass(car);
  }

  /** Buys a rim colour for a car and puts it on. False if it is unknown or not affordable. */
  unlockRim(carId: string, id: string): boolean {
    const g = this.data.garage;
    if (!isRimKnown(id)) return false;
    if (!isRimUnlocked(g.wheels[carId], id)) {
      if (!this.spend(RIM_PRICE)) return false;
      (g.wheels[carId] ??= []).push(id);
    }
    g.rim[carId] = id;
    this.save();
    return true;
  }

  /** The rim colour on a car (its factory rims unless others were bought and put on). */
  rimOf(carId: string): string {
    if (isBuiltId(carId)) return this.data.garage.builds[carId]?.look.rim ?? FACTORY_RIM;
    const id = this.data.garage.rim[carId];
    return id && isRimKnown(id) && isRimUnlocked(this.data.garage.wheels[carId], id) ? id : FACTORY_RIM;
  }

  /** Stores a career result if it is better than the previous one. Returns the stars gained. */
  recordEvent(eventId: string, stars: number, best: number, lowerIsBetter: boolean): number {
    const prev = this.data.progress.career[eventId];
    const gained = Math.max(0, stars - (prev?.stars ?? 0));
    const better = !prev || (lowerIsBetter ? best < prev.best : best > prev.best);
    this.data.progress.career[eventId] = { stars: Math.max(stars, prev?.stars ?? 0), best: better ? best : prev.best };
    return gained;
  }

  get totalStars(): number {
    return Object.values(this.data.progress.career).reduce((a, r) => a + r.stars, 0);
  }

  /** Pays a race. A new level gives its car (newCars: their ids, for the "New car" window). */
  addRewards(credits: number, xp: number): { levelUp: boolean; newCars: string[] } {
    const p = this.data.profile;
    p.credits += Math.round(credits);
    p.xp += Math.round(xp);
    let levelUp = false;
    while (p.xp >= xpForLevel(p.level + 1)) {
      p.level++;
      levelUp = true;
    }
    return { levelUp, newCars: levelUp ? giveLevelCars(this.data) : [] };
  }
}

export function xpForLevel(level: number): number {
  return Math.round(500 * (level - 1) ** 1.6);
}

/** A player name as stored: trimmed, at most 16 characters ("" when missing). */
export function cleanName(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, 16) : "";
}
