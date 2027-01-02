import { CARS_BY_LEVEL, classIndex, findCar, getCar, type CarClass, type CarDef } from "../vehicles/CarDefinitions";
import { assembleCar } from "../vehicles/AssembleCar";
import { isBuiltId, newBuild } from "../vehicles/CarBuild";
import { builderScreen, type BuilderOptions } from "./Builder";
import { TRACKS, getTrack, ownLight, type TimeOfDay, type Weather } from "../tracks/TrackDefinitions";
import { WEATHER_NAMES } from "../graphics/Weather";
import { DIFFICULTIES, DIFFICULTY_ORDER, type DifficultyId } from "../game/Difficulty";
import type { RaceMode, RaceResult } from "../game/RaceSession";
import type { ChampionshipState, SaveManager, Settings } from "../save/SaveManager";
import { MAX_BUILDS, xpForLevel } from "../save/SaveManager";
import { button, el, escapeHtml, formatTime } from "./dom";
import { carCard, rating, specSheet, starText } from "./CarCard";
import { stageX } from "./Rotate";
import { netCarId, netCarName } from "../net/NetCar";
import type { CarRule, RaceSetup, RoomInfo, RoomOptions, RoomSummary } from "../net/NetClient";
import { credentialProblem, MIN_PASSWORD, type Account, type LoginChoice, type SyncStatus } from "../net/Account";
import { BIND_ACTIONS, clearBinding, defaultBindings, keyLabel, rebind } from "../input/Bindings";
import { WEAPONS, WEAPON_RECHARGE, rechargeAfter, weaponFor, weaponsFor, type WeaponId } from "../game/WeaponDefs";
import { CUSTOM_MAPS, getCustomMap, type CustomMapDef, type CustomMapId } from "../game/CustomMaps";
import { FULL_UPGRADES, MAX_UPGRADE_LEVEL, UPGRADES, applyUpgrades, performanceIndex, starRating, upgradeCost } from "../vehicles/Upgrades";
import { PAINT_PRICES, findPaint, isPaintUnlocked, paintPrice, paintsFor, type PaintTier } from "../vehicles/Paints";
import { GLASS_PRICE, factoryGlass, glassSwatch, glassesFor, isGlassUnlocked } from "../vehicles/Glass";
import { FACTORY_RIM, RIM_PRICE, isRimUnlocked, rimSwatch, rimsFor } from "../vehicles/Rims";
import { GLOWS, GLOW_PRICES, findGlow, glowPrice, glowSwatch, isGlowUnlocked, type GlowTier } from "../vehicles/Underglow";
import { CAREER, CHAMPIONSHIPS, CHAMPIONSHIP_POINTS, EVENT_TYPE_HELP, EVENT_TYPE_NAMES, type CareerEvent, type ChampionshipDef } from "../game/Career";

/** A custom map id: a quick race on that map's tracks only (see CustomMaps). */
export type SetupKind = "quick" | "timetrial" | CustomMapId;

export interface SetupChoice {
  mode: RaceMode;
  trackKey: string;
  carId: string;
  paint: string;
  difficulty: DifficultyId;
  laps: number;
  opponents: number;
  timeOfDay: TimeOfDay;
  weather: Weather;
}

export interface RewardInfo {
  credits: number;
  xp: number;
  levelUp: boolean;
  newRecord: boolean;
  /** Cars the new level gave (ids) */
  newCars: string[];
}

export interface ResultsInfo {
  title: string;
  /** Gold title (wins) */
  win: boolean;
  mode: RaceMode;
  results: RaceResult[];
  lapTimes: number[];
  reward: RewardInfo;
  /** Career stars earned (null when not a career event) */
  stars: number | null;
  /** Extra lines (targets, drift score, standings note) */
  lines: string[];
}

const TIPS = [
  "Brake in a straight line, then turn in. Tires can't give full grip for braking and turning at once.",
  "Smooth steering keeps the weight balanced. Sudden inputs make the car slide.",
  "Sand traps slow you down a lot. Stay on the asphalt or the curbs.",
  "Lost? Press R (or the ⟲ button) to reset onto the track.",
  "Time Trial saves a ghost of your best lap. Race against yourself!",
  "On Legend there are no driving aids: feather the throttle out of corners.",
  "Your progress is saved in this browser. Export it from Settings to keep a backup.",
  "Rear-drive cars can slide under power. Front-drive cars push wide if you accelerate too early.",
  "Rain cuts grip by about a quarter: brake earlier and be gentle with the throttle.",
  "Upgrades in the Garage make any car faster. Tires and brakes help the most in corners.",
  "In Drift events, chain slides together to build the combo multiplier up to ×5.",
  "Elimination: the last car at the end of each lap is out. Never be last!",
  "Watch the replay after a race: TV cameras, chase cam and orbit.",
];

