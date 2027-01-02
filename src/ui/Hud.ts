import type { RaceSession } from "../game/RaceSession";
import type { TrackSpline } from "../tracks/TrackSpline";
import { formatTime, el } from "./dom";
import { WEAPONS } from "../game/WeaponDefs";

// The HUD updates every frame: write to the DOM only when a value changes
// (each write invalidates style and layout, even with the same value).
const setText = (e: HTMLElement, v: string) => {
  if (e.textContent !== v) e.textContent = v;
};
const setStyle = (e: HTMLElement, k: "display" | "width", v: string) => {
  if (e.style[k] !== v) e.style[k] = v;
};
const setVar = (e: HTMLElement, k: string, v: string) => {
  if (e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v);
};
const setClass = (e: HTMLElement, v: string) => {
  if (e.className !== v) e.className = v;
};

/** In-race heads-up display: speed, gear, rpm, position, laps, timing, minimap. */
export class Hud {
  readonly root: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly unit: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly rpmBar: HTMLElement;
  private readonly pos: HTMLElement;
  private readonly lap: HTMLElement;
  private readonly time: HTMLElement;
  private readonly best: HTMLElement;
  private readonly last: HTMLElement;
  private readonly ghostDelta: HTMLElement;
  private readonly center: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly wrong: HTMLElement;
  private readonly assists: HTMLElement;
  private readonly fps: HTMLElement;
  private readonly map: HTMLCanvasElement;
  private readonly mapCtx: CanvasRenderingContext2D;
  private mapBg: HTMLCanvasElement | null = null;
  private mapXf = { s: 1, ox: 0, oz: 0 };
  private toastTimer = 0;
  private readonly cp: HTMLElement;
  private readonly speedo: HTMLElement;
  private cpTimer = 0;
  private centerTimer = 0;
  units: "kmh" | "mph" = "kmh";
  showFps = false;
  colorblind = false;
  private readonly drift: HTMLElement;
  private readonly target: HTMLElement;
  private targets: [number, number, number] | null = null;
  private readonly coins: HTMLElement;
  private readonly coinPop: HTMLElement;
  private readonly boostEl: HTMLElement;
  private readonly weaponEl: HTMLButtonElement;
  private readonly boosterEl: HTMLButtonElement;
  /** NEXUS R-1's Fly button (null: another car) */
  private flyEl: HTMLButtonElement | null = null;
  private popTimer = 0;
  private popValue = 0;

