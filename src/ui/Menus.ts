import { CARS_BY_CLASS, classIndex, getCar, type CarClass, type CarDef } from "../vehicles/CarDefinitions";
import { TRACKS, getTrack, type TimeOfDay, type Weather } from "../tracks/TrackDefinitions";
import { WEATHER_NAMES } from "../graphics/Weather";
import { DIFFICULTIES, DIFFICULTY_ORDER, type DifficultyId } from "../game/Difficulty";
import type { RaceMode, RaceResult } from "../game/RaceSession";
import type { ChampionshipState, SaveManager, Settings } from "../save/SaveManager";
import { xpForLevel } from "../save/SaveManager";
import { button, el, escapeHtml, formatTime } from "./dom";
import { BIND_ACTIONS, clearBinding, defaultBindings, keyLabel, rebind } from "../input/Bindings";
import { WEAPONS } from "../game/WeaponDefs";
import { peakPowerKw } from "../physics/Drivetrain";
import { MAX_UPGRADE_LEVEL, UPGRADES, applyUpgrades, performanceIndex, upgradeCost } from "../vehicles/Upgrades";
import { CAREER, CHAMPIONSHIPS, CHAMPIONSHIP_POINTS, EVENT_TYPE_HELP, EVENT_TYPE_NAMES, type CareerEvent, type ChampionshipDef } from "../game/Career";

/** "antarctica": the ice mode, a quick race on the frozen tracks only. */
export type SetupKind = "quick" | "timetrial" | "antarctica";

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

export const PAINTS = ["#c0392b", "#d4a017", "#1f5fae", "#1b1b1b", "#f2f2f2", "#2e7d32", "#6a1b9a", "#ef6c00", "#8d99a6", "#7b1e1e", "#2f6d5a", "#00838f"];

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

const stars = (n: number, max = 3) => `<span class="stars">${"★".repeat(n)}<span class="off">${"★".repeat(Math.max(0, max - n))}</span></span>`;

