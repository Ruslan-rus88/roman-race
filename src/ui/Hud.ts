import type { RaceSession } from "../game/RaceSession";
import type { TrackSpline } from "../tracks/TrackSpline";
import { formatTime, el } from "./dom";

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
  private mapPath: Path2D | null = null;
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
  private popTimer = 0;
  private popValue = 0;

  constructor(
    parent: HTMLElement,
    actions: { pause: () => void; camera: () => void; reset: () => void },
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
    this.map = this.root.querySelector(".minimap") as HTMLCanvasElement;
    this.mapCtx = this.map.getContext("2d")!;
    q(".btn-pause").addEventListener("click", actions.pause);
    q(".btn-camera").addEventListener("click", actions.camera);
    q(".btn-reset").addEventListener("click", actions.reset);
  }

  setTrack(spline: TrackSpline): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of spline.samples) {
      minX = Math.min(minX, s.pos.x);
      maxX = Math.max(maxX, s.pos.x);
      minZ = Math.min(minZ, s.pos.z);
      maxZ = Math.max(maxZ, s.pos.z);
    }
    const size = this.map.width - 24;
    const s = size / Math.max(maxX - minX, maxZ - minZ);
    this.mapXf = { s, ox: 12 + (size - (maxX - minX) * s) / 2 - minX * s, oz: 12 + (size - (maxZ - minZ) * s) / 2 + maxZ * s };
    const p = new Path2D();
    spline.samples.forEach((smp, i) => {
      const [x, y] = this.toMap(smp.pos.x, smp.pos.z);
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    });
    p.closePath();
    this.mapPath = p;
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
    this.speed.textContent = String(Math.round(shown));
    this.unit.textContent = this.units === "kmh" ? "KM/H" : "MPH";
    const g = v.gear;
    this.gear.textContent = g < 0 ? "R" : Math.abs(v.speed) < 0.3 && v.appliedThrottle < 0.05 ? "N" : String(g);
    const e = v.def.engine;
    const frac = Math.min(1, Math.max(0, (v.rpm - e.idleRpm * 0.5) / (e.redlineRpm - e.idleRpm * 0.5)));
    this.rpmBar.style.width = `${frac * 100}%`;
    this.speedo.style.setProperty("--rpm", frac.toFixed(3));
    this.rpmBar.classList.toggle("red", v.rpm > e.redlineRpm * 0.9);
    this.assists.textContent = `${v.absActive ? " ABS" : ""}${v.tcsActive ? " TCS" : ""}${r.brakeAssistActive ? " BRK" : ""}`;

    const total = r.mode === "elimination" ? r.activeCars.length + (r.player.eliminated ? 1 : 0) : r.cars.length;
    this.pos.textContent = `${r.playerPosition}/${total}`;
    this.pos.parentElement!.style.display = total > 1 ? "" : "none";
    this.lap.textContent = `${Math.min(r.laps, r.player.lapsDone + 1)}/${r.laps}`;
    this.coins.textContent = r.pickups.collectedValue.toLocaleString();
    const boosting = v.boostTime > 0;
    this.boostEl.classList.toggle("show", boosting);
    this.speedo.classList.toggle("boosting", boosting);
    if (this.popTimer > 0) {
      this.popTimer -= dt;
      if (this.popTimer <= 0) this.coinPop.classList.remove("show");
    }
    this.target.parentElement!.style.display = this.targets ? "" : "none";
    if (this.targets) {
      const best = r.player.bestLap;
      const next = this.targets.find((t) => !best || best > t) ?? this.targets[0];
      const medal = ["GOLD", "SILVER", "BRONZE"][this.targets.indexOf(next)];
      const got = best && best <= this.targets[0];
      this.target.textContent = got ? "GOLD ✓" : `${medal} ${formatTime(next)}`;
    }
    this.drift.style.display = r.mode === "drift" ? "" : "none";
    if (r.mode === "drift") {
      const d = r.drift;
      (this.drift.querySelector(".drift-score") as HTMLElement).textContent = (d.score + Math.round(d.chain)).toLocaleString();
      const chain = this.drift.querySelector(".drift-chain") as HTMLElement;
      if (d.active) chain.textContent = `+${Math.round(d.chain).toLocaleString()}  ×${d.combo.toFixed(1)}`;
      else if (r.time - d.lastFail < 1.5) chain.textContent = "LOST!";
      else if (r.time - d.lastBankTime < 1.5) chain.textContent = `BANKED +${d.lastBank.toLocaleString()}`;
      else chain.textContent = "";
      chain.className = `drift-chain${r.time - d.lastFail < 1.5 ? " lost" : ""}`;
      (this.drift.querySelector(".drift-angle") as HTMLElement).textContent = d.active ? `${Math.round(d.angle)}°` : "";
    }
    this.time.textContent = formatTime(r.currentLapTime);
    this.best.textContent = r.player.bestLap ? formatTime(r.player.bestLap) : "--:--.---";
    const last = r.player.lapTimes[r.player.lapTimes.length - 1];
    this.last.textContent = last ? formatTime(last) : "--:--.---";
    this.wrong.classList.toggle("show", r.wrongWay);
    const gd = r.ghostDelta;
    this.ghostDelta.parentElement!.style.display = gd === null ? "none" : "";
    if (gd !== null) {
      this.ghostDelta.textContent = `${gd < 0 ? "▲ −" : "▼ +"}${Math.abs(gd).toFixed(2)}`;
      this.ghostDelta.className = `ghost-delta ${gd < 0 ? "ahead" : "behind"}${this.colorblind ? " cb" : ""}`;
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
    this.fps.style.display = this.showFps ? "" : "none";
    if (this.showFps) this.fps.textContent = `${Math.round(fps)} FPS`;

    // Minimap
    const c = this.mapCtx;
    c.clearRect(0, 0, this.map.width, this.map.height);
    if (this.mapPath) {
      c.lineJoin = "round";
      c.strokeStyle = "rgba(0,0,0,0.55)";
      c.lineWidth = 9;
      c.stroke(this.mapPath);
      c.strokeStyle = "rgba(240,230,210,0.9)";
      c.lineWidth = 4;
      c.stroke(this.mapPath);
    }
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