/** Cyrillic capitals that look like Latin ones */
const CYRILLIC_LATIN: Record<string, string> = { А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y" };

/** " · 🔥": the weapon a player of the lobby races with (Fire when none or not for their car) */
const weaponIcon = (w: string | undefined, carId: string): string => {
  const def = WEAPONS.find((x) => x.id === weaponFor((w ?? "fire") as WeaponId, carId));
  return def ? ` · <span title="${escapeHtml(def.name)}">${def.icon}</span>` : "";
};

/** The map's static picture (public/maps, made by tools/map-shots.mjs) */
const mapPic = (trackKey: string): string => `${import.meta.env.BASE_URL}maps/${trackKey}.webp`;

/** One choice of a dialog (see Menus.dialog) */
interface Choice {
  id: string;
  label: string;
  icon?: string;
  /** Picture on top (a map) */
  img?: string;
  /** HTML before the label (a class badge) */
  badge?: string;
  sub?: string;
  desc?: string;
  locked?: boolean;
}

interface ChoiceSection {
  title?: string;
  items: Choice[];
  current: string;
  pick: (id: string) => void;
  className?: string;
}

/** The account's sync status: on the main menu, and in full on the account screen */
const SYNC_SHORT: Record<SyncStatus, string> = { guest: "", synced: "✓ synced", syncing: "syncing…", pending: "saving…", offline: "offline", expired: "log in again" };
const SYNC_LONG: Record<SyncStatus, string> = {
  guest: "",
  synced: "✓ Your progress is saved to your account.",
  syncing: "Syncing your progress…",
  pending: "Your latest progress is about to be sent.",
  offline: "The server can't be reached. Your progress is kept on this device and is sent when the connection is back.",
  expired: "You were logged out on the server. Log in again: nothing played here is lost.",
};

/** The Workshop's last slide: an empty place to build a car on */
const NEW_CAR = "my_new";

/** The Garage and the Workshop: what the game does for them */
export interface GarageActions {
  /** Open on the cars the player built */
  workshop: boolean;
  preview: (carId: string, look: { paint: string; glass?: string; glow?: string | null; rim?: string }, locked: boolean) => void;
  previewBuild: BuilderOptions["preview"];
  /** Opens the builder: on a built car, a copy of it, or a new car (null) */
  build: (id: string | null, copy?: boolean) => void;
  back: () => void;
}

const TIME_NAMES: Record<TimeOfDay, string> = { morning: "Morning", noon: "Noon", sunset: "Sunset", night: "Night" };

export interface OnlineScreen {
  status: (text: string, error?: boolean) => void;
  busy: (on: boolean) => void;
  /** The rooms there are (null: the server can't be reached) */
  rooms: (rooms: RoomSummary[] | null) => void;
  isOpen: () => boolean;
}

export interface LobbyScreen {
  update: (room: RoomInfo) => void;
  status: (text: string, error?: boolean) => void;
  isOpen: () => boolean;
}

const stars = (n: number, max = 3) => `<span class="stars">${"★".repeat(n)}<span class="off">${"★".repeat(Math.max(0, max - n))}</span></span>`;

/** All HTML menus. Every method replaces the current screen. */
export class Menus {
  private screen: HTMLElement | null = null;
  /** Cleanup of the current screen (window listeners) */
  private onHide: (() => void) | null = null;
  /** Closes the open dialog (see dialog) */
  private closeDialog: (() => void) | null = null;

  /** Redraws the account status on the current screen (main menu or account screen) */
  private accountRefresh: (() => void) | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly save: SaveManager,
    private readonly sound: () => void,
    private readonly account: Account | null = null,
  ) {}

  /** The account's status or user changed: show it. */
  accountChanged(): void {
    this.accountRefresh?.();
  }

  /** True while the main menu is on screen */
  get onMainMenu(): boolean {
    return !!this.screen?.classList.contains("main-menu");
  }

  private show(node: HTMLElement): void {
    this.hide();
    this.screen = node;
    this.root.appendChild(node);
    node.querySelectorAll("button").forEach((b) => b.addEventListener("click", this.sound));
  }

  hide(): void {
    this.closeDialog?.();
    this.onHide?.();
    this.onHide = null;
    this.accountRefresh = null;
    this.screen?.remove();
    this.screen = null;
  }

  // ------------------------------------------------------------------ Loading
  private loadingBar: HTMLElement | null = null;
  private loadingLabel: HTMLElement | null = null;

  showLoading(title: string): void {
    const s = el("div", "screen loading");
    s.innerHTML = `
      <div class="brand small">ROMAN RACE</div>
      <div class="byline">by Ruslan &amp; Roman</div>
      <div class="loading-kicker">Track</div>
      <div class="loading-title">${escapeHtml(title)}</div>
      <div class="progress"><div class="progress-bar"></div></div>
      <div class="loading-label">Preparing…</div>
      <div class="tip"><b>Tip:</b> ${escapeHtml(TIPS[Math.floor(Math.random() * TIPS.length)])}</div>`;
    this.show(s);
    this.loadingBar = s.querySelector(".progress-bar");
    this.loadingLabel = s.querySelector(".loading-label");
  }

  setLoading(fraction: number, label: string): void {
    if (this.loadingBar) this.loadingBar.style.width = `${Math.round(fraction * 100)}%`;
    if (this.loadingLabel) this.loadingLabel.textContent = label;
  }

  /** Loading has made no progress for a long time: explain and offer a way out. */
  showLoadingStalled(stage: string, actions: { lowQuality: () => void; reload: () => void }): void {
    const screen = this.loadingBar?.closest(".screen.loading");
    if (!screen || screen.querySelector(".loading-help")) return;
    const box = el("div", "loading-help");
    box.innerHTML = `<p>Loading is taking unusually long (stuck at “${escapeHtml(stage)}”).</p>`;
    const row = el("div", "loading-help-buttons");
    row.append(button("Retry with low quality", actions.lowQuality, "btn primary"), button("Reload", actions.reload, "btn"));
    box.appendChild(row);
    screen.appendChild(box);
  }

  // ------------------------------------------------------------------ Main menu
  showMain(actions: {
    career: () => void;
    race: () => void;
    custom: () => void;
    championship: () => void;
    trial: () => void;
    multiplayer: () => void;
    garage: () => void;
    workshop: () => void;
    records: () => void;
    settings: () => void;
    credits: () => void;
    /** Opens the account screen (none: no accounts) */
    account?: () => void;
  }): void {
    const p = this.save.data.profile;
    const next = xpForLevel(p.level + 1);
    const prev = xpForLevel(p.level);
    const frac = Math.max(0, Math.min(1, (p.xp - prev) / Math.max(1, next - prev)));
    const s = el("div", "screen main-menu");
    s.innerHTML = `
      <div class="brand">
        <div class="laurel">❦</div>
        <h1>ROMAN RACE</h1>
        <div class="subtitle">Glory on the roads of the empire <span class="byline">· by Ruslan &amp; Roman</span></div>
      </div>
      <div class="menu-col"></div>
      <div class="profile-card">
        <div class="profile-row"><span>Level ${p.level}</span><span>${p.credits.toLocaleString()} ¢</span></div>
        <div class="xp"><div class="xp-bar" style="width:${frac * 100}%"></div></div>
        <div class="profile-row small"><span>${p.races} races · ${p.wins} wins</span><span>${this.save.totalStars} ★</span></div>
      </div>
      <div class="version"></div>`;
    const card = s.querySelector(".profile-card")!;
    const version = s.querySelector<HTMLElement>(".version")!;
    let refresh: (() => void) | null = null;
    if (actions.account) {
      const chip = button("", actions.account, "account-chip");
      card.appendChild(chip);
      refresh = () => {
        const a = this.account;
        const name = a?.username;
        chip.innerHTML = name ? `👤 <b>${escapeHtml(name)}</b> · ${escapeHtml(SYNC_SHORT[a!.status])}` : "👤 Log in · keep progress on every device";
        chip.classList.toggle("warn", !!a && (a.status === "expired" || a.status === "offline"));
        version.textContent = `v1.0 · ${name ? `Progress saved to ${name}'s account` : "Progress saved in this browser"}`;
      };
      refresh();
    } else version.textContent = "v1.0 · Progress saved in this browser";
    const col = s.querySelector(".menu-col")!;
    const pair = el("div", "menu-pair");
    pair.append(button("Garage", actions.garage, "btn"), button("Workshop", actions.workshop, "btn"));
    col.append(
      button("Career", actions.career, "btn primary"),
      button("Quick Race", actions.race, "btn"),
      button("✦ Custom Race", actions.custom, "btn custom"),
      button("Championship", actions.championship, "btn"),
      button("Time Trial", actions.trial, "btn"),
      button("Multiplayer", actions.multiplayer, "btn"),
      pair,
      button("Records", actions.records, "btn"),
      button("Settings", actions.settings, "btn"),
      button("Credits", actions.credits, "btn ghost"),
    );
    this.show(s);
    // After show(): showing a screen clears the previous one's refresh.
    this.accountRefresh = refresh;
  }

  // ------------------------------------------------------------------ Multiplayer
  /**
   * Create a room or join one: by its code, or from the list of rooms there
   * are (`rooms` fills it). `create` gets the code typed (empty: a random
   * code), which cars the room races, with or without weapons, and a password (empty: open to all);
   * `join` always gets 4 letters, and the password typed.
   */
  showOnline(o: {
    name: string;
    server: string;
    create: (code: string, name: string, options: RoomOptions) => void;
    join: (code: string, name: string, password: string) => void;
    back: () => void;
  }): OnlineScreen {
    const s = el("div", "screen online");
    s.innerHTML = `<h2>Multiplayer</h2>
      <div class="panel settings-grid online-form">
        <label>Your name<input type="text" data-k="name" maxlength="16" autocomplete="nickname"></label>
        <label>Room name<input type="text" data-k="room" maxlength="15" placeholder="optional" autocomplete="off"></label>
        <label>Room code<input type="text" data-k="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false"></label>
        <label>Password<input type="password" data-k="password" maxlength="32" placeholder="none: open room" autocomplete="off"></label>
        <div class="online-cars"><span>Cars in a new room</span><div class="opts"></div></div>
        <div class="online-weapons"><span>Weapons in a new room</span><div class="opts"></div></div>
      </div>
      <p class="hint">Create room: give it a name (up to 15 characters) and a code (like AAAA) if you like, or leave them empty and they are picked for you. With a password, only friends who type it can join.<br>Join room: pick a room below, or type its code (and its password if it has one).</p>
      <div class="online-status" role="status"></div>
      <div class="menu-row"></div>
      <section class="panel online-rooms"><h3>Rooms</h3><ul class="room-list"><li class="hint">Looking for rooms…</li></ul></section>
      <p class="hint">Own cars: you race a car you own, as you upgraded it. All cars: every car is open, all fully upgraded.<br>Server: ${escapeHtml(o.server)}</p>`;
    const name = s.querySelector<HTMLInputElement>('[data-k="name"]')!;
    const code = s.querySelector<HTMLInputElement>('[data-k="code"]')!;
    const password = s.querySelector<HTMLInputElement>('[data-k="password"]')!;
    const roomName = s.querySelector<HTMLInputElement>('[data-k="room"]')!;
    const list = s.querySelector<HTMLElement>(".room-list")!;
    const statusEl = s.querySelector<HTMLElement>(".online-status")!;
    name.value = o.name;
    const playerName = () => name.value.trim() || "Racer";
    const status = (text: string, error = false) => {
      statusEl.textContent = text;
      statusEl.classList.toggle("error", error);
    };
    let cars: CarRule = "owned";
    const carsBox = s.querySelector<HTMLElement>(".online-cars .opts")!;
    const renderCars = () =>
      this.renderOpts<CarRule>(carsBox, [{ id: "owned", label: "Own cars" }, { id: "all", label: "All cars", sub: "full power" }], () => cars, (v) => (cars = v), renderCars);
    renderCars();
    let weapons = true;
    const weaponsBox = s.querySelector<HTMLElement>(".online-weapons .opts")!;
    const renderWeapons = () =>
      this.renderOpts<"on" | "off">(weaponsBox, [{ id: "on", label: "With weapons" }, { id: "off", label: "No weapons", sub: "pure racing" }], () => (weapons ? "on" : "off"), (v) => (weapons = v === "on"), renderWeapons);
    renderWeapons();
    // Latin letters only; Cyrillic look-alikes (a Russian keyboard) become their Latin twins.
    code.addEventListener("input", () => (code.value = [...code.value.toUpperCase()].map((ch) => CYRILLIC_LATIN[ch] ?? ch).join("").replace(/[^A-Z]/g, "")));
    const create = button("Create room", () => {
      if (code.value.length && code.value.length !== 4) {
        status("A room code is 4 letters (or leave it empty for a random one)", true);
        code.focus();
        return;
      }
      o.create(code.value, playerName(), { name: [...roomName.value.trim()].slice(0, 15).join(""), cars, weapons, password: password.value.trim() });
    }, "btn primary");
    /** Joins room `c`; `locked`: it is known to have a password */
    const joinRoom = (c: string, locked = false) => {
      code.value = c;
      if (locked && !password.value.trim()) {
        status(`Room ${c} has a password: type it, then press Join`, true);
        password.focus();
        return;
      }
      o.join(c, playerName(), password.value.trim());
    };
    const join = button("Join room", () => {
      if (code.value.length !== 4) {
        status("Enter the 4-letter room code, or pick a room below", true);
        code.focus();
        return;
      }
      joinRoom(code.value);
    });
    code.addEventListener("keydown", (e) => e.key === "Enter" && join.click());
    password.addEventListener("keydown", (e) => e.key === "Enter" && join.click());
    s.querySelector(".menu-row")!.append(create, join, button("Back", o.back, "btn ghost"));
    let joinButtons: HTMLButtonElement[] = [];
    let busy = false;
    this.show(s);
    return {
      status,
      busy: (on) => {
        busy = on;
        create.disabled = join.disabled = on;
        for (const b of joinButtons) b.disabled = on;
      },
      rooms: (rooms) => {
        joinButtons = [];
        if (!rooms) {
          list.innerHTML = `<li class="hint">Could not reach the multiplayer server.</li>`;
          return;
        }
        if (!rooms.length) {
          list.innerHTML = `<li class="hint">No rooms yet: create one!</li>`;
          return;
        }
        list.innerHTML = "";
        for (const r of rooms) {
          const li = el("li", "room-row");
          const full = r.players >= r.max;
          li.innerHTML = `<b class="room-row-code">${escapeHtml(r.code)}</b>
            <span class="room-row-host"><b>${escapeHtml(r.name || "Room")}</b> <small>${escapeHtml(r.host || "—")}</small></span>
            <span class="room-row-info">${r.players}/${r.max}${r.locked ? " · 🔒" : ""} · ${r.cars === "all" ? "All cars" : "Own cars"}${r.weapons === false ? " · No weapons" : ""}</span>`;
          const b = button(full ? "Full" : "Join", () => joinRoom(r.code, r.locked), "btn small");
          b.disabled = full || busy;
          if (!full) joinButtons.push(b);
          li.appendChild(b);
          list.appendChild(li);
        }
      },
      isOpen: () => s.isConnected,
    };
  }

  /**
   * The room: players (left), the race (right, picked by the host) and, in
   * the clear middle over the 3D turntable, this player's own car (`carId`;
   * from the cars they own, or any car in an All cars room) with arrows to
   * change it (`preview` puts it on the turntable), and their weapon when the
   * room has weapons. `changeCar` / `changeMe`: they changed, tell the others.
   */
  showLobby(o: {
    room: RoomInfo;
    you: string;
    carId: string;
    preview: (carId: string) => void;
    changeSetup: (s: RaceSetup) => void;
    changeCar: (carId: string) => void;
    changeMe: () => void;
    /** A guest pressed Ready (or took it back) */
    ready: (on: boolean) => void;
    start: () => void;
    leave: () => void;
  }): LobbyScreen {
    const all = o.room.cars === "all";
    const weapons = o.room.weapons !== false;
    const rules = [all ? "All cars · full power" : "Own cars", weapons ? "With weapons (3 s hits)" : "No weapons"].join(" · ");
    const s = el("div", "screen online lobby");
    s.innerHTML = `<div class="lobby-head"><h2><span class="room-name"></span> <span class="room-code"></span>${o.room.locked ? ` <span class="room-lock" title="Joining needs the password">🔒</span>` : ""}</h2>
        <div class="lobby-rules">${escapeHtml(rules)}</div></div>
      <div class="lobby-main">
        <section class="panel lobby-side"><h3>Players</h3><ul class="lobby-players"></ul></section>
        <div class="lobby-stage">
          <button class="gs-arrow prev" type="button" aria-label="Previous car">‹</button>
          <div class="lobby-car-info"></div>
          <button class="gs-arrow next" type="button" aria-label="Next car">›</button>
        </div>
        <section class="panel lobby-side"><h3>Race</h3><div class="lobby-setup"></div><p class="lobby-wait" role="status"></p></section>
      </div>
      <div class="lobby-bottom">
        <div class="lobby-loadout"></div>
        <div class="online-status" role="status"></div>
        <div class="menu-row"></div>
      </div>`;
    const statusEl = s.querySelector<HTMLElement>(".online-status")!;
    const setupEl = s.querySelector<HTMLElement>(".lobby-setup")!;
    const row = s.querySelector<HTMLElement>(".menu-row")!;
    const startBtn = button("Start race", o.start, "btn primary");
    // Guests: Ready (pressed again: not ready). The host starts once every guest is ready.
    const readyBtn = button("Ready", () => o.ready(!room.players.find((p) => p.id === o.you)?.ready), "btn primary ready-btn");
    row.append(startBtn, readyBtn, button("Leave room", o.leave, "btn ghost"));
    const waitEl = s.querySelector<HTMLElement>(".lobby-wait")!;
    // Your car (from the cars you own, or any car in an All cars room), on the turntable, and the weapon it takes.
    const garage = this.save.data.garage;
    const loadout = s.querySelector<HTMLElement>(".lobby-loadout")!;
    const info = s.querySelector<HTMLElement>(".lobby-car-info")!;
    const cars = [...CARS_BY_LEVEL(), ...this.save.builtCars()].filter((c) => all || this.save.owns(c.id));
    let index = Math.max(0, cars.findIndex((c) => c.id === o.carId));
    const showCar = () => {
      const car = cars[index];
      const def = applyUpgrades(car, all ? FULL_UPGRADES : garage.upgrades[car.id]);
      const owned = this.save.owns(car.id);
      info.innerHTML = `<div class="gs-name"><span class="cls cls-${car.carClass}">${car.carClass}</span>${escapeHtml(car.name)}${car.custom ? " 🔧" : ""}</div>
        <div class="gs-rating">${rating(starRating(def))}<span class="pi">PI ${performanceIndex(def)}${all ? " · full power" : ""}</span></div>
        <div class="gs-state ${owned ? "ok" : "price"}">${owned ? "Your car" : "🔓 Open in this room"} · ${index + 1} / ${cars.length}</div>`;
      // One button: the car and its weapon; it opens the dialog to change them.
      const w = this.currentWeapon(car.id);
      this.carButton(loadout, car.id, openLoadout, weapons ? `<span class="pick-weapon" title="Weapon">${w.icon} ${escapeHtml(w.name)}</span>` : "", `PI ${performanceIndex(def)} · ${owned ? "Your car" : "🔓 Open in this room"}`);
    };
    const pickCar = (i: number) => {
      index = i;
      showCar();
      o.preview(cars[index].id);
      o.changeCar(cars[index].id);
    };
    const step = (d: number) => {
      if (cars.length > 1) pickCar((index + d + cars.length) % cars.length);
    };
    const openLoadout = () =>
      this.dialog(weapons ? "Your car and weapon" : "Your car", () => [
        ...(weapons ? [this.weaponSection(cars[index].id, () => {
          o.changeMe();
          showCar();
        }, "Weapon · every hit lasts 3 s here")] : []),
        this.carSection(cars, cars[index].id, all, (id) => pickCar(Math.max(0, cars.findIndex((c) => c.id === id))), "Car"),
      ]);
    s.querySelector<HTMLElement>(".gs-arrow.prev")!.addEventListener("click", () => {
      this.sound();
      step(-1);
    });
    s.querySelector<HTMLElement>(".gs-arrow.next")!.addEventListener("click", () => {
      this.sound();
      step(1);
    });
    showCar();
    o.preview(cars[index].id);
    // The car on the turntable is this room's pick, even if it wasn't in the list (an Own cars room and a car no longer owned).
    if (cars[index].id !== o.carId) o.changeCar(cars[index].id);
    let room = o.room;
    /** What the setup panel shows now (rebuilt only when that changes) */
    let shown = "";

    const renderSetup = () => {
      const host = room.hostId === o.you;
      const key = host ? "host" : JSON.stringify(room.setup);
      if (key === shown) return;
      shown = key;
      startBtn.style.display = host ? "" : "none";
      if (!host) {
        const st = room.setup;
        const t = st && getTrack(st.trackKey);
        setupEl.innerHTML = st && t
          ? `<img class="lobby-map" src="${mapPic(t.key)}" alt="" decoding="async"><p class="lobby-race"><b>${escapeHtml(t.name)}</b> · ${escapeHtml(t.layout)}<br>${st.laps} lap${st.laps > 1 ? "s" : ""} · ${escapeHtml(TIME_NAMES[st.timeOfDay])} · ${escapeHtml(WEATHER_NAMES[st.weather])}</p>`
          : `<p class="hint">The host is picking a race…</p>`;
        return;
      }
      const st: RaceSetup = room.setup ?? { trackKey: TRACKS[0].key, laps: 3, timeOfDay: "noon", weather: "clear" };
      setupEl.innerHTML = `<div class="settings-grid lobby-form">
          <div class="lobby-track"></div>
          <label>Laps<select data-k="laps">${[1, 2, 3, 4, 5, 6, 8, 10].map((n) => `<option value="${n}">${n}</option>`).join("")}</select></label>
          <label class="lobby-sky">Time of day<select data-k="tod">${(Object.keys(TIME_NAMES) as TimeOfDay[]).map((k) => `<option value="${k}">${TIME_NAMES[k]}</option>`).join("")}</select></label>
          <label class="lobby-sky">Weather<select data-k="weather"></select></label>
        </div>`;
      const sel = (k: string) => setupEl.querySelector<HTMLSelectElement>(`[data-k="${k}"]`)!;
      let trackKey = st.trackKey;
      const read = (): RaceSetup => ({ trackKey, laps: Number(sel("laps").value), timeOfDay: sel("tod").value as TimeOfDay, weather: sel("weather").value as Weather });
      /** Weathers the track has (snow only where it snows...) */
      const fillWeather = (want: Weather) => {
        const env = getTrack(trackKey).environment;
        const list = env.weathers;
        sel("weather").innerHTML = list.map((w) => `<option value="${w}">${escapeHtml(WEATHER_NAMES[w])}</option>`).join("");
        sel("weather").value = list.includes(want) ? want : "clear";
        // A map with its own light (the volcano): nothing to pick.
        setupEl.querySelectorAll<HTMLElement>(".lobby-sky").forEach((n) => (n.style.display = ownLight(env) ? "none" : ""));
      };
      const showTrack = () =>
        this.trackButton(setupEl.querySelector<HTMLElement>(".lobby-track")!, TRACKS, trackKey, (v) => {
          trackKey = v;
          showTrack();
          fillWeather(sel("weather").value as Weather);
          o.changeSetup(read());
        });
      showTrack();
      sel("laps").value = String(st.laps);
      sel("tod").value = st.timeOfDay;
      fillWeather(st.weather);
      setupEl.querySelectorAll("select").forEach((x) =>
        x.addEventListener("change", () => o.changeSetup(read())),
      );
      if (!room.setup) o.changeSetup(read());
    };

    const render = () => {
      s.querySelector(".room-code")!.textContent = room.code;
      s.querySelector(".room-name")!.textContent = room.name || "Room";
      s.querySelector(".lobby-players")!.innerHTML = room.players
        .map((p) => {
          // The host is marked ★ (see mark).
          const tags = p.id === o.you ? "you" : "";
          const paint = /^#[0-9a-f]{3,8}$/i.test(p.paint) ? p.paint : "#888";
          // Before the name: ★ the host (who starts), ✓ ready, … not yet.
          const mark = p.id === room.hostId ? `<span class="lobby-ready host" title="Host: starts the race">★</span>` : p.ready ? `<span class="lobby-ready on" title="Ready">✓</span>` : `<span class="lobby-ready" title="Not ready yet">…</span>`;
          return `<li${p.ready ? ` class="ready"` : ""}><span class="lobby-swatch" style="background:${paint}"></span>${mark}
            <span class="lobby-name">${escapeHtml(p.name)}${tags ? ` <small>(${tags})</small>` : ""}</span>
            <span class="lobby-car"><span class="lobby-car-name">${escapeHtml(netCarName(p))}</span>${p.build ? `<span title="Built in the Workshop"> 🔧</span>` : ""}${weapons ? weaponIcon(p.weapon, netCarId(p)) : ""}</span></li>`;
        })
        .join("");
      renderSetup();
      // Ready: guests press it; the host's Start waits for all of them.
      const host = room.hostId === o.you;
      const me = room.players.find((p) => p.id === o.you);
      const waiting = room.players.filter((p) => p.id !== room.hostId && !p.ready);
      readyBtn.style.display = host ? "none" : "";
      readyBtn.textContent = me?.ready ? "✓ Ready" : "Ready";
      readyBtn.classList.toggle("on", !!me?.ready);
      readyBtn.setAttribute("aria-pressed", String(!!me?.ready));
      startBtn.disabled = host && waiting.length > 0;
      waitEl.textContent = host
        ? waiting.length
          ? `Waiting for ${waiting.map((p) => p.name).join(", ")} to press Ready`
          : room.players.length > 1
            ? "Everyone is ready: start when you like"
            : ""
        : me?.ready
          ? "You are ready: waiting for the host to start…"
          : "Pick your car, then press Ready.";
      waitEl.classList.toggle("go", host ? waiting.length === 0 && room.players.length > 1 : !!me?.ready);
    };
    render();
    this.show(s);
    return {
      update: (r) => {
        room = r;
        render();
      },
      status: (text, error = false) => {
        statusEl.textContent = text;
        statusEl.classList.toggle("error", error);
      },
      isOpen: () => s.isConnected,
    };
  }

  // ------------------------------------------------------------------ Custom Race
  /** The special maps (Antarctica, Volcano, …): one card each. */
  showCustomMaps(open: (map: CustomMapDef) => void, onBack: () => void): void {
    const s = el("div", "screen setup custom-maps");
    s.innerHTML = `
      <div class="setup-head"><h2>Custom Race</h2><div class="custom-note">Special maps with their own rules. Pick one.</div></div>
      <div class="map-grid"></div>
      <div class="setup-foot"></div>`;
    const grid = s.querySelector(".map-grid") as HTMLElement;
    for (const m of CUSTOM_MAPS) {
      const list = TRACKS.filter((t) => t.environment.id === m.environment);
      const tracks = list.length;
      const b = el("button", `map-card ${m.theme}`);
      b.type = "button";
      b.innerHTML = `${list[0] ? `<img class="map-pic" src="${mapPic(list[0].key)}" alt="" loading="lazy" decoding="async">` : ""}<span class="map-icon">${m.icon}</span><span class="map-name">${escapeHtml(m.name)}</span>
        <span class="map-tag">${escapeHtml(m.tagline)}</span><span class="map-sub">${tracks} track${tracks === 1 ? "" : "s"}</span>`;
      b.addEventListener("click", () => open(m));
      grid.appendChild(b);
    }
    (s.querySelector(".setup-foot") as HTMLElement).append(button("Back", onBack, "btn ghost"));
    this.show(s);
  }

  // ------------------------------------------------------------------ Shared widgets
  private renderOpts<T extends string>(container: HTMLElement, items: { id: T; label: string; sub?: string; locked?: boolean }[], current: () => T, set: (v: T) => void, refresh: () => void): void {
    container.innerHTML = "";
    for (const it of items) {
      const b = el("button", "opt" + (it.id === current() ? " on" : "") + (it.locked ? " locked" : ""));
      b.type = "button";
      b.innerHTML = `<span>${it.locked ? "🔒 " : ""}${escapeHtml(it.label)}</span>${it.sub ? `<small>${escapeHtml(it.sub)}</small>` : ""}`;
      b.addEventListener("click", () => {
        if (it.locked) return;
        set(it.id);
        this.sound();
        refresh();
      });
      container.appendChild(b);
    }
  }

  /**
   * Weapon for races against opponents; the choice is saved with the settings.
   * Some cars have a weapon of their own, listed only with that car.
   */
  private weaponPicker(box: HTMLElement, carId: string, onChange?: () => void): void {
    const st = this.save.data.settings;
    const render = () => {
      const w = this.currentWeapon(carId);
      const key = keyLabel(st.keyBindings.weapon[0]);
      box.innerHTML = `<h3>Weapon</h3>`;
      const b = this.pickButton(`<span class="pick-icon">${w.icon}</span><span class="pick-text"><b>${escapeHtml(w.name)}</b></span>`, "weapon-btn", () =>
        this.dialog("Weapon", () => [this.weaponSection(carId, () => {
          onChange?.();
          render();
        })], { closeOnPick: true }),
      );
      box.append(b, el("div", "diff-desc weapon-desc", escapeHtml(`${w.description} Ready ${rechargeAfter(w.id) > WEAPON_RECHARGE ? `after ${WEAPON_RECHARGE} s, then every ${rechargeAfter(w.id)} s` : `every ${WEAPON_RECHARGE} s`}: press ${key} or tap ${w.icon}.`)));
    };
    render();
  }

  /** The weapon the car races with (the saved pick, or Fire when the car can't take it) */
  private currentWeapon(carId: string) {
    const list = weaponsFor(carId);
    return list.find((x) => x.id === weaponFor(this.save.data.settings.weapon, carId)) ?? list[0];
  }

  /** The weapons a car can take, for a dialog; picking one saves it. */
  private weaponSection(carId: string, changed: () => void, title?: string): ChoiceSection {
    const st = this.save.data.settings;
    return {
      title,
      className: "weapons",
      items: weaponsFor(carId).map((x) => ({ id: x.id, label: x.name, icon: x.icon, sub: x.car ? "This car only" : undefined, desc: x.description })),
      current: weaponFor(st.weapon, carId),
      pick: (v) => {
        st.weapon = v as WeaponId;
        this.save.save();
        changed();
      },
    };
  }

  /** The tracks to pick from, with their pictures */
  private trackSection(list: typeof TRACKS, current: string, pick: (key: string) => void): ChoiceSection {
    return { className: "maps", items: list.map((t) => ({ id: t.key, label: t.name, img: mapPic(t.key), sub: `${t.layout} · ${t.environment.name}` })), current, pick };
  }

  /** The chosen track as a button (its picture, name and layout) that opens the list of tracks */
  private trackButton(box: HTMLElement, list: typeof TRACKS, current: string, pick: (key: string) => void): void {
    const t = getTrack(current);
    box.innerHTML = "";
    box.appendChild(
      this.pickButton(`<img class="pick-img" src="${mapPic(t.key)}" alt="" decoding="async"><span class="pick-text"><b>${escapeHtml(t.name)}</b><small>${escapeHtml(`${t.layout} · ${t.environment.name}`)}</small></span>`, "track-btn", () =>
        this.dialog("Track", () => [this.trackSection(list, current, pick)], { closeOnPick: true }),
      ),
    );
  }

  /** Cars for a dialog: class, name, stars and PI (`full`: with every upgrade, as in an All cars room) */
  private carSection(cars: CarDef[], current: string, full: boolean, pick: (id: string) => void, title?: string): ChoiceSection {
    return {
      title,
      className: "cars",
      items: cars.map((car) => {
        const def = applyUpgrades(car, full ? FULL_UPGRADES : this.save.data.garage.upgrades[car.id]);
        return { id: car.id, label: car.name, badge: `<span class="cls cls-${car.carClass}">${car.carClass}</span>`, sub: `${starText(starRating(def))} · PI ${performanceIndex(def)}${this.save.owns(car.id) ? (car.custom ? " · 🔧" : "") : " · 🔓 open here"}` };
      }),
      current,
      pick,
    };
  }

  /** The chosen car as a button (class and name) */
  private carButton(box: HTMLElement, carId: string, open: () => void, extra = "", sub?: string): void {
    const car = getCar(carId);
    box.innerHTML = "";
    box.appendChild(this.pickButton(`<span class="cls cls-${car.carClass}">${car.carClass}</span><span class="pick-text"><b>${escapeHtml(car.name)}</b><small>${escapeHtml(sub ?? `Class ${car.carClass} · ${car.drive}`)}</small></span>${extra}`, "car-btn", open));
  }

  /** A button that shows the current choice and opens its dialog */
  private pickButton(html: string, className: string, open: () => void): HTMLButtonElement {
    const b = el("button", `pick-btn ${className}`);
    b.type = "button";
    b.innerHTML = `${html}<span class="pick-more" aria-hidden="true">▾</span>`;
    b.addEventListener("click", () => {
      this.sound();
      open();
    });
    return b;
  }

  /**
   * A dialog over the screen: sections of choices (rebuilt after each pick).
   * Closes on a pick when `closeOnPick`, else with Done; always with ✕,
   * Escape or a tap outside. Returns a function that closes it.
   */
  private dialog(title: string, sections: () => ChoiceSection[], o: { closeOnPick?: boolean; onClose?: () => void } = {}): () => void {
    const d = el("div", "choice-dialog");
    d.setAttribute("role", "dialog");
    d.setAttribute("aria-modal", "true");
    d.setAttribute("aria-label", title);
    const box = el("div", "choice-box panel");
    const head = el("div", "choice-head", `<h3>${escapeHtml(title)}</h3>`);
    const x = button("✕", () => close(), "choice-close");
    x.setAttribute("aria-label", "Close");
    head.appendChild(x);
    const body = el("div", "choice-body");
    box.append(head, body);
    if (!o.closeOnPick) {
      const foot = el("div", "choice-foot");
      foot.appendChild(button("Done", () => close(), "btn primary"));
      box.appendChild(foot);
    }
    d.appendChild(box);
    let open = true;
    const onKey = (e: KeyboardEvent) => {
      if (!d.isConnected) return window.removeEventListener("keydown", onKey, true);
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    const close = () => {
      if (!open) return;
      open = false;
      window.removeEventListener("keydown", onKey, true);
      d.remove();
      if (this.closeDialog === close) this.closeDialog = null;
      o.onClose?.();
    };
    const render = () => {
      const scroll = body.scrollTop;
      body.innerHTML = "";
      for (const sec of sections()) {
        if (sec.title) body.appendChild(el("h4", "choice-title", escapeHtml(sec.title)));
        const grid = el("div", `choice-grid ${sec.className ?? ""}`);
        for (const it of sec.items) {
          const on = it.id === sec.current;
          const b = el("button", "choice" + (on ? " on" : "") + (it.locked ? " locked" : ""));
          b.type = "button";
          b.dataset.id = it.id;
          b.setAttribute("aria-pressed", String(on));
          b.innerHTML = `${it.img ? `<img class="choice-img" src="${it.img}" alt="" loading="lazy" decoding="async">` : ""}
            <span class="choice-label">${it.icon ? `<span class="choice-icon">${it.icon}</span>` : ""}${it.badge ?? ""}<span>${it.locked ? "🔒 " : ""}${escapeHtml(it.label)}</span></span>
            ${it.sub ? `<small>${escapeHtml(it.sub)}</small>` : ""}${it.desc ? `<span class="choice-desc">${escapeHtml(it.desc)}</span>` : ""}`;
          b.addEventListener("click", () => {
            if (it.locked) return;
            this.sound();
            sec.pick(it.id);
            if (o.closeOnPick) close();
            else if (open) render();
          });
          grid.appendChild(b);
        }
        body.appendChild(grid);
      }
      body.scrollTop = scroll;
    };
    d.addEventListener("click", (e) => e.target === d && close());
    window.addEventListener("keydown", onKey, true);
    render();
    this.closeDialog?.();
    this.closeDialog = close;
    this.root.appendChild(d);
    const on = body.querySelector<HTMLElement>(".choice.on");
    on?.scrollIntoView({ block: "nearest" });
    on?.focus({ preventScroll: true });
    return close;
  }

  private stepper(container: HTMLElement, get: () => number, set: (v: number) => void, min: number, max: number, refresh: () => void): void {
    container.innerHTML = "";
    const minus = button("−", () => {
      set(Math.max(min, get() - 1));
      refresh();
    }, "step");
    const val = el("span", "step-val", String(get()));
    const plus = button("+", () => {
      set(Math.min(max, get() + 1));
      refresh();
    }, "step");
    container.append(minus, val, plus);
  }

  private upgraded(carId: string): CarDef {
    return applyUpgrades(getCar(carId), this.save.data.garage.upgrades[carId]);
  }

  // ------------------------------------------------------------------ Race setup
  showSetup(kind: SetupKind, initial: SetupChoice, onChange: (c: SetupChoice) => void, onStart: (c: SetupChoice) => void, onBack: () => void): void {
    const c: SetupChoice = { ...initial, mode: kind === "timetrial" ? "timetrial" : initial.mode === "timetrial" ? "race" : initial.mode };
    if (!this.save.owns(c.carId)) c.carId = this.save.data.garage.owned[0];
    // Only paints unlocked for the car (the Garage may have left a color being tried on).
    if (!isPaintUnlocked(getCar(c.carId), this.save.data.garage.colors[c.carId], c.paint)) c.paint = this.save.paintOf(c.carId);
    const quick = kind !== "timetrial";
    const map = getCustomMap(kind);
    const trackList = map ? TRACKS.filter((t) => t.environment.id === map.environment) : TRACKS;
    if (!trackList.some((t) => t.key === c.trackKey)) c.trackKey = trackList[0].key;
    const s = el("div", "screen setup" + (map ? ` ${map.theme}` : ""));
    s.innerHTML = `
      <div class="setup-head"><h2>${map ? `${map.icon} ${escapeHtml(map.name)}` : quick ? "Quick Race" : "Time Trial"}</h2>${map ? `<div class="map-note">${escapeHtml(map.note)}</div>` : ""}</div>
      <div class="setup-grid">
        <section class="panel">
          ${quick ? `<h3>Mode</h3><div class="opts mode"></div><div class="diff-desc mode-desc"></div>` : ""}
          <h3>Track</h3><div class="track-pick"></div>
          <div class="row-2 sky-row"><div><h3>Time of day</h3><div class="opts tod"></div></div><div><h3>Weather</h3><div class="opts weather"></div></div></div>
          ${quick ? `<h3>Difficulty</h3><div class="opts diff"></div><div class="diff-desc"></div>` : ""}
          <div class="row-2">
            <div class="laps-box"><h3>Laps</h3><div class="stepper laps"></div></div>
            ${quick ? `<div class="opp-box"><h3>Opponents</h3><div class="stepper opp"></div></div>` : ""}
          </div>
        </section>
        <section class="panel car-panel">
          <h3>Car</h3><div class="car-pick"></div>
          <div class="car-card"></div>
          <h3>Paint</h3><div class="swatches"></div><div class="hint paint-hint"></div>
          ${quick ? `<div class="weapon-box"></div>` : ""}
        </section>
      </div>
      <div class="setup-foot"></div>`;
    const q = (sel: string) => s.querySelector(sel) as HTMLElement;
    const refresh = () => {
      if (quick) {
        this.renderOpts(q(".mode"), (["race", "elimination", "drift"] as RaceMode[]).map((m) => ({ id: m, label: m === "race" ? "Race" : m === "elimination" ? "Elimination" : "Drift" })), () => c.mode, (v) => (c.mode = v), refresh);
        q(".mode-desc").textContent = c.mode === "race" ? EVENT_TYPE_HELP.race.replace(": 1st = 3 stars, 2nd = 2, 3rd = 1.", ".").replace("Finish on the podium", "Classic race against the field") : EVENT_TYPE_HELP[c.mode as "elimination" | "drift"];
      }
      this.trackButton(q(".track-pick"), trackList, c.trackKey, (v) => {
        c.trackKey = v;
        refresh();
      });
      this.renderOpts(q(".tod"), [{ id: "morning" as TimeOfDay, label: "Morning" }, { id: "noon" as TimeOfDay, label: "Noon" }, { id: "sunset" as TimeOfDay, label: "Sunset" }, { id: "night" as TimeOfDay, label: "Night" }], () => c.timeOfDay, (v) => (c.timeOfDay = v), refresh);
      const weathers = getTrack(c.trackKey).environment.weathers;
      if (!weathers.includes(c.weather)) c.weather = "clear";
      // A map with its own light (the volcano): nothing to pick.
      q(".sky-row").style.display = map?.fixedSky || ownLight(getTrack(c.trackKey).environment) ? "none" : "";
      this.renderOpts(q(".weather"), weathers.map((w) => ({ id: w, label: WEATHER_NAMES[w] })), () => c.weather, (v) => (c.weather = v), refresh);
      if (quick) {
        this.renderOpts(q(".diff"), DIFFICULTY_ORDER.map((d) => ({ id: d, label: DIFFICULTIES[d].name })), () => c.difficulty, (v) => (c.difficulty = v), refresh);
        (s.querySelectorAll(".diff-desc")[1] as HTMLElement).textContent = `${DIFFICULTIES[c.difficulty].description} Rewards ×${DIFFICULTIES[c.difficulty].rewardMultiplier}.`;
        const solo = c.mode === "drift";
        q(".opp-box").style.display = solo ? "none" : "";
        q(".laps-box").style.display = c.mode === "elimination" ? "none" : "";
        q(".weapon-box").style.display = solo ? "none" : "";
        if (!solo) this.weaponPicker(q(".weapon-box"), c.carId);
        if (!solo) this.stepper(q(".opp"), () => c.opponents, (v) => (c.opponents = v), c.mode === "elimination" ? 2 : 1, 7, refresh);
      }
      this.stepper(q(".laps"), () => c.laps, (v) => (c.laps = v), 1, 10, refresh);
      const cars = this.save.cars();
      this.carButton(q(".car-pick"), c.carId, () =>
        this.dialog("Car", () => [this.carSection(cars, c.carId, false, (v) => {
          c.carId = v;
          c.paint = this.save.paintOf(v);
          refresh();
        })], { closeOnPick: true }),
      );
      q(".car-card").innerHTML = carCard(this.upgraded(c.carId)) + `<div class="hint">More cars and upgrades in the Garage.</div>`;
      q(".paint-hint").textContent = isBuiltId(c.carId) ? "Change its colors in the Workshop." : "Unlock more colors in the Garage.";
      this.swatches(q(".swatches"), getCar(c.carId), () => c.paint, (color) => {
        c.paint = color;
        this.save.setPaint(c.carId, color);
        refresh();
      });
      onChange({ ...c });
    };
    q(".setup-foot").append(button("Back", onBack, "btn ghost"), button("Start", () => onStart({ ...c }), "btn primary big"));
    this.show(s);
    refresh();
  }

  /** Race setup: only the paints unlocked for the car (more are bought in the Garage). */
  private swatches(container: HTMLElement, car: CarDef, current: () => string, set: (c: string) => void): void {
    container.innerHTML = "";
    const unlocked = this.save.data.garage.colors[car.id];
    for (const paint of paintsFor(car).filter((p) => isPaintUnlocked(car, unlocked, p.hex))) {
      const b = el("button", "swatch" + (paint.tier === "custom" ? " custom" : "") + (paint.hex === current() ? " on" : ""));
      b.type = "button";
      b.style.setProperty("--paint", paint.hex);
      b.title = paint.name;
      b.setAttribute("aria-label", `Paint ${paint.name}`);
      b.addEventListener("click", () => {
        this.sound();
        set(paint.hex);
      });
      container.appendChild(b);
    }
  }

  // ------------------------------------------------------------------ Garage
  /**
   * Garage: a slide show of every car on the turntable (the 3D car turns
   * behind this screen). Locked cars are a black shape without any details.
   * Details, Upgrades, Paint, Glass and Underglow open a side drawer so the
   * car stays in view. Its other half, the Workshop, shows the cars the
   * player built in the same way, with a last slide to build a new one.
   */
  showGarage(initialCarId: string, o: GarageActions): void {
    const g = this.save.data.garage;
    let workshop = o.workshop;
    const list = (): CarDef[] => (workshop ? [...this.save.builtCars(), assembleCar(newBuild("Build your own car"), NEW_CAR)] : CARS_BY_LEVEL());
    let cars = list();
    let index = Math.max(0, cars.findIndex((c) => c.id === initialCarId));
    let drawer: "details" | "upgrades" | "paint" | "glass" | "rim" | "glow" | null = null;
    /** Paint, window tint and underglow tried on before they are bought (null: none) */
    let tryPaint: string | null = null;
    let tryGlass: string | null = null;
    let tryGlow: string | null = null;
    let tryRim: string | null = null;
    const trying = () => tryPaint !== null || tryGlass !== null || tryGlow !== null || tryRim !== null;
    const stopTrying = () => (tryPaint = tryGlass = tryGlow = tryRim = null);
    const s = el("div", "screen garage-show");
    s.innerHTML = `
      <div class="gs-head"><div class="gs-back"></div><div class="gs-halls" role="tablist"></div><div class="credits"></div></div>
      <div class="gs-stage"></div>
      <div class="gs-info">
        <div class="gs-title"></div>
        <div class="gs-actions"></div>
      </div>
      <div class="gs-dots"></div>
      <aside class="gs-drawer" aria-live="polite"></aside>`;
    const q = (sel: string) => s.querySelector(sel) as HTMLElement;
    const locked = (car: CarDef) => !g.owned.includes(car.id) && this.save.data.profile.level < car.unlockLevel;
    /** Shown as a black silhouette with no details: locked, or a secret car not bought yet */
    const hidden = (car: CarDef) => locked(car) || (!!car.secret && !g.owned.includes(car.id));
    const savedPaint = (car: CarDef) => this.save.paintOf(car.id);
    const canOpen = (kind: NonNullable<typeof drawer>, car: CarDef) =>
      workshop ? car.id !== NEW_CAR && (kind === "details" || kind === "upgrades") : kind === "details" ? !hidden(car) : g.owned.includes(car.id);
    const show3d = () => {
      const car = cars[index];
      if (car.id === NEW_CAR) return o.previewBuild(car, newBuild().look);
      o.preview(car.id, { paint: tryPaint ?? savedPaint(car), glass: tryGlass ?? undefined, glow: tryGlow ?? undefined, rim: tryRim ?? undefined }, hidden(car));
    };
    const go = (step: number) => {
      index = (index + step + cars.length) % cars.length;
      stopTrying();
      if (drawer && !canOpen(drawer, cars[index])) drawer = null;
      show3d();
      refresh();
    };
    const open = (kind: typeof drawer) => {
      drawer = drawer === kind ? null : kind;
      if (trying()) {
        stopTrying();
        show3d();
      }
      refresh();
    };
    const back = () => {
      this.save.save();
      o.back();
    };
    const enter = (hall: boolean) => {
      if (workshop === hall) return;
      workshop = hall;
      drawer = null;
      stopTrying();
      cars = list();
      index = Math.max(0, cars.findIndex((c) => c.id === g.selected));
      show3d();
      refresh();
    };

    const refresh = () => {
      const p = this.save.data.profile;
      const car = cars[index];
      const def = this.upgraded(car.id);
      const owned = g.owned.includes(car.id);
      const isLocked = locked(car);
      const isHidden = hidden(car);
      q(".credits").textContent = `${p.credits.toLocaleString()} ¢ · Level ${p.level}`;
      halls.forEach((b, i) => b.setAttribute("aria-selected", String(workshop === (i === 1))));
      s.classList.toggle("one-car", cars.length < 2);

      // Name, class, star rating, state
      const state = owned
        ? `<span class="gs-state ok">${g.selected === car.id ? "✓ Your car" : "Owned"}${car.unlockLevel > 1 ? ` · Level ${car.unlockLevel}` : ""}</span>`
        : isLocked ? `<span class="gs-state">🔒 ${car.buyOnly ? `Reach level ${car.unlockLevel} to unlock it` : `Yours free at level ${car.unlockLevel}`}</span>` : `<span class="gs-state price">${car.price.toLocaleString()} ¢</span>`;
      q(".gs-title").innerHTML = isHidden
        ? `<div class="gs-name"><span class="cls locked-cls">?</span>${car.secret ? "Secret car" : "Locked car"}</div>${car.secret && !isLocked ? `<div class="gs-tag">Buy it to see what it is.</div>` : ""}${state}`
        : `<div class="gs-name"><span class="cls cls-${car.carClass}">${car.carClass}</span>${escapeHtml(car.name)}</div>
           <div class="gs-rating">${rating(starRating(def))}<span class="pi">PI ${performanceIndex(def)}</span></div>
           <div class="gs-tag">${escapeHtml(car.tagline)}</div>${state}`;

      // Buttons: Details · Upgrades · Paint · buy / select
      const actions = q(".gs-actions");
      if (workshop) this.workshopCar(q(".gs-title"), car, def);
      actions.innerHTML = "";
      const tab = (kind: NonNullable<typeof drawer>, label: string) => {
        const b = button(label, () => open(kind), "btn gs-tab" + (drawer === kind ? " on" : ""));
        b.disabled = !canOpen(kind, car);
        if (b.disabled) b.title = isHidden ? "Locked car" : "Buy the car first";
        return b;
      };
      const select = () => {
        g.selected = car.id;
        this.save.save();
        refresh();
      };
      if (car.id === NEW_CAR) {
        const b = button("🔧 Start building", () => o.build(null), "btn primary");
        b.disabled = cars.length > MAX_BUILDS;
        if (b.disabled) b.title = "The Workshop is full: scrap a car first.";
        actions.appendChild(b);
      } else if (workshop) {
        const busy = this.save.isBusy(car.id);
        const edit = button("🔧 Edit", () => o.build(car.id), "btn");
        const scrap = button("Scrap", () => {
          if (!confirm(`Take ${car.name} apart? Its upgrades are lost, its parts stay yours.`) || !this.save.scrapBuild(car.id)) return;
          cars = list();
          index = Math.min(index, cars.length - 1);
          drawer = null;
          show3d();
          refresh();
        }, "btn danger");
        const copy = button("Copy", () => o.build(car.id, true), "btn");
        edit.disabled = scrap.disabled = busy;
        if (busy) edit.title = scrap.title = "It is racing in a championship: finish or retire first.";
        copy.disabled = cars.length > MAX_BUILDS;
        actions.append(edit, tab("details", "Details"), tab("upgrades", "Upgrades"), copy, scrap);
        if (g.selected !== car.id && this.save.owns(car.id)) actions.appendChild(button("Select", select, "btn primary"));
      } else actions.append(tab("details", "Details"), tab("upgrades", "Upgrades"), tab("paint", "Paint"), tab("glass", "Glass"), tab("rim", "Rims"), tab("glow", "Underglow"));
      if (workshop) {
        // No buying here: the parts are bought in the builder.
      } else if (!owned) {
        const affordable = p.credits >= car.price;
        const b = button(isLocked ? `🔒 Level ${car.unlockLevel}` : `Buy · ${car.price.toLocaleString()} ¢`, () => {
          if (isLocked || !this.save.spend(car.price)) return;
          g.owned.push(car.id);
          g.selected = car.id;
          this.save.save();
          show3d();
          refresh();
        }, "btn primary");
        b.disabled = isLocked || !affordable;
        if (!isLocked && !affordable) b.title = `You need ${(car.price - p.credits).toLocaleString()} ¢ more.`;
        actions.appendChild(b);
      } else if (g.selected !== car.id) {
        actions.appendChild(button("Select", select, "btn primary"));
      }

      // One dot per car
      const dots = q(".gs-dots");
      dots.innerHTML = "";
      cars.forEach((c, i) => {
        const d = el("button", "gs-dot" + (i === index ? " on" : "") + (this.save.owns(c.id) ? " owned" : hidden(c) ? " locked" : ""));
        d.type = "button";
        d.setAttribute("aria-label", hidden(c) ? (c.secret ? "Secret car" : "Locked car") : c.name);
        d.addEventListener("click", () => go(i - index));
        dots.appendChild(d);
      });

      // Drawer
      const box = q(".gs-drawer");
      box.classList.toggle("open", drawer !== null);
      s.classList.toggle("drawer-open", drawer !== null);
      box.innerHTML = "";
      if (!drawer) return;
      const titles = { details: "Specifications", upgrades: "Upgrades", paint: "Paint", glass: "Window tint", rim: "Rims", glow: "Underglow" };
      const head = el("div", "gs-drawer-head", `<h3>${titles[drawer]}</h3>`);
      head.appendChild(button("✕", () => open(null), "btn ghost small gs-close"));
      const body = el("div", "gs-drawer-body");
      box.append(head, body);
      if (drawer === "details") body.innerHTML = specSheet(car, def, !!Object.values(g.upgrades[car.id] ?? {}).some((v) => v));
      else if (drawer === "upgrades") this.upgradeRows(body, car, refresh);
      else if (drawer === "glass")
        this.glassPicker(body, car, () => tryGlass, (id) => {
          tryGlass = id;
          show3d();
          refresh();
        });
      else if (drawer === "rim")
        this.rimPicker(body, car, () => tryRim, (id) => {
          tryRim = id;
          show3d();
          refresh();
        });
      else if (drawer === "glow")
        this.glowPicker(body, car, () => tryGlow, (id) => {
          tryGlow = id;
          show3d();
          refresh();
        });
      else this.paintPicker(body, car, () => tryPaint, (hex) => {
        tryPaint = hex;
        show3d();
        refresh();
      });
    };

    // Swipe the car (or use the arrow keys) to change slides.
    const stage = q(".gs-stage");
    let downX: number | null = null;
    stage.addEventListener("pointerdown", (e) => (downX = stageX(e)));
    stage.addEventListener("pointerup", (e) => {
      const x = stageX(e);
      if (downX !== null && Math.abs(x - downX) > 50) go(x < downX ? 1 : -1);
      downX = null;
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "Escape") drawer ? open(null) : back();
      else return;
      e.preventDefault();
    };

    const halls = [button("Garage", () => enter(false), "gs-hall"), button("Workshop", () => enter(true), "gs-hall")];
    halls.forEach((b) => b.setAttribute("role", "tab"));

    this.show(s);
    // Buttons are made after show(): one click sound for all of them.
    s.addEventListener("click", (e) => (e.target as Element).closest("button:not(:disabled)") && this.sound());
    q(".gs-halls").append(...halls);
    q(".gs-back").appendChild(button("‹ Back", back, "btn ghost"));
    stage.append(button("‹", () => go(-1), "gs-arrow prev"), button("›", () => go(1), "gs-arrow next"));
    window.addEventListener("keydown", onKey);
    this.onHide = () => window.removeEventListener("keydown", onKey);
    show3d();
    refresh();
  }

  /** Name, class, stars and state of a car of the Workshop */
  private workshopCar(box: HTMLElement, car: CarDef, upgraded: CarDef): void {
    if (car.id === NEW_CAR) {
      box.innerHTML = `<div class="gs-name">${escapeHtml(car.name)}</div>
        <div class="gs-tag">Pick the body, engine, wheels, lights and everything else. What you build is how it drives: power, weight and balance come from the parts.</div>`;
      return;
    }
    const missing = this.save.missing(this.save.data.garage.builds[car.id]).length;
    const state = this.save.isBusy(car.id)
      ? `<span class="gs-state price">In a championship</span>`
      : missing
        ? `<span class="gs-state price">🔧 Not finished: ${missing} part${missing > 1 ? "s" : ""} missing</span>`
        : `<span class="gs-state ok">${this.save.data.garage.selected === car.id ? "✓ Your car" : "Ready to race"}</span>`;
    box.innerHTML = `<div class="gs-name"><span class="cls cls-${car.carClass}">${car.carClass}</span>${escapeHtml(car.name)}</div>
      <div class="gs-rating">${rating(starRating(upgraded))}<span class="pi">PI ${performanceIndex(upgraded)}</span></div>
      <div class="gs-tag">${escapeHtml(car.tagline)}</div>${state}`;
  }

  /** The Workshop's builder: see Builder.ts. */
  showBuilder(o: Omit<BuilderOptions, "save">): void {
    const { node, start, stop } = builderScreen({ ...o, save: this.save });
    this.show(node);
    // Its buttons are made as it goes: one click sound for all of them.
    node.addEventListener("click", (e) => (e.target as Element).closest("button:not(:disabled)") && this.sound());
    this.onHide = stop;
    start();
  }

  private upgradeRows(box: HTMLElement, car: CarDef, refresh: () => void): void {
    const p = this.save.data.profile;
    const levels = (this.save.data.garage.upgrades[car.id] ??= {});
    for (const u of UPGRADES) {
      const lv = levels[u.id] ?? 0;
      const row = el("div", "upgrade-row");
      const cost = lv < MAX_UPGRADE_LEVEL ? upgradeCost(car, u.id, lv + 1) : 0;
      row.innerHTML = `<div class="up-name"><b>${u.name}</b><small>${escapeHtml(u.effect)}</small></div>
        <div class="pips">${Array.from({ length: MAX_UPGRADE_LEVEL }, (_, i) => `<span class="${i < lv ? "on" : ""}"></span>`).join("")}</div>`;
      const b = button(lv >= MAX_UPGRADE_LEVEL ? "MAX" : `${cost.toLocaleString()} ¢`, () => {
        if (lv >= MAX_UPGRADE_LEVEL || !this.save.spend(cost)) return;
        levels[u.id] = lv + 1;
        this.save.save();
        refresh();
      }, "btn small");
      b.disabled = lv >= MAX_UPGRADE_LEVEL || p.credits < cost;
      b.title = u.description;
      row.appendChild(b);
      box.appendChild(row);
    }
    box.appendChild(el("p", "hint", "Upgrades raise the performance index and the star rating."));
  }

  /**
   * Paint drawer: the factory color is free, the others are unlocked per car.
   * A locked color can be tried on first; `tryOn(null)` puts the saved paint back.
   */
  private paintPicker(box: HTMLElement, car: CarDef, trying: () => string | null, tryOn: (hex: string | null) => void): void {
    const g = this.save.data.garage;
    const credits = this.save.data.profile.credits;
    const current = trying() ?? g.paint[car.id] ?? car.colors.paint;
    const all = paintsFor(car);
    for (const tier of ["basic", "custom"] as PaintTier[]) {
      const list = all.filter((p) => p.tier === tier);
      box.appendChild(el("h4", "", `${tier === "basic" ? "Basic colors" : "Custom colors"} <small>${PAINT_PRICES[tier].toLocaleString()} ¢ each</small>`));
      const row = el("div", "swatches");
      for (const paint of list) {
        const open = isPaintUnlocked(car, g.colors[car.id], paint.hex);
        const b = el("button", "swatch" + (tier === "custom" ? " custom" : "") + (open ? "" : " locked") + (paint.hex === current ? " on" : ""));
        b.type = "button";
        b.style.setProperty("--paint", paint.hex);
        b.title = open ? paint.name : `${paint.name} · ${PAINT_PRICES[paint.tier].toLocaleString()} ¢`;
        b.setAttribute("aria-label", b.title);
        b.addEventListener("click", () => {
          if (!open) return tryOn(paint.hex);
          g.paint[car.id] = paint.hex;
          this.save.save();
          tryOn(null);
        });
        row.appendChild(b);
      }
      box.appendChild(row);
    }
    const bar = el("div", "paint-bar");
    const t = trying();
    if (t) {
      const paint = findPaint(t);
      const price = paintPrice(t);
      bar.innerHTML = `<div><b>${escapeHtml(paint?.name ?? t)}</b><small>Trying it on: not yours yet</small></div>`;
      const buy = button(`Unlock · ${price.toLocaleString()} ¢`, () => {
        if (this.save.unlockPaint(car.id, t)) tryOn(null);
      }, "btn primary small");
      buy.disabled = credits < price;
      if (buy.disabled) buy.title = `You need ${(price - credits).toLocaleString()} ¢ more.`;
      bar.append(buy, button("Cancel", () => tryOn(null), "btn ghost small"));
    } else {
      const paint = findPaint(current);
      bar.innerHTML = `<div><b>${escapeHtml(current === car.colors.paint ? `${paint?.name ?? "Factory"} (factory)` : paint?.name ?? current)}</b><small>On the car now. 🔒 colors can be tried on before you buy.</small></div>`;
    }
    box.appendChild(bar);
  }

  /**
   * Bottom bar of a shop drawer: what is being tried on with Unlock/Cancel,
   * or what is on the car now.
   */
  private shopBar(box: HTMLElement, tryingName: string | null, price: number, buy: () => boolean, cancel: () => void, currentName: string, hint: string): void {
    const credits = this.save.data.profile.credits;
    const bar = el("div", "paint-bar");
    if (tryingName !== null) {
      bar.innerHTML = `<div><b>${escapeHtml(tryingName)}</b><small>Trying it on: not yours yet</small></div>`;
      const b = button(`Unlock · ${price.toLocaleString()} ¢`, () => {
        if (buy()) cancel();
      }, "btn primary small");
      b.disabled = credits < price;
      if (b.disabled) b.title = `You need ${(price - credits).toLocaleString()} ¢ more.`;
      bar.append(b, button("Cancel", cancel, "btn ghost small"));
    } else bar.innerHTML = `<div><b>${escapeHtml(currentName)}</b><small>${escapeHtml(hint)}</small></div>`;
    box.appendChild(bar);
  }

  /**
   * A drawer of per-car items with one on the car (window tints, rims): the
   * factory one is free, the others are unlocked per car and can be tried on first.
   */
  private itemPicker<T extends { id: string; name: string }>(
    box: HTMLElement,
    o: {
      title: string;
      price: number;
      items: T[];
      swatch: (item: T) => string;
      cls: string;
      factory: string;
      isOpen: (id: string) => boolean;
      current: string;
      trying: string | null;
      tryOn: (id: string | null) => void;
      /** Buys (when locked) and puts it on */
      choose: (id: string) => boolean;
      hint: string;
    },
  ): void {
    box.appendChild(el("h4", "", `${o.title} <small>${o.price.toLocaleString()} ¢ each</small>`));
    const row = el("div", "swatches");
    for (const item of o.items) {
      const open = o.isOpen(item.id);
      const b = el("button", `swatch ${o.cls}` + (open ? "" : " locked") + (item.id === o.current ? " on" : ""));
      b.type = "button";
      b.style.setProperty("--paint", o.swatch(item));
      b.title = open ? item.name : `${item.name} · ${o.price.toLocaleString()} ¢`;
      b.setAttribute("aria-label", b.title);
      b.addEventListener("click", () => {
        if (!open) return o.tryOn(item.id);
        o.choose(item.id);
        o.tryOn(null);
      });
      row.appendChild(b);
    }
    box.appendChild(row);
    const name = (id: string) => o.items.find((i) => i.id === id)?.name ?? id;
    const t = o.trying;
    this.shopBar(box, t ? name(t) : null, o.price, () => !!t && o.choose(t), () => o.tryOn(null), `${name(o.current)}${o.current === o.factory ? " (factory)" : ""}`, o.hint);
  }

  private glassPicker(box: HTMLElement, car: CarDef, trying: () => string | null, tryOn: (id: string | null) => void): void {
    const g = this.save.data.garage;
    this.itemPicker(box, {
      title: "Window tints",
      price: GLASS_PRICE,
      items: glassesFor(car),
      swatch: glassSwatch,
      cls: "glass",
      factory: factoryGlass(car),
      isOpen: (id) => isGlassUnlocked(car, g.tints[car.id], id),
      current: trying() ?? this.save.glassOf(car.id),
      trying: trying(),
      tryOn,
      choose: (id) => this.save.unlockGlass(car.id, id),
      hint: "On the car now. 🔒 tints can be tried on before you buy.",
    });
  }

  private rimPicker(box: HTMLElement, car: CarDef, trying: () => string | null, tryOn: (id: string | null) => void): void {
    const g = this.save.data.garage;
    this.itemPicker(box, {
      title: "Rim colors",
      price: RIM_PRICE,
      items: rimsFor(car),
      swatch: rimSwatch,
      cls: "rim",
      factory: FACTORY_RIM,
      isOpen: (id) => isRimUnlocked(g.wheels[car.id], id),
      current: trying() ?? this.save.rimOf(car.id),
      trying: trying(),
      tryOn,
      choose: (id) => this.save.unlockRim(car.id, id),
      hint: "On the car now. 🔒 rims can be tried on before you buy.",
    });
  }

  /** Underglow drawer: neon colours and animated ones, bought per car; one is on (or none). */
  private glowPicker(box: HTMLElement, car: CarDef, trying: () => string | null, tryOn: (id: string | null) => void): void {
    const g = this.save.data.garage;
    const saved = this.save.glowOf(car.id);
    const current = trying() ?? saved;
    const off = el("button", "swatch glow-off" + (current === null ? " on" : ""));
    off.type = "button";
    off.title = "Off";
    off.setAttribute("aria-label", "Underglow off");
    off.addEventListener("click", () => {
      this.save.setGlow(car.id, null);
      tryOn(null);
    });
    for (const tier of ["neon", "animated"] as GlowTier[]) {
      box.appendChild(el("h4", "", `${tier === "neon" ? "Neon colors" : "Animated"} <small>${GLOW_PRICES[tier].toLocaleString()} ¢ each</small>`));
      const row = el("div", "swatches");
      if (tier === "neon") row.appendChild(off);
      for (const glow of GLOWS.filter((x) => x.tier === tier)) {
        const open = isGlowUnlocked(g.glows[car.id], glow.id);
        const b = el("button", "swatch glow" + (tier === "animated" ? " animated" : "") + (open ? "" : " locked") + (glow.id === current ? " on" : ""));
        b.type = "button";
        b.style.setProperty("--paint", glowSwatch(glow));
        b.style.setProperty("--glow", glow.colors[0]);
        b.title = open ? glow.name : `${glow.name} · ${GLOW_PRICES[glow.tier].toLocaleString()} ¢`;
        b.setAttribute("aria-label", b.title);
        b.addEventListener("click", () => {
          if (!open) return tryOn(glow.id);
          this.save.setGlow(car.id, glow.id);
          tryOn(null);
        });
        row.appendChild(b);
      }
      box.appendChild(row);
    }
    const t = trying();
    this.shopBar(box, t ? findGlow(t)?.name ?? t : null, t ? glowPrice(t) : 0, () => !!t && this.save.unlockGlow(car.id, t), () => tryOn(null),
      saved ? findGlow(saved)?.name ?? saved : "Off", "Neon under the car: brightest at night. 🔒 ones can be tried on first.");
  }

  /** List of owned cars allowed in an event (class ≤ maxClass). */
  private carPicker(container: HTMLElement, maxClass: CarClass, current: () => string, set: (id: string) => void): boolean {
    const eligible = this.save.cars().filter((c) => classIndex(c.carClass) <= classIndex(maxClass));
    container.innerHTML = "";
    if (!eligible.length) {
      container.innerHTML = `<p class="hint">You own no car of class ${maxClass} or below. Visit the Garage.</p>`;
      return false;
    }
    if (!eligible.some((c) => c.id === current())) set(eligible[eligible.length - 1].id);
    const refresh = () => this.carPicker(container, maxClass, current, set);
    this.renderOpts(container, eligible.map((c) => ({ id: c.id, label: c.name, sub: `Class ${c.carClass} · PI ${performanceIndex(this.upgraded(c.id))}` })), current, set, refresh);
    return true;
  }

  // ------------------------------------------------------------------ Career
  showCareer(open: (e: CareerEvent) => void, onBack: () => void): void {
    const total = this.save.totalStars;
    const results = this.save.data.progress.career;
    const s = el("div", "screen setup career");
    s.innerHTML = `<div class="setup-head"><h2>Career</h2><div class="credits">${total} / ${CAREER.reduce((a, t) => a + t.events.length * 3, 0)} ★</div></div><div class="tiers"></div><div class="setup-foot"></div>`;
    const tiers = s.querySelector(".tiers") as HTMLElement;
    for (const tier of CAREER) {
      const locked = total < tier.starsToUnlock;
      const box = el("section", "panel tier" + (locked ? " locked" : ""));
      const got = tier.events.reduce((a, e) => a + (results[e.id]?.stars ?? 0), 0);
      box.innerHTML = `<div class="tier-head"><h3>${tier.tier}. ${escapeHtml(tier.name)}</h3><small>${escapeHtml(tier.subtitle)}</small>
        <span class="tier-stars">${locked ? `🔒 ${tier.starsToUnlock} ★ needed` : `${got}/${tier.events.length * 3} ★`}</span></div><div class="events"></div>`;
      const evs = box.querySelector(".events") as HTMLElement;
      for (const e of tier.events) {
        const r = results[e.id];
        const b = el("button", "event-card" + (r?.stars === 3 ? " done" : ""));
        b.type = "button";
        b.disabled = locked;
        const t = getTrack(e.trackKey);
        b.innerHTML = `<span class="ev-type">${EVENT_TYPE_NAMES[e.type]}</span><b>${escapeHtml(e.name)}</b>
          <small>${escapeHtml(t.name)} ${t.layout === "Reverse" ? "(rev)" : ""} · ${WEATHER_NAMES[e.weather]}</small>${stars(r?.stars ?? 0)}`;
        b.addEventListener("click", () => open(e));
        evs.appendChild(b);
      }
      tiers.appendChild(box);
    }
    s.querySelector(".setup-foot")!.append(button("Back", onBack, "btn"));
    this.show(s);
  }

  showEventBriefing(e: CareerEvent, initialCar: string, preview: (carId: string) => void, start: (carId: string) => void, onBack: () => void): void {
    let carId = initialCar;
    const t = getTrack(e.trackKey);
    const r = this.save.data.progress.career[e.id];
    const s = el("div", "screen setup briefing");
    const detail =
      e.type === "drift"
        ? `Targets: ★ ${e.driftTargets![0].toLocaleString()} · ★★ ${e.driftTargets![1].toLocaleString()} · ★★★ ${e.driftTargets![2].toLocaleString()} points`
        : e.type === "timeattack"
          ? "Target lap times depend on your car: they are shown on the HUD."
          : `${e.opponents} opponent${e.opponents > 1 ? "s" : ""} in class ${e.maxClass} · ${DIFFICULTIES[e.difficulty].name}`;
    s.innerHTML = `
      <div class="setup-head"><h2>${escapeHtml(e.name)}</h2><div class="credits">${stars(r?.stars ?? 0)}</div></div>
      <div class="setup-grid">
        <section class="panel">
          <h3>${EVENT_TYPE_NAMES[e.type]}</h3>
          <p>${escapeHtml(EVENT_TYPE_HELP[e.type])}</p>
          <p><b>${escapeHtml(t.name)}</b> · ${escapeHtml(t.layout)} · ${escapeHtml(t.environment.name)}<br>
          ${e.type === "elimination" ? "Until one remains" : `${e.laps} lap${e.laps > 1 ? "s" : ""}`} · ${WEATHER_NAMES[e.weather]} · ${e.timeOfDay}</p>
          <p class="hint">${escapeHtml(detail)}</p>
          <p>Reward: up to <b>${e.reward.toLocaleString()} ¢</b>${r ? ` · Best: ${e.type === "timeattack" ? formatTime(r.best) : e.type === "drift" ? r.best.toLocaleString() : ordinal(r.best)}` : ""}</p>
          ${e.type === "race" || e.type === "elimination" || e.type === "duel" ? `<div class="weapon-box"></div>` : ""}
        </section>
        <section class="panel car-panel"><h3>Your car (class ${e.maxClass} or below)</h3><div class="opts cars"></div><div class="car-card"></div></section>
      </div>
      <div class="setup-foot"></div>`;
    const q = (sel: string) => s.querySelector(sel) as HTMLElement;
    const startBtn = button("Start", () => start(carId), "btn primary big");
    const refresh = () => {
      const ok = this.carPicker(q(".cars"), e.maxClass, () => carId, (id) => {
        carId = id;
        preview(id);
        refresh();
      });
      startBtn.disabled = !ok;
      q(".car-card").innerHTML = ok ? carCard(this.upgraded(carId)) : "";
      const weaponBox = s.querySelector(".weapon-box") as HTMLElement | null;
      if (weaponBox) this.weaponPicker(weaponBox, carId);
    };
    q(".setup-foot").append(button("Back", onBack, "btn ghost"), startBtn);
    this.show(s);
    refresh();
    preview(carId);
  }

  // ------------------------------------------------------------------ Championships
  showChampionships(actions: { enter: (def: ChampionshipDef, carId: string) => void; resume: () => void; retire: () => void; preview: (carId: string) => void; back: () => void }, initialCar: string): void {
    const pr = this.save.data.progress;
    const level = this.save.data.profile.level;
    let carId = initialCar;
    const s = el("div", "screen setup champs");
    s.innerHTML = `<div class="setup-head"><h2>Championships</h2></div><div class="champ-list"></div><div class="setup-foot"></div>`;
    const list = s.querySelector(".champ-list") as HTMLElement;
    const current = pr.championship;
    const weaponBox = el("section", "panel champ weapon-box");
    this.weaponPicker(weaponBox, current?.carId ?? carId);
    list.appendChild(weaponBox);
    if (current) {
      const def = CHAMPIONSHIPS.find((c) => c.id === current.id)!;
      const box = el("section", "panel champ active");
      box.innerHTML = `<h3>In progress</h3><b>${escapeHtml(def.name)}</b> · Round ${current.round + 1} of ${def.rounds.length} · ${escapeHtml(getCar(current.carId).name)}${standingsTable(current, 5, this.playerName)}`;
      const row = el("div", "menu-row");
      row.append(button(`Continue: round ${current.round + 1}`, actions.resume, "btn primary"), button("Retire", () => {
        if (confirm("Retire from this championship? Points so far are lost.")) actions.retire();
      }, "btn small danger"));
      box.appendChild(row);
      list.appendChild(box);
    }
    for (const def of CHAMPIONSHIPS) {
      const locked = level < def.unlockLevel;
      const won = pr.championshipsWon.includes(def.id);
      const box = el("section", "panel champ" + (locked ? " locked" : ""));
      box.innerHTML = `<div class="tier-head"><h3>${escapeHtml(def.name)}</h3><small>Class ${def.maxClass} · ${DIFFICULTIES[def.difficulty].name} · ${def.rounds.length} rounds</small>
        <span class="tier-stars">${locked ? `🔒 Level ${def.unlockLevel}` : won ? "🏆 Won" : ""}</span></div>
        <p>${escapeHtml(def.description)}</p>
        <p class="hint">${def.rounds.map((r) => `${getTrack(r.trackKey).name}${r.trackKey.endsWith("_rev") ? " (rev)" : ""}`).join(" → ")}</p>
        <p>Prizes: ${def.prizes.map((p) => `${p.toLocaleString()} ¢`).join(" / ")}</p>`;
      if (!locked && !current) {
        const picker = el("div", "opts cars");
        box.appendChild(picker);
        const enter = button("Enter", () => actions.enter(def, carId), "btn primary");
        const refresh = () => {
          enter.disabled = !this.carPicker(picker, def.maxClass, () => carId, (id) => {
            carId = id;
            actions.preview(id);
            this.showChampionships(actions, carId);
          });
        };
        refresh();
        box.appendChild(enter);
      }
      list.appendChild(box);
    }
    s.querySelector(".setup-foot")!.append(button("Back", actions.back, "btn"));
    this.show(s);
  }

  showStandings(def: ChampionshipDef, state: ChampionshipState, finished: boolean, actions: { next: () => void; menu: () => void }): void {
    const s = el("div", "screen overlay results");
    const table = standingsTable(state, 8, this.playerName);
    const order = Object.entries(state.points).sort((a, b) => b[1] - a[1]);
    const place = order.findIndex(([n]) => n === "You") + 1;
    s.innerHTML = `<h2 class="${finished && place === 1 ? "gold" : ""}">${escapeHtml(def.name)}</h2>
      <div>${finished ? (place === 1 ? "🏆 Champion of the empire!" : `Final position: ${ordinal(place)}`) : `After round ${state.round} of ${def.rounds.length} · you are ${ordinal(place)}`}</div>
      ${table}<div class="menu-row"></div>`;
    s.querySelector(".menu-row")!.append(
      ...(finished ? [button("Menu", actions.menu, "btn primary")] : [button(`Round ${state.round + 1}: ${getTrack(def.rounds[state.round].trackKey).name}`, actions.next, "btn primary"), button("Menu", actions.menu, "btn")]),
    );
    this.show(s);
  }

  // ------------------------------------------------------------------ Pause
  /** Without `restart` (online races) there is no Restart button. */
  showPause(actions: { resume: () => void; restart?: () => void; settings: () => void; quit: () => void }): void {
    const s = el("div", "screen overlay pause");
    s.innerHTML = `<h2>Paused</h2><div class="menu-col"></div>
      <div class="controls-help">
        <b>Keyboard:</b> ${this.keyHelp()}<br>
        <b>Gamepad:</b> RT gas · LT brake · stick steer · A handbrake · Y camera · Back reset · Start pause<br>
        <span class="hint">Change keys, steering feel and driving aids in Settings → Controls.</span>
      </div>`;
    s.querySelector(".menu-col")!.append(
      button("Resume", actions.resume, "btn primary"),
      ...(actions.restart ? [button("Restart", actions.restart, "btn")] : []),
      button("Settings", actions.settings, "btn"),
      button("Quit to menu", actions.quit, "btn ghost"),
    );
    this.show(s);
  }

  private keyHelp(): string {
    const b = this.save.data.settings.keyBindings;
    const k = (a: keyof typeof b) => b[a].map(keyLabel).join("/");
    return escapeHtml(`${k("accelerate")} gas · ${k("brake")} brake & reverse · ${k("left")} ${k("right")} steer · ${k("handbrake")} handbrake · ${k("camera")} camera · ${k("lookBack")} look back · ${k("lights")} lights · ${k("weapon")} weapon · ${k("boost")} booster · ${k("reset")} reset · ${k("pause")} pause`);
  }

  // ------------------------------------------------------------------ Results
  showResults(info: ResultsInfo, actions: { again?: () => void; next?: { label: string; run: () => void }; replay: () => void; menu: () => void }): void {
    const s = el("div", "screen overlay results");
    const rows = info.results
      .map(
        (r) => `<tr class="${r.isPlayer ? "me" : ""}"><td>${r.position}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.carName)}</td>
          <td>${r.eliminated ? "OUT" : r.finished ? formatTime(r.time) : r.position === 1 ? "Running" : "+" + formatTime(Math.max(0, r.time - info.results[0].time))}</td><td>${r.bestLap ? formatTime(r.bestLap) : "-"}</td></tr>`,
      )
      .join("");
    const laps = info.lapTimes.map((t, i) => `<span>L${i + 1} ${formatTime(t)}</span>`).join("");
    const field = info.results.length > 1;
    s.innerHTML = `
      <h2 class="${info.win ? "gold" : ""}">${escapeHtml(info.title)}</h2>
      ${info.stars !== null ? `<div class="big-stars">${stars(info.stars)}</div>` : ""}
      ${info.reward.newRecord ? `<div class="badge">NEW TRACK RECORD</div>` : ""}
      ${info.lines.map((l) => `<div class="result-line">${escapeHtml(l)}</div>`).join("")}
      ${field ? `<table class="results-table"><thead><tr><th>#</th><th>Driver</th><th>Car</th><th>Time</th><th>Best lap</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
      <div class="lap-list">${laps}</div>
      <div class="rewards">+${info.reward.credits.toLocaleString()} ¢ &nbsp; +${info.reward.xp} XP ${info.reward.levelUp ? `<span class="badge">LEVEL UP!</span>` : ""}</div>
      ${info.reward.newCars.map((id) => `<div class="result-line new-car">🚗 New car in your garage: <b>${escapeHtml(getCar(id).name)}</b></div>`).join("")}
      <div class="menu-row"></div>`;
    const row = s.querySelector(".menu-row")!;
    if (actions.next) row.append(button(actions.next.label, actions.next.run, "btn primary"));
    if (actions.again) row.append(button("Race again", actions.again, actions.next ? "btn" : "btn primary"));
    row.append(button("Watch replay", actions.replay, "btn"), button("Menu", actions.menu, "btn"));
    this.show(s);
  }

  /**
   * The window after a race that reached a new level: the car(s) it gave,
   * already in the Garage. Picking one opens the Garage on it (when
   * `toGarage` is given; online there is no way there from the results).
   */
  showNewCars(ids: string[], toGarage?: (carId: string) => void): void {
    const level = this.save.data.profile.level;
    const items: Choice[] = ids.map((id) => {
      const car = getCar(id);
      return {
        id,
        label: car.name,
        badge: `<span class="cls cls-${car.carClass}">${car.carClass}</span>`,
        sub: `${starText(starRating(car))} · PI ${performanceIndex(car)}${toGarage ? " · tap to see it" : ""}`,
        desc: car.tagline,
      };
    });
    this.dialog(`Level ${level}: new car!`, () => [{ title: ids.length > 1 ? "These cars are in your garage now, free." : "It is in your garage now, free.", items, current: "", pick: (id) => toGarage?.(id) }]);
  }

  // ------------------------------------------------------------------ Replay controls
  showReplayBar(c: {
    length: number;
    time: () => number;
    focusName: () => string;
    camera: () => string;
    paused: () => boolean;
    togglePause: () => void;
    seek: (t: number) => void;
    speed: () => number;
    nextCar: () => void;
    exit: () => void;
  }): () => void {
    const s = el("div", "screen replay-bar");
    s.innerHTML = `<div class="replay-tag">● REPLAY <span class="who"></span></div>
      <div class="replay-controls"><input type="range" class="scrub" min="0" max="${c.length.toFixed(2)}" step="0.05" value="0"><div class="replay-buttons"></div></div>`;
    const scrub = s.querySelector(".scrub") as HTMLInputElement;
    scrub.addEventListener("input", () => c.seek(Number(scrub.value)));
    const play = button("❚❚", () => {
      c.togglePause();
    }, "btn small");
    const cam = button("Camera: TV", () => {
      cam.textContent = `Camera: ${c.camera()}`;
    }, "btn small");
    const spd = button("Speed ×1", () => {
      spd.textContent = `Speed ×${c.speed()}`;
    }, "btn small");
    s.querySelector(".replay-buttons")!.append(play, cam, button("Next car", c.nextCar, "btn small"), spd as HTMLButtonElement, button("Exit", c.exit, "btn small"));
    this.show(s);
    const who = s.querySelector(".who") as HTMLElement;
    // The caller ticks this every frame.
    return () => {
      if (document.activeElement !== scrub) scrub.value = String(c.time());
      play.textContent = c.paused() ? "▶" : "❚❚";
      who.textContent = c.focusName();
    };
  }

  // ------------------------------------------------------------------ Records
  showRecords(onBack: () => void): void {
    const s = el("div", "screen records");
    const rows = TRACKS.map((t) => {
      const r = this.save.data.records[t.key];
      return `<tr><td>${escapeHtml(t.name)} <small>${escapeHtml(t.layout)}</small></td><td>${r?.bestLap ? formatTime(r.bestLap) : "-"}</td>
        <td>${r?.bestRace ? formatTime(r.bestRace) : "-"}</td><td>${r ? escapeHtml(findCar(r.carId)?.name ?? "Scrapped car") : "-"}</td></tr>`;
    }).join("");
    const p = this.save.data.profile;
    s.innerHTML = `<h2>Records</h2>
      <div class="result-line">${p.races} races · ${p.wins} wins · ${this.save.totalStars} career stars · ${this.save.data.progress.championshipsWon.length} championships</div>
      <table class="results-table"><thead><tr><th>Track</th><th>Best lap</th><th>Best race</th><th>Car</th></tr></thead><tbody>${rows}</tbody></table><div class="menu-row"></div>`;
    s.querySelector(".menu-row")!.append(button("Back", onBack, "btn"));
    this.show(s);
  }

  // ------------------------------------------------------------------ Credits
  showCredits(onBack: () => void): void {
    const s = el("div", "screen records");
    s.innerHTML = `<h2>Credits</h2>
      <div class="panel text">
        <p><b>Roman Race</b>: an original browser racing game, made by <b>Ruslan &amp; Roman</b>.</p>
        <p>Built with <b>Babylon.js</b> (Apache 2.0) and the <b>Havok</b> physics engine (free for the web, MIT-licensed plugin).</p>
        <p>All cars, tracks, trees, textures, scenery, synth music and sounds are generated by code: no third-party art is used.
        Songs: the game's soundtrack.
        Cars, sponsors and drivers are fictional.</p>
        <p>Vehicle physics: raycast suspension (spring + damper + anti-roll bars), Pacejka tire model with a friction circle,
        load sensitivity, engine torque curves, gearbox, electric drive, aerodynamic drag and downforce, wet and snowy grip.</p>
      </div><div class="menu-row"></div>`;
    s.querySelector(".menu-row")!.append(button("Back", onBack, "btn"));
    this.show(s);
  }

  // ------------------------------------------------------------------ Account
  /** Log in, make an account, or (logged in) see the sync status and log out. */
  showAccount(onBack: () => void): void {
    const a = this.account;
    if (!a) return onBack();
    const s = el("div", "screen settings account");
    s.innerHTML = `<h2>Account</h2>
      <div class="panel account-box"></div>
      <div class="online-status account-status" role="status"></div>
      <div class="menu-row foot"></div>`;
    const box = s.querySelector<HTMLElement>(".account-box")!;
    const statusEl = s.querySelector<HTMLElement>(".account-status")!;
    const status = (text: string, error = false) => {
      statusEl.textContent = text;
      statusEl.classList.toggle("error", error);
    };
    let mode: "login" | "register" = "login";
    let typedName = "";
    let busy = false;
    /** Runs an account call with the buttons off; shows `done` (or what the call returns) or the error. */
    const run = async (work: () => Promise<string | void>, done: string) => {
      if (busy) return;
      busy = true;
      box.querySelectorAll("button, input").forEach((b) => ((b as HTMLButtonElement).disabled = true));
      status("Talking to the server…");
      try {
        const said = await work();
        render();
        status(said ?? done);
      } catch (e) {
        render();
        status((e as Error).message || "Something went wrong", true);
      } finally {
        busy = false;
      }
    };

    /** This device has guest progress and the account has its own: which to play with? */
    const choose = (name: string) =>
      new Promise<LoginChoice>((resolve) => {
        const c = el("div", "account-choice");
        c.innerHTML = `<div class="panel"><h3>This device has progress too</h3>
          <p>${escapeHtml(name)}'s account has its own progress. What about the progress played here without an account?</p>
          <div class="account-choice-buttons"></div></div>`;
        const pickBtn = (label: string, sub: string, v: LoginChoice, cls: string) => {
          const b = button("", () => {
            c.remove();
            resolve(v);
          }, cls);
          b.innerHTML = `${escapeHtml(label)}<small>${escapeHtml(sub)}</small>`;
          return b;
        };
        c.querySelector(".account-choice-buttons")!.append(
          pickBtn(`Play with ${name}'s progress`, "This device's progress is kept aside and comes back when you log out", "account", "btn primary"),
          pickBtn(`Add it to ${name}`, "The cars, upgrades, stars and records of both are kept", "merge", "btn"),
        );
        c.querySelectorAll("button").forEach((b) => b.addEventListener("click", this.sound));
        s.appendChild(c);
      });

    const form = (fixedName: string | null) => {
      const f = el("form", "settings-grid one account-form");
      f.innerHTML = `
        ${fixedName ? "" : `<div class="opts account-mode"></div>`}
        <label>Username<input type="text" name="username" maxlength="16" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="3 to 16 letters, digits or _"></label>
        <label>Password<input type="password" name="password" maxlength="64" placeholder="at least ${MIN_PASSWORD} characters"></label>
        <div class="menu-row account-submit"></div>`;
      const user = f.querySelector<HTMLInputElement>('[name="username"]')!;
      const pass = f.querySelector<HTMLInputElement>('[name="password"]')!;
      pass.autocomplete = mode === "register" ? "new-password" : "current-password";
      if (fixedName) {
        user.value = fixedName;
        user.readOnly = true;
      } else {
        user.value = typedName;
        user.addEventListener("input", () => (typedName = user.value));
      }
      if (!fixedName) {
        const modeBox = f.querySelector<HTMLElement>(".account-mode")!;
        const renderMode = () =>
          this.renderOpts<"login" | "register">(modeBox, [{ id: "login", label: "Log in" }, { id: "register", label: "New account" }], () => mode, (v) => {
            mode = v;
            render();
            status("");
          }, () => undefined);
        renderMode();
      }
      const submit = () => {
        const name = user.value.trim();
        const problem = mode === "register" ? credentialProblem(name, pass.value) : !name || !pass.value ? "Type your username and password" : null;
        if (problem) return status(problem, true);
        if (mode === "register") void run(() => a.register(name, pass.value), `Account ${name} made. Your progress is saved to it.`);
        else void run(() => a.login(name, pass.value, choose), "Logged in. Your progress is synced.");
      };
      f.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
      });
      const go = button(mode === "register" && !fixedName ? "Create account" : "Log in", () => undefined, "btn primary");
      go.type = "submit";
      f.querySelector(".account-submit")!.append(go);
      return f;
    };

    const render = () => {
      box.innerHTML = "";
      const name = a.username;
      if (!name) {
        const p = el("p", "hint");
        p.textContent =
          mode === "register"
            ? "Pick a username no one has yet. The progress on this device goes into the new account."
            : "Without an account your progress stays in this browser. With one, it is the same on every device where you log in.";
        box.append(p, form(null));
        this.accountRefresh = null;
        return;
      }
      const head = el("div", "account-head");
      head.innerHTML = `<div class="account-name">👤 ${escapeHtml(name)}</div><div class="account-sync"></div>`;
      const sync = head.querySelector<HTMLElement>(".account-sync")!;
      const tools = el("div", "menu-row account-tools");
      const expired = a.status === "expired";
      if (!expired) tools.append(button("Sync now", () => void run(() => a.sync(), ""), "btn small"));
      tools.append(
        button("Log out", () =>
          void run(async () => {
            await a.sync();
            if (a.unsent && !confirm(`Your latest progress has not reached the server yet (no connection). If you log out now, it is lost. Log out anyway?`)) return "";
            await a.logout();
          }, "Logged out. You are playing as a guest."), "btn small danger"),
      );
      box.append(head);
      if (expired) {
        mode = "login";
        box.append(form(name));
      } else {
        const p = el("p", "hint");
        p.textContent = `Log in as ${name} on another phone, tablet or computer to go on with the same cars, credits and career there.`;
        box.append(p);
      }
      box.append(tools);
      box.querySelectorAll("button").forEach((b) => b.addEventListener("click", this.sound));
      this.accountRefresh = () => {
        sync.textContent = SYNC_LONG[a.status];
        sync.classList.toggle("error", a.status === "offline" || a.status === "expired");
        // Became expired (or not) while on the screen: redraw.
        if ((a.status === "expired") !== expired && !busy) render();
      };
      this.accountRefresh();
    };

    s.querySelector(".foot")!.append(button("Back", onBack, "btn"));
    this.show(s);
    render();
  }

  // ------------------------------------------------------------------ Settings
  showSettings(onChange: (s: Settings) => void, onBack: () => void, onReset: () => void, openControls?: () => void): void {
    const st = this.save.data.settings;
    const s = el("div", "screen settings");
    s.innerHTML = `<h2>Settings</h2>
      <div class="controls-link"></div>
      <div class="settings-grid panel">
        <label>Graphics quality<select data-k="quality">
          <option value="auto">Auto</option><option value="low">Low</option><option value="medium">Medium</option>
          <option value="high">High</option><option value="ultra">Ultra</option></select></label>
        <label>Your name<input type="text" maxlength="16" autocomplete="nickname" placeholder="You" data-k="playerName"></label>
        <label>Touch steering<select data-k="steeringMode">
          <option value="buttons">Buttons</option><option value="slider">Slider</option><option value="tilt">Tilt (gyroscope)</option></select></label>
        <label>Steering sensitivity<input type="range" min="0.5" max="1.5" step="0.05" data-k="steeringSensitivity"></label>
        <label>Camera<select data-k="camera"><option value="chase">Chase</option><option value="far">Far chase</option><option value="heli">Helicopter</option><option value="hood">Hood</option><option value="bumper">Bumper</option></select></label>
        <label>Units<select data-k="units"><option value="kmh">km/h</option><option value="mph">mph</option></select></label>
        <label>HUD size<select data-k="hudScale"><option value="small">Small</option><option value="normal">Normal</option><option value="large">Large</option></select></label>
        <label class="check"><input type="checkbox" data-k="manualGearbox"> Manual gearbox (keys in Controls)</label>
        <label class="check"><input type="checkbox" data-k="vibration"> Vibration</label>
        <label>Master volume<input type="range" min="0" max="1" step="0.05" data-k="masterVolume"></label>
        <label>Effects volume<input type="range" min="0" max="1" step="0.05" data-k="sfxVolume"></label>
        <label>Music volume<input type="range" min="0" max="1" step="0.05" data-k="musicVolume"></label>
        <label>Music<select data-k="raceMusic"><option value="songs">Songs</option><option value="synth">Synth</option><option value="off">Off</option></select></label>
        <label class="check"><input type="checkbox" data-k="showFps"> Show FPS</label>
        <label class="check"><input type="checkbox" data-k="reducedMotion"> Reduce motion (no camera sway or blur)</label>
        <label class="check"><input type="checkbox" data-k="colorblind"> Colour-blind friendly colours</label>
      </div>
      <div class="panel save-tools">
        <h3>Your progress</h3>
        <p>Progress is saved automatically in this browser. Export a backup file to move it to another device.</p>
        <div class="menu-row tools"></div>
        <input type="file" accept="application/json,.json" class="import-file" hidden>
        <div class="save-msg"></div>
      </div>
      <div class="menu-row foot"></div>`;
    this.bindFields(s, st as unknown as Record<string, unknown>, () => onChange(st));
    if (openControls) s.querySelector(".controls-link")!.append(button("🎮  Controls & driving aids", openControls, "btn primary"));
    const msg = s.querySelector(".save-msg") as HTMLElement;
    const file = s.querySelector(".import-file") as HTMLInputElement;
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        this.save.importJson(await f.text());
        msg.textContent = "Progress imported.";
        onChange(this.save.data.settings);
      } catch (e) {
        msg.textContent = (e as Error).message || "Could not read that file.";
      }
      file.value = "";
    });
    s.querySelector(".tools")!.append(
      button("Export progress", () => {
        const blob = new Blob([this.save.exportJson()], { type: "application/json" });
        const a = el("a");
        a.href = URL.createObjectURL(blob);
        a.download = `roman-race-save-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        msg.textContent = "Backup file downloaded.";
      }, "btn small"),
      button("Import progress", () => file.click(), "btn small"),
      button("Reset progress", () => {
        if (confirm("Delete all progress, records and credits? Settings are kept.")) {
          onReset();
          msg.textContent = "Progress reset.";
        }
      }, "btn small danger"),
    );
    s.querySelector(".foot")!.append(button("Back", onBack, "btn"));
    this.show(s);
  }

  /** Wires every [data-k] field of `root` to `obj[k]` (checkbox, range or select). */
  private bindFields(root: HTMLElement, obj: Record<string, unknown>, changed: () => void, attr = "k"): void {
    root.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[data-${attr}]`).forEach((input) => {
      const k = input.dataset[attr]!;
      const v = obj[k];
      const out = input.parentElement?.querySelector(".val");
      const show = () => {
        if (out) out.textContent = Number(input.value).toFixed(2);
      };
      if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = Boolean(v);
      else input.value = String(v);
      show();
      input.addEventListener("input", show);
      input.addEventListener("change", () => {
        if (input instanceof HTMLInputElement && input.type === "checkbox") obj[k] = input.checked;
        else if (input instanceof HTMLInputElement && input.type === "range") obj[k] = Number(input.value);
        else if (input.dataset.num !== undefined) obj[k] = Number(input.value);
        else if (input instanceof HTMLInputElement && input.type === "text") obj[k] = input.value.trim().slice(0, 16);
        else obj[k] = input.value;
        changed();
      });
    });
  }

  /** The name shown for the player ("You" until one is set in Settings). */
  private get playerName(): string {
    return this.save.data.settings.playerName || "You";
  }

  // ------------------------------------------------------------------ Controls
  showControls(c: {
    onChange: (s: Settings) => void;
    onBack: () => void;
    /** Waits for the next key press (Esc cancels) */
    captureKey: (cb: (code: string) => void) => void;
    /** Raw and shaped stick value of a connected gamepad, or null */
    stick: () => { raw: number; shaped: number; name: string } | null;
  }): void {
    const st = this.save.data.settings;
    const s = el("div", "screen settings controls");
    s.innerHTML = `<h2>Controls & driving aids</h2>
      <div class="controls-grid">
        <section class="panel keys-panel"><h3>Keyboard</h3><div class="key-table"></div><div class="menu-row key-tools"></div>
          <p class="hint">Click a key to change it, then press the new key (Esc cancels). Each key does one thing.</p>
          <p class="hint">Laptop keyboards often can't send ↑ + ← + Space together (the turn or the handbrake is lost, sometimes with a beep). Use W A S D, or Right Shift for the handbrake.</p>
          <p class="hint">Fly works in the NEXUS R-1: press to take off, hold to climb higher, press again to land.</p></section>
        <div class="controls-col">
          <section class="panel settings-grid one">
            <h3>Steering</h3>
            <label>Steering response (keys and touch buttons)<select data-k="steerResponse">
              <option value="smooth">Smooth: gentle, calm on straights</option><option value="normal">Normal</option><option value="quick">Quick: snappy, for experts</option></select></label>
            <label>Key assist (steering &amp; throttle)<select data-k="steeringLimiter">
              <option value="auto">Auto: on for keys and touch buttons</option><option value="on">Always on</option><option value="off">Off: full lock always</option></select></label>
            <p class="hint">Keys are all-or-nothing. The key assist holds the front tires at their grip peak, so holding a key corners as hard as the car can, and it feathers the throttle when the wheels spin, as a foot would. Turn it off for full lock and raw throttle.</p>
            <label>Steering sensitivity <span class="val"></span><input type="range" min="0.5" max="1.5" step="0.05" data-k="steeringSensitivity"></label>
          </section>
          <section class="panel settings-grid one">
            <h3>Gamepad</h3>
            <div class="stick-test"><div class="stick-name">No gamepad detected: press a button on it.</div>
              <div class="stick-bar"><div class="stick-raw"></div><div class="stick-shaped"></div><div class="stick-dz"></div></div></div>
            <label>Stick dead zone <span class="val"></span><input type="range" min="0.02" max="0.3" step="0.01" data-k="gamepadDeadzone"></label>
            <label>Steering curve (1 = linear, higher = finer near centre) <span class="val"></span><input type="range" min="1" max="2.5" step="0.1" data-k="gamepadLinearity"></label>
            <p class="hint">RT / right stick up: accelerate · LT / right stick down: brake · A or X: handbrake · LB / RB: shift · Y: camera · B: look back · Back: reset · Start: pause · D-pad left: fly (NEXUS R-1)</p>
          </section>
          <section class="panel settings-grid one aids">
            <h3>Driving aids</h3>
            <label>Aids<select data-k="assistMode"><option value="difficulty">Set by the difficulty</option><option value="custom">My own choice</option></select></label>
            <div class="custom-aids settings-grid">
              <label class="check"><input type="checkbox" data-a="abs"> ABS (no wheel lock)</label>
              <label class="check"><input type="checkbox" data-a="tcs"> Traction control</label>
              <label>Stability control<select data-a="stability" data-num><option value="0">Off</option><option value="0.5">Light</option><option value="1">Full</option></select></label>
              <label>Steering help<select data-a="steering" data-num><option value="0">Off</option><option value="0.3">Light</option><option value="0.6">Strong</option></select></label>
              <label>Braking help<select data-a="braking" data-num><option value="0">Off</option><option value="0.4">Light</option><option value="0.8">Strong</option></select></label>
              <label class="check"><input type="checkbox" data-a="racingLine"> Racing line on the road</label>
            </div>
            <p class="hint diff-aids"></p>
          </section>
        </div>
      </div>
      <div class="menu-row foot"></div>`;
    const save = () => {
      this.save.save();
      c.onChange(st);
    };
    const aidsBox = s.querySelector(".custom-aids") as HTMLElement;
    const diffHint = s.querySelector(".diff-aids") as HTMLElement;
    const refreshAids = () => {
      const custom = st.assistMode === "custom";
      aidsBox.style.display = custom ? "" : "none";
      diffHint.textContent = custom ? "Your aids apply in every mode. Reward multipliers still follow the difficulty." : "Rookie: all aids + braking help · Amateur: ABS, traction, stability · Pro: ABS only · Legend: none.";
    };
    this.bindFields(s, st as unknown as Record<string, unknown>, () => {
      refreshAids();
      save();
    });
    this.bindFields(aidsBox, st.customAssists as unknown as Record<string, unknown>, save, "a");
    refreshAids();

    // Key table
    const table = s.querySelector(".key-table") as HTMLElement;
    const renderKeys = () => {
      table.innerHTML = "";
      for (const a of BIND_ACTIONS) {
        const row = el("div", "key-row");
        row.append(el("span", "key-action", a.label));
        for (let slot = 0; slot < 2; slot++) {
          const code = st.keyBindings[a.id][slot];
          const b = button(keyLabel(code), () => {
            b.textContent = "Press a key…";
            b.classList.add("waiting");
            c.captureKey((newCode) => {
              if (newCode !== "Escape" || a.id === "pause") st.keyBindings = rebind(st.keyBindings, a.id, slot, newCode);
              save();
              renderKeys();
            });
          }, "key" + (code ? "" : " empty"));
          b.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            st.keyBindings = clearBinding(st.keyBindings, a.id, slot);
            save();
            renderKeys();
          });
          b.title = "Click to change · right-click to clear";
          row.append(b);
        }
        table.append(row);
      }
    };
    renderKeys();
    s.querySelector(".key-tools")!.append(button("Reset keys to default", () => {
      st.keyBindings = defaultBindings();
      save();
      renderKeys();
    }, "btn small"));

    // Live stick meter
    const name = s.querySelector(".stick-name") as HTMLElement;
    const raw = s.querySelector(".stick-raw") as HTMLElement;
    const shaped = s.querySelector(".stick-shaped") as HTMLElement;
    const dz = s.querySelector(".stick-dz") as HTMLElement;
    const tick = () => {
      if (!s.isConnected) return;
      const v = c.stick();
      dz.style.width = `${st.gamepadDeadzone * 100}%`;
      if (v) {
        name.textContent = v.name;
        raw.style.left = `${50 + v.raw * 50}%`;
        const w = Math.abs(v.shaped) * 50;
        shaped.style.left = `${v.shaped < 0 ? 50 - w : 50}%`;
        shaped.style.width = `${w}%`;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    s.querySelector(".foot")!.append(button("Back", c.onBack, "btn"));
    this.show(s);
  }
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function standingsTable(state: ChampionshipState, rows: number, meName: string): string {
  const order = Object.entries(state.points).sort((a, b) => b[1] - a[1]);
  const me = order.findIndex(([n]) => n === "You");
  const shown = order.slice(0, rows);
  if (me >= rows) shown.push(order[me]);
  return `<table class="results-table"><thead><tr><th>#</th><th>Driver</th><th>Points</th></tr></thead><tbody>${shown
    .map(([n, p]) => `<tr class="${n === "You" ? "me" : ""}"><td>${order.findIndex(([x]) => x === n) + 1}</td><td>${escapeHtml(n === "You" ? meName : n)}</td><td>${p}</td></tr>`)
    .join("")}</tbody></table><div class="hint">Points: ${CHAMPIONSHIP_POINTS.join(" · ")}</div>`;
}