/** All HTML menus. Every method replaces the current screen. */
export class Menus {
  private screen: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly save: SaveManager,
    private readonly sound: () => void,
  ) {}

  private show(node: HTMLElement): void {
    this.hide();
    this.screen = node;
    this.root.appendChild(node);
    node.querySelectorAll("button").forEach((b) => b.addEventListener("click", this.sound));
  }

  hide(): void {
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
    antarctica: () => void;
    championship: () => void;
    trial: () => void;
    garage: () => void;
    records: () => void;
    settings: () => void;
    credits: () => void;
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
      <div class="version">v1.0 · Progress saved in this browser</div>`;
    const col = s.querySelector(".menu-col")!;
    col.append(
      button("Career", actions.career, "btn primary"),
      button("Quick Race", actions.race, "btn"),
      button("❄ Antarctica", actions.antarctica, "btn ice"),
      button("Championship", actions.championship, "btn"),
      button("Time Trial", actions.trial, "btn"),
      button("Garage", actions.garage, "btn"),
      button("Records", actions.records, "btn"),
      button("Settings", actions.settings, "btn"),
      button("Credits", actions.credits, "btn ghost"),
    );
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

  /** Weapon for races against opponents; the choice is saved with the settings. */
  private weaponPicker(box: HTMLElement): void {
    const st = this.save.data.settings;
    const render = () => {
      const w = WEAPONS.find((x) => x.id === st.weapon) ?? WEAPONS[0];
      const key = keyLabel(st.keyBindings.weapon[0]);
      box.innerHTML = `<h3>Weapon</h3><div class="opts weapon-opts"></div><div class="diff-desc weapon-desc"></div>`;
      this.renderOpts(box.querySelector(".weapon-opts") as HTMLElement, WEAPONS.map((x) => ({ id: x.id, label: `${x.icon} ${x.name}` })), () => st.weapon, (v) => {
        st.weapon = v;
        this.save.save();
      }, render);
      (box.querySelector(".weapon-desc") as HTMLElement).textContent = `${w.description} Ready every 10 s: press ${key} or tap ${w.icon}.`;
    };
    render();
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
    if (!this.save.data.garage.owned.includes(c.carId)) c.carId = this.save.data.garage.owned[0];
    const quick = kind !== "timetrial";
    const ice = kind === "antarctica";
    const trackList = ice ? TRACKS.filter((t) => t.environment.icyRoad) : TRACKS;
    if (!trackList.some((t) => t.key === c.trackKey)) c.trackKey = trackList[0].key;
    const s = el("div", "screen setup" + (ice ? " ice-mode" : ""));
    s.innerHTML = `
      <div class="setup-head"><h2>${ice ? "❄ Antarctica" : quick ? "Quick Race" : "Time Trial"}</h2>${ice ? `<div class="ice-note">Everything is ice: the road shines and slides, penguins watch from the snow. Brake early, steer gently.</div>` : ""}</div>
      <div class="setup-grid">
        <section class="panel">
          ${quick ? `<h3>Mode</h3><div class="opts mode"></div><div class="diff-desc mode-desc"></div>` : ""}
          <h3>Track</h3><div class="opts tracks"></div>
          <div class="row-2"><div><h3>Time of day</h3><div class="opts tod"></div></div><div><h3>Weather</h3><div class="opts weather"></div></div></div>
          ${quick ? `<h3>Difficulty</h3><div class="opts diff"></div><div class="diff-desc"></div>` : ""}
          <div class="row-2">
            <div class="laps-box"><h3>Laps</h3><div class="stepper laps"></div></div>
            ${quick ? `<div class="opp-box"><h3>Opponents</h3><div class="stepper opp"></div></div>` : ""}
          </div>
        </section>
        <section class="panel car-panel">
          <h3>Car</h3><div class="opts cars"></div>
          <div class="car-card"></div>
          <h3>Paint</h3><div class="swatches"></div>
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
      this.renderOpts(q(".tracks"), trackList.map((t) => ({ id: t.key, label: t.name, sub: `${t.layout} · ${t.environment.name}` })), () => c.trackKey, (v) => (c.trackKey = v), refresh);
      this.renderOpts(q(".tod"), [{ id: "morning" as TimeOfDay, label: "Morning" }, { id: "noon" as TimeOfDay, label: "Noon" }, { id: "sunset" as TimeOfDay, label: "Sunset" }, { id: "night" as TimeOfDay, label: "Night" }], () => c.timeOfDay, (v) => (c.timeOfDay = v), refresh);
      const weathers = getTrack(c.trackKey).environment.weathers;
      if (!weathers.includes(c.weather)) c.weather = "clear";
      this.renderOpts(q(".weather"), weathers.map((w) => ({ id: w, label: WEATHER_NAMES[w] })), () => c.weather, (v) => (c.weather = v), refresh);
      if (quick) {
        this.renderOpts(q(".diff"), DIFFICULTY_ORDER.map((d) => ({ id: d, label: DIFFICULTIES[d].name })), () => c.difficulty, (v) => (c.difficulty = v), refresh);
        (s.querySelectorAll(".diff-desc")[1] as HTMLElement).textContent = `${DIFFICULTIES[c.difficulty].description} Rewards ×${DIFFICULTIES[c.difficulty].rewardMultiplier}.`;
        const solo = c.mode === "drift";
        q(".opp-box").style.display = solo ? "none" : "";
        q(".laps-box").style.display = c.mode === "elimination" ? "none" : "";
        q(".weapon-box").style.display = solo ? "none" : "";
        if (!solo) this.weaponPicker(q(".weapon-box"));
        if (!solo) this.stepper(q(".opp"), () => c.opponents, (v) => (c.opponents = v), c.mode === "elimination" ? 2 : 1, 7, refresh);
      }
      this.stepper(q(".laps"), () => c.laps, (v) => (c.laps = v), 1, 10, refresh);
      const owned = this.save.data.garage.owned;
      this.renderOpts(q(".cars"), CARS_BY_CLASS().filter((car) => owned.includes(car.id)).map((car) => ({ id: car.id, label: car.name, sub: `Class ${car.carClass} · ${car.drive}` })), () => c.carId, (v) => {
        c.carId = v;
        c.paint = this.save.data.garage.paint[v] ?? getCar(v).colors.paint;
      }, refresh);
      q(".car-card").innerHTML = carCard(this.upgraded(c.carId)) + `<div class="hint">More cars and upgrades in the Garage.</div>`;
      this.swatches(q(".swatches"), () => c.paint, (color) => {
        c.paint = color;
        this.save.data.garage.paint[c.carId] = color;
        refresh();
      });
      onChange({ ...c });
    };
    q(".setup-foot").append(button("Back", onBack, "btn ghost"), button("Start", () => onStart({ ...c }), "btn primary big"));
    this.show(s);
    refresh();
  }

  private swatches(container: HTMLElement, current: () => string, set: (c: string) => void): void {
    container.innerHTML = "";
    for (const color of PAINTS) {
      const b = el("button", "swatch" + (color === current() ? " on" : ""));
      b.type = "button";
      b.style.background = color;
      b.setAttribute("aria-label", `Paint ${color}`);
      b.addEventListener("click", () => {
        this.sound();
        set(color);
      });
      container.appendChild(b);
    }
  }

  // ------------------------------------------------------------------ Garage
  showGarage(initialCarId: string, preview: (carId: string, paint: string) => void, onBack: () => void): void {
    const g = this.save.data.garage;
    let carId = initialCarId;
    const s = el("div", "screen setup garage");
    s.innerHTML = `
      <div class="setup-head"><h2>Garage</h2><div class="credits"></div></div>
      <div class="setup-grid">
        <section class="panel"><h3>Cars</h3><div class="car-list"></div></section>
        <section class="panel car-panel">
          <div class="car-card"></div>
          <div class="buy-row"></div>
          <div class="owned-only">
            <h3>Upgrades</h3><div class="upgrades"></div>
            <h3>Paint</h3><div class="swatches"></div>
          </div>
        </section>
      </div>
      <div class="setup-foot"></div>`;
    const q = (sel: string) => s.querySelector(sel) as HTMLElement;
    const refresh = () => {
      const p = this.save.data.profile;
      q(".credits").innerHTML = `${p.credits.toLocaleString()} ¢ · Level ${p.level}`;
      const list = q(".car-list");
      list.innerHTML = "";
      for (const car of CARS_BY_CLASS()) {
        const owned = g.owned.includes(car.id);
        const locked = !owned && p.level < car.unlockLevel;
        const b = el("button", "car-row" + (car.id === carId ? " on" : "") + (owned ? " owned" : ""));
        b.type = "button";
        b.innerHTML = `<span class="cls cls-${car.carClass}">${car.carClass}</span><span class="nm">${escapeHtml(car.name)}${car.id === g.selected ? " <em>★ selected</em>" : ""}</span>
          <span class="st">${owned ? "Owned" : locked ? `🔒 Level ${car.unlockLevel}` : `${car.price.toLocaleString()} ¢`}</span>`;
        b.addEventListener("click", () => {
          carId = car.id;
          this.sound();
          preview(carId, g.paint[carId] ?? car.colors.paint);
          refresh();
        });
        list.appendChild(b);
      }
      const car = getCar(carId);
      const def = this.upgraded(carId);
      const owned = g.owned.includes(carId);
      q(".car-card").innerHTML = carCard(def);
      const buy = q(".buy-row");
      buy.innerHTML = "";
      if (!owned) {
        const locked = p.level < car.unlockLevel;
        const affordable = p.credits >= car.price;
        const b = button(locked ? `Unlocks at level ${car.unlockLevel}` : `Buy for ${car.price.toLocaleString()} ¢`, () => {
          if (locked || !this.save.spend(car.price)) return;
          g.owned.push(carId);
          g.selected = carId;
          this.save.save();
          refresh();
        }, "btn primary");
        b.disabled = locked || !affordable;
        buy.appendChild(b);
        if (!locked && !affordable) buy.appendChild(el("span", "hint", `You need ${(car.price - p.credits).toLocaleString()} ¢ more.`));
      } else if (g.selected !== carId) {
        buy.appendChild(button("Select this car", () => {
          g.selected = carId;
          this.save.save();
          refresh();
        }, "btn primary"));
      }
      q(".owned-only").style.display = owned ? "" : "none";
      const ups = q(".upgrades");
      ups.innerHTML = "";
      const levels = (g.upgrades[carId] ??= {});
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
        ups.appendChild(row);
      }
      this.swatches(q(".swatches"), () => g.paint[carId] ?? car.colors.paint, (color) => {
        g.paint[carId] = color;
        this.save.save();
        preview(carId, color);
        refresh();
      });
    };
    q(".setup-foot").append(button("Back", () => {
      this.save.save();
      onBack();
    }, "btn"));
    this.show(s);
    refresh();
  }

  /** List of owned cars allowed in an event (class ≤ maxClass). */
  private carPicker(container: HTMLElement, maxClass: CarClass, current: () => string, set: (id: string) => void): boolean {
    const eligible = CARS_BY_CLASS().filter((c) => this.save.data.garage.owned.includes(c.id) && classIndex(c.carClass) <= classIndex(maxClass));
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
    };
    q(".setup-foot").append(button("Back", onBack, "btn ghost"), startBtn);
    const weaponBox = s.querySelector(".weapon-box") as HTMLElement | null;
    if (weaponBox) this.weaponPicker(weaponBox);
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
    const weaponBox = el("section", "panel champ weapon-box");
    this.weaponPicker(weaponBox);
    list.appendChild(weaponBox);
    const current = pr.championship;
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
  showPause(actions: { resume: () => void; restart: () => void; settings: () => void; quit: () => void }): void {
    const s = el("div", "screen overlay pause");
    s.innerHTML = `<h2>Paused</h2><div class="menu-col"></div>
      <div class="controls-help">
        <b>Keyboard:</b> ${this.keyHelp()}<br>
        <b>Gamepad:</b> RT gas · LT brake · stick steer · A handbrake · Y camera · Back reset · Start pause<br>
        <span class="hint">Change keys, steering feel and driving aids in Settings → Controls.</span>
      </div>`;
    s.querySelector(".menu-col")!.append(
      button("Resume", actions.resume, "btn primary"),
      button("Restart", actions.restart, "btn"),
      button("Settings", actions.settings, "btn"),
      button("Quit to menu", actions.quit, "btn ghost"),
    );
    this.show(s);
  }

  private keyHelp(): string {
    const b = this.save.data.settings.keyBindings;
    const k = (a: keyof typeof b) => b[a].map(keyLabel).join("/");
    return escapeHtml(`${k("accelerate")} gas · ${k("brake")} brake & reverse · ${k("left")} ${k("right")} steer · ${k("handbrake")} handbrake · ${k("camera")} camera · ${k("lookBack")} look back · ${k("lights")} lights · ${k("weapon")} weapon · ${k("reset")} reset · ${k("pause")} pause`);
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
      <div class="menu-row"></div>`;
    const row = s.querySelector(".menu-row")!;
    if (actions.next) row.append(button(actions.next.label, actions.next.run, "btn primary"));
    if (actions.again) row.append(button("Race again", actions.again, actions.next ? "btn" : "btn primary"));
    row.append(button("Watch replay", actions.replay, "btn"), button("Menu", actions.menu, "btn"));
    this.show(s);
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
        <td>${r?.bestRace ? formatTime(r.bestRace) : "-"}</td><td>${r ? escapeHtml(getCar(r.carId).name) : "-"}</td></tr>`;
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
          <p class="hint">Click a key to change it, then press the new key (Esc cancels). Each key does one thing.</p></section>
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
            <p class="hint">RT / right stick up: accelerate · LT / right stick down: brake · A or X: handbrake · LB / RB: shift · Y: camera · B: look back · Back: reset · Start: pause</p>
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

function statBar(label: string, value: number, text: string): string {
  return `<div class="stat"><span>${label}</span><div class="bar"><div style="width:${Math.round(Math.max(0.05, Math.min(1, value)) * 100)}%"></div></div><b>${text}</b></div>`;
}

function carCard(car: CarDef): string {
  const kw = peakPowerKw(car.engine);
  return `<div class="car-name">${escapeHtml(car.name)} <span class="pi">PI ${performanceIndex(car)}</span></div>
    <div class="car-tag">Class ${car.carClass} · ${car.drive}${car.engine.electric ? " · Electric" : ""} — ${escapeHtml(car.tagline)}</div>
    ${statBar("Power", kw / 600, `${Math.round(kw * 1.341)} hp`)}
    ${statBar("Top speed", car.stats.topSpeedKmh / 350, `${car.stats.topSpeedKmh} km/h`)}
    ${statBar("0-100 km/h", (9 - car.stats.zeroTo100) / 6.5, `${car.stats.zeroTo100.toFixed(1)} s`)}
    ${statBar("Grip", (car.tires.mu - 0.9) / 0.45, `${car.tires.mu.toFixed(2)} μ`)}
    ${statBar("Downforce", car.aero.clA / 2, `${car.aero.clA.toFixed(2)}`)}
    ${statBar("Weight", car.mass / 1900, `${Math.round(car.mass)} kg`)}`;
}