  constructor(
    parent: HTMLElement,
    actions: { pause: () => void; camera: () => void; reset: () => void; lights: () => void; weapon: () => void; boost: () => void },
  ) {
    this.root = el("div", "hud");
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-box hud-pos"><span class="label">POS</span><span class="val pos">1/1</span></div>
        <div class="hud-box hud-lap"><span class="label">LAP</span><span class="val lap">1/3</span></div>
        <div class="hud-box hud-coins"><span class="label">COINS</span><span class="val coins">0</span></div>
        <div class="hud-box hud-times">
          <div><span class="label">TIME</span> <span class="time">0:00.000</span></div>
          <div><span class="label">BEST</span> <span class="best">--:--.---</span></div>
          <div><span class="label">LAST</span> <span class="last">--:--.---</span></div>
          <div class="ghost-row"><span class="label">GHOST</span> <span class="ghost-delta"></span></div>
          <div class="target-row"><span class="label">TARGET</span> <span class="target"></span></div>
        </div>
        <div class="hud-buttons">
          <button class="icon-btn btn-lights on" title="Headlights on / off (L)" aria-label="Headlights on or off" aria-pressed="true"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M10 5c-4 0-6.5 3-6.5 7s2.5 7 6.5 7c1.4 0 2-.9 2-2V7c0-1.1-.6-2-2-2z" fill="currentColor"/><path d="M14.5 7.5h7M14.5 10.5h7M14.5 13.5h7M14.5 16.5h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
          <button class="icon-btn btn-reset" title="Reset to track (R)" aria-label="Reset to track">⟲</button>
          <button class="icon-btn btn-camera view-btn" title="Change camera view (C or V)" aria-label="Change camera view"><span class="cam-ico">🎥</span><span class="cam-txt">VIEW</span></button>
          <button class="icon-btn btn-pause" title="Pause (Esc)" aria-label="Pause">❚❚</button>
        </div>
      </div>
      <canvas class="minimap" width="220" height="220"></canvas>
      <div class="hud-center"></div>
      <div class="hud-toast"></div>
      <div class="hud-cp"><div class="cp-title"></div><div class="cp-row"><span class="cp-split"></span><span class="cp-delta"></span></div></div>
      <div class="hud-wrong">WRONG WAY</div>
      <div class="hud-drift"><div class="drift-score">0</div><div class="drift-chain"></div><div class="drift-angle"></div></div>
      <div class="hud-fps"></div>
      <div class="hud-coin-pop"></div>
      <div class="hud-boost">BOOST</div>
      <button class="hud-weapon" type="button" aria-label="Use weapon"><span class="w-icon"></span><span class="w-key"></span></button>
      <button class="hud-booster" type="button" aria-label="Booster" title="Booster: a hard push forward, ready every 15 s"><span class="w-icon">🚀</span><span class="w-key"></span></button>
      <div class="hud-speedo">
        <div class="rpm"><div class="rpm-bar"></div></div>
        <div class="speed-row"><span class="speed">0</span><span class="unit">KM/H</span></div>
        <div class="gear-row"><span class="gear">N</span><span class="assists"></span></div>
      </div>`;
    parent.appendChild(this.root);
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.speed = q(".speed");
    this.unit = q(".unit");
    this.gear = q(".gear");
    this.rpmBar = q(".rpm-bar");
    this.pos = q(".pos");
    this.lap = q(".lap");
    this.time = q(".time");
    this.best = q(".best");
    this.last = q(".last");
    this.ghostDelta = q(".ghost-delta");
    this.center = q(".hud-center");
    this.toast = q(".hud-toast");
    this.cp = q(".hud-cp");
    this.speedo = q(".hud-speedo");
    this.wrong = q(".hud-wrong");
    this.assists = q(".assists");
    this.fps = q(".hud-fps");
    this.drift = q(".hud-drift");
    this.target = q(".target");
    this.coins = q(".coins");
    this.coinPop = q(".hud-coin-pop");
    this.boostEl = q(".hud-boost");
    this.weaponEl = q(".hud-weapon") as HTMLButtonElement;
    // pointerdown: fires at once on touch, without waiting for the click.
    this.weaponEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      actions.weapon();
    });
    this.boosterEl = q(".hud-booster") as HTMLButtonElement;
    this.boosterEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      actions.boost();
    });
    this.map = this.root.querySelector(".minimap") as HTMLCanvasElement;
    this.mapCtx = this.map.getContext("2d")!;
    q(".btn-pause").addEventListener("click", actions.pause);
    q(".btn-camera").addEventListener("click", actions.camera);
    q(".btn-reset").addEventListener("click", actions.reset);
    q(".btn-lights").addEventListener("click", actions.lights);
  }

  /** Shows the weapon button (null: no weapon this race). */
  setWeapon(kind: string | null, key: string): void {
    const w = WEAPONS.find((x) => x.id === kind);
    this.weaponEl.style.display = w ? "" : "none";
    if (!w) return;
    (this.weaponEl.querySelector(".w-icon") as HTMLElement).textContent = w.icon;
    (this.weaponEl.querySelector(".w-key") as HTMLElement).textContent = key;
    this.weaponEl.title = `${w.name}: ${w.description}${key ? ` (${key})` : ""}`;
  }

  /** Key shown on the booster button (empty on touch screens). */
  setBoosterKey(key: string): void {
    (this.boosterEl.querySelector(".w-key") as HTMLElement).textContent = key;
    if (key) this.boosterEl.title = `Booster: a hard push forward, ready every 15 s (${key})`;
  }

  /** NEXUS R-1: a button to fly, next to the booster's. `hold`: pressed (true) and let go (held, the car climbs). */
  setFly(key: string, hold: (on: boolean) => void): void {
    const b = (this.flyEl = document.createElement("button"));
    b.type = "button";
    b.className = "hud-booster hud-fly";
    b.title = `Fly: press to take off, hold to climb, press again to land${key ? ` (${key})` : ""}`;
    b.setAttribute("aria-label", "Fly");
    b.innerHTML = `<span class="w-icon">🛸</span><span class="w-key">${key}</span>`;
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      hold(true);
    });
    for (const end of ["pointerup", "pointercancel"]) b.addEventListener(end, () => hold(false));
    this.boosterEl.after(b);
  }

  /** The Fly button shakes: still charging, or it can't take off here. */
  flyRefused(): void {
    if (this.flyEl) this.shake(this.flyEl);
  }

  /** The booster button shakes: still charging. */
  boosterRefused(): void {
    this.shake(this.boosterEl);
  }

  private shake(b: HTMLElement): void {
    b.classList.remove("refused");
    void b.offsetWidth;
    b.classList.add("refused");
  }

  /** The weapon button shakes: not ready yet, or nobody ahead to hit. */
  weaponRefused(): void {
    const b = this.weaponEl;
    b.classList.remove("refused");
    void b.offsetWidth;
    b.classList.add("refused");
  }

  /** Shows the headlight button lit or not. */
  setLights(on: boolean): void {
    const b = this.root.querySelector(".btn-lights") as HTMLElement;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }

  setTrack(spline: TrackSpline): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of spline.samples) {
      if (s.gap) continue;
      minX = Math.min(minX, s.pos.x);
      maxX = Math.max(maxX, s.pos.x);
      minZ = Math.min(minZ, s.pos.z);
      maxZ = Math.max(maxZ, s.pos.z);
    }
    const size = this.map.width - 24;
    const s = size / Math.max(maxX - minX, maxZ - minZ);
    this.mapXf = { s, ox: 12 + (size - (maxX - minX) * s) / 2 - minX * s, oz: 12 + (size - (maxZ - minZ) * s) / 2 + maxZ * s };
    const p = new Path2D();
    // An open road (Space) is drawn from its start to its end, without the gap.
    const n = spline.count;
    const from = spline.hasGap ? spline.onRoad(spline.startIndex - Math.round(200 / spline.spacing)) : 0;
    let pen = false;
    for (let i = 0; i < n; i++) {
      const smp = spline.samples[(from + i) % n];
      if (smp.gap) {
        pen = false;
        continue;
      }
      const [x, y] = this.toMap(smp.pos.x, smp.pos.z);
      if (!pen) p.moveTo(x, y);
      else p.lineTo(x, y);
      pen = true;
    }
    if (!spline.hasGap) p.closePath();
    // The track outline never changes: draw it once, then copy it each frame.
    const bg = document.createElement("canvas");
    bg.width = this.map.width;
    bg.height = this.map.height;
    const c = bg.getContext("2d")!;
    c.lineJoin = "round";
    c.strokeStyle = "rgba(0,0,0,0.55)";
    c.lineWidth = 9;
    c.stroke(p);
    c.strokeStyle = "rgba(240,230,210,0.9)";
    c.lineWidth = 4;
    c.stroke(p);
    // Start/finish line: a small chequered bar across the track (lap start = sample 0).
    const s0 = spline.samples[0];
    const [fx, fy] = this.toMap(s0.pos.x, s0.pos.z);
    c.save();
    c.translate(fx, fy);
    c.rotate(Math.atan2(-s0.tangent.z, s0.tangent.x));
    const sq = 4.5;
    c.fillStyle = "rgba(0,0,0,0.85)";
    c.fillRect(-sq - 1.5, -4 * sq - 1.5, 2 * sq + 3, 8 * sq + 3);
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 8; j++) {
        c.fillStyle = (i + j) % 2 === 0 ? "#fff" : "#111";
        c.fillRect(-sq + i * sq, -4 * sq + j * sq, sq, sq);
      }
    }
    c.restore();
    this.mapBg = bg;
  }

  private toMap(x: number, z: number): [number, number] {
    return [this.mapXf.ox + x * this.mapXf.s, this.mapXf.oz - z * this.mapXf.s];
  }

  /** Time-attack targets (gold, silver, bronze lap times). */
  setTargets(t: [number, number, number] | null): void {
    this.targets = t;
  }

  setScale(scale: "small" | "normal" | "large"): void {
    this.root.classList.remove("scale-small", "scale-large");
    if (scale !== "normal") this.root.classList.add(`scale-${scale}`);
  }

  countdown(n: number): void {
    this.center.textContent = n === 0 ? "GO!" : String(n);
    this.center.className = "hud-center show" + (n === 0 ? " go" : "");
    this.centerTimer = n === 0 ? 1 : 1.2;
  }

  message(text: string, seconds = 2.2): void {
    this.toast.textContent = text;
    this.toast.classList.add("show");
    this.toastTimer = seconds;
  }

  /** Checkpoint popup: split time, and the delta to the best lap's split when there is one. */
  checkpoint(index: number, total: number, split: number, delta: number | null): void {
    (this.cp.querySelector(".cp-title") as HTMLElement).textContent = `CHECKPOINT ${index + 1}/${total}`;
    (this.cp.querySelector(".cp-split") as HTMLElement).textContent = formatTime(split);
    const d = this.cp.querySelector(".cp-delta") as HTMLElement;
    d.textContent = delta === null ? "" : `${delta < 0 ? "−" : "+"}${Math.abs(delta).toFixed(2)}`;
    d.className = `cp-delta${delta === null ? "" : delta < 0 ? " ahead" : " behind"}${this.colorblind ? " cb" : ""}`;
    // Restart the animation.
    this.cp.classList.remove("show");
    void this.cp.offsetWidth;
    this.cp.classList.add("show");
    this.cpTimer = 2.5;
  }

  /** "+25" pop-up; quick pick-ups add up while it is showing. */
  coinPickup(value: number, gem: boolean): void {
    this.popValue = this.popTimer > 0 ? this.popValue + value : value;
    this.coinPop.textContent = `+${this.popValue} ¢`;
    this.coinPop.className = "hud-coin-pop";
    void this.coinPop.offsetWidth;
    this.coinPop.className = `hud-coin-pop show${gem ? " gem" : ""}`;
    this.popTimer = 1.1;
    this.coins.parentElement!.classList.remove("bump");
    void this.coins.offsetWidth;
    this.coins.parentElement!.classList.add("bump");
  }

  update(r: RaceSession, dt: number, fps: number): void {
    const v = r.player.vehicle;
    const kmh = Math.abs(v.speed) * 3.6;
    const shown = this.units === "kmh" ? kmh : kmh * 0.621371;
    setText(this.speed, String(Math.round(shown)));
    setText(this.unit, this.units === "kmh" ? "KM/H" : "MPH");
    const g = v.gear;
    setText(this.gear, g < 0 ? "R" : Math.abs(v.speed) < 0.3 && v.appliedThrottle < 0.05 ? "N" : String(g));
    const e = v.def.engine;
    const frac = Math.min(1, Math.max(0, (v.rpm - e.idleRpm * 0.5) / (e.redlineRpm - e.idleRpm * 0.5)));
    setStyle(this.rpmBar, "width", `${(frac * 100).toFixed(1)}%`);
    setVar(this.speedo, "--rpm", frac.toFixed(2));
    this.rpmBar.classList.toggle("red", v.rpm > e.redlineRpm * 0.9);
    setText(this.assists, `${v.absActive ? " ABS" : ""}${v.tcsActive ? " TCS" : ""}${r.brakeAssistActive ? " BRK" : ""}`);

    const total = r.mode === "elimination" ? r.activeCars.length + (r.player.eliminated ? 1 : 0) : r.cars.length;
    setText(this.pos, `${r.playerPosition}/${total}`);
    setStyle(this.pos.parentElement!, "display", total > 1 ? "" : "none");
    setText(this.lap, `${Math.min(r.laps, r.player.lapsDone + 1)}/${r.laps}`);
    setText(this.coins, r.pickups.collectedValue.toLocaleString());
    const boosting = v.boostTime > 0;
    this.boostEl.classList.toggle("show", boosting);
    const wp = r.weapons;
    if (wp) {
      setVar(this.weaponEl, "--charge", wp.charge.toFixed(3));
      const ready = wp.ready && !wp.busy;
      this.weaponEl.classList.toggle("ready", ready);
      this.weaponEl.classList.toggle("no-target", ready && !r.weaponTarget);
    }
    this.speedo.classList.toggle("boosting", boosting);
    setVar(this.boosterEl, "--charge", r.booster.charge.toFixed(3));
    this.boosterEl.classList.toggle("ready", r.booster.ready);
    this.boosterEl.classList.toggle("firing", boosting && !r.booster.ready);
    const fly = r.player.fly;
    if (this.flyEl && fly) {
      setVar(this.flyEl, "--charge", fly.timer.charge.toFixed(3));
      this.flyEl.classList.toggle("ready", fly.timer.ready);
      this.flyEl.classList.toggle("firing", fly.flying);
    }
    if (this.popTimer > 0) {
      this.popTimer -= dt;
      if (this.popTimer <= 0) this.coinPop.classList.remove("show");
    }
    setStyle(this.target.parentElement!, "display", this.targets ? "" : "none");
    if (this.targets) {
      const best = r.player.bestLap;
      const next = this.targets.find((t) => !best || best > t) ?? this.targets[0];
      const medal = ["GOLD", "SILVER", "BRONZE"][this.targets.indexOf(next)];
      const got = best && best <= this.targets[0];
      setText(this.target, got ? "GOLD ✓" : `${medal} ${formatTime(next)}`);
    }
    setStyle(this.drift, "display", r.mode === "drift" ? "" : "none");
    if (r.mode === "drift") {
      const d = r.drift;
      setText(this.drift.querySelector(".drift-score") as HTMLElement, (d.score + Math.round(d.chain)).toLocaleString());
      const chain = this.drift.querySelector(".drift-chain") as HTMLElement;
      if (d.active) setText(chain, `+${Math.round(d.chain).toLocaleString()}  ×${d.combo.toFixed(1)}`);
      else if (r.time - d.lastFail < 1.5) setText(chain, "LOST!");
      else if (r.time - d.lastBankTime < 1.5) setText(chain, `BANKED +${d.lastBank.toLocaleString()}`);
      else setText(chain, "");
      setClass(chain, `drift-chain${r.time - d.lastFail < 1.5 ? " lost" : ""}`);
      setText(this.drift.querySelector(".drift-angle") as HTMLElement, d.active ? `${Math.round(d.angle)}°` : "");
    }
    setText(this.time, formatTime(r.currentLapTime));
    setText(this.best, r.player.bestLap ? formatTime(r.player.bestLap) : "--:--.---");
    const last = r.player.lapTimes[r.player.lapTimes.length - 1];
    setText(this.last, last ? formatTime(last) : "--:--.---");
    this.wrong.classList.toggle("show", r.wrongWay);
    const gd = r.ghostDelta;
    setStyle(this.ghostDelta.parentElement!, "display", gd === null ? "none" : "");
    if (gd !== null) {
      setText(this.ghostDelta, `${gd < 0 ? "▲ −" : "▼ +"}${Math.abs(gd).toFixed(2)}`);
      setClass(this.ghostDelta, `ghost-delta ${gd < 0 ? "ahead" : "behind"}${this.colorblind ? " cb" : ""}`);
    }

    if (this.centerTimer > 0) {
      this.centerTimer -= dt;
      if (this.centerTimer <= 0) this.center.className = "hud-center";
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove("show");
    }
    if (this.cpTimer > 0) {
      this.cpTimer -= dt;
      if (this.cpTimer <= 0) this.cp.classList.remove("show");
    }
    setStyle(this.fps, "display", this.showFps ? "" : "none");
    if (this.showFps) setText(this.fps, `${Math.round(fps)} FPS`);

    // Minimap
    const c = this.mapCtx;
    c.clearRect(0, 0, this.map.width, this.map.height);
    if (this.mapBg) c.drawImage(this.mapBg, 0, 0);
    for (const car of r.runningCars) {
      const [x, y] = this.toMap(car.vehicle.position.x, car.vehicle.position.z);
      c.beginPath();
      c.arc(x, y, car.isPlayer ? 6 : 4.5, 0, Math.PI * 2);
      c.fillStyle = car.isPlayer ? "#f2b632" : "#e04a3a";
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = "#111";
      c.stroke();
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
