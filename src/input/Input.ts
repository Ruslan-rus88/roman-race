import { alongWidth, isRotated } from "../ui/Rotate";
import { emptyInput, type VehicleInput } from "../physics/Vehicle";
import type { SteeringMode } from "../save/SaveManager";
import { defaultBindings, type BindAction, type KeyBindings } from "./Bindings";
import { KeyboardFilter, STEER_RESPONSE, shapeAxis, type SteerResponseId } from "./Filters";

type Action = "pause" | "camera" | "reset" | "lookBack" | "lights" | "weapon" | "boost" | "fly";

/**
 * Unified input: keyboard, gamepad and touch all feed one VehicleInput.
 * Keys and touch buttons are smoothed so they feel analog; the stick is
 * shaped (dead zone + curve). Keys are remappable (see Bindings).
 */
export class Input {
  readonly state: VehicleInput = emptyInput();
  steeringMode: SteeringMode = "buttons";
  sensitivity = 1;
  vibration = true;
  lookBack = false;
  bindings: KeyBindings = defaultBindings();
  gamepadDeadzone = 0.08;
  gamepadLinearity = 1.4;
  /** While set, key presses go to this callback instead of the game (rebinding). */
  capture: ((code: string) => void) | null = null;

  private keys = new Set<string>();
  private touchSteerTarget = 0;
  private touchSlider: number | null = null;
  private touchGas = false;
  private touchBrake = false;
  private touchHandbrake = false;
  /** The Fly button is held, on the screen or on the gamepad */
  touchFly = false;
  private padFly = false;
  private tiltSteer = 0;
  private tiltCenter: number | null = null;
  private readonly keyboard = new KeyboardFilter();
  private readonly touchButtons = new KeyboardFilter();
  private listeners = new Map<Action, (() => void)[]>();
  private gamepadPrev: boolean[] = [];
  usingGamepad = false;
  usingTouch = false;
  private touchRoot: HTMLElement | null = null;

  constructor() {
    window.addEventListener("keydown", (e) => {
      if (this.capture) {
        e.preventDefault();
        e.stopPropagation();
        const fn = this.capture;
        this.capture = null;
        fn(e.code);
        return;
      }
      if (e.repeat) return;
      // Don't steal keys from form fields (settings sliders, file input).
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      this.keys.add(e.code);
      if (this.is("pause", e.code)) this.emit("pause");
      if (this.is("camera", e.code)) this.emit("camera");
      if (this.is("reset", e.code)) this.emit("reset");
      if (this.is("lights", e.code)) this.emit("lights");
      if (this.is("weapon", e.code)) this.emit("weapon");
      if (this.is("boost", e.code)) this.emit("boost");
      if (this.is("fly", e.code)) this.emit("fly");
      if (this.isDrivingKey(e.code)) e.preventDefault();
      this.usingGamepad = false;
    }, true);
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
    window.addEventListener("deviceorientation", (e) => this.onOrientation(e));
  }

  set steerResponse(id: SteerResponseId) {
    const r = STEER_RESPONSE[id] ?? STEER_RESPONSE.normal;
    this.keyboard.response = r;
    this.touchButtons.response = r;
  }

  private is(action: BindAction, code: string): boolean {
    return this.bindings[action]?.includes(code) ?? false;
  }

  /** NEXUS R-1: Fly is held (climbs) */
  get flyHeld(): boolean {
    return this.touchFly || this.padFly || this.held("fly");
  }

  private held(action: BindAction): boolean {
    for (const c of this.bindings[action] ?? []) if (this.keys.has(c)) return true;
    return false;
  }

  private isDrivingKey(code: string): boolean {
    return (["accelerate", "brake", "left", "right", "handbrake", "shiftUp", "shiftDown", "lookBack"] as BindAction[]).some((a) => this.is(a, code)) || code.startsWith("Arrow") || code === "Space";
  }

  /** True when the steering comes from an analog source (stick, tilt, slider). */
  get analogSteering(): boolean {
    return this.usingGamepad || (this.usingTouch && this.steeringMode !== "buttons");
  }

  on(action: Action, fn: () => void): void {
    const list = this.listeners.get(action) ?? [];
    list.push(fn);
    this.listeners.set(action, list);
  }

  private emit(action: Action): void {
    for (const fn of this.listeners.get(action) ?? []) fn();
  }

  /** iOS needs a permission prompt from a user gesture before tilt works. */
  async requestTiltPermission(): Promise<boolean> {
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE?.requestPermission === "function") {
      try {
        return (await DOE.requestPermission()) === "granted";
      } catch {
        return false;
      }
    }
    return true;
  }

  recenterTilt(): void {
    this.tiltCenter = null;
  }

  private onOrientation(e: DeviceOrientationEvent): void {
    if (e.beta === null || e.gamma === null) return;
    // The game turned on an upright phone (Rotate.ts) is held as landscape-primary.
    const angle = isRotated() ? 90 : ((screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number);
    // In landscape the "steering wheel" rotation of the phone is the beta angle.
    let raw = angle === 90 ? e.beta : angle === 270 || angle === -90 ? -e.beta : e.gamma;
    if (this.tiltCenter === null) this.tiltCenter = raw;
    raw -= this.tiltCenter;
    this.tiltSteer = shapeAxis(raw / 28, 0.04, 1.2, this.sensitivity);
  }

  /** Builds the on-screen touch controls inside `parent`. */
  createTouchControls(parent: HTMLElement): void {
    const root = document.createElement("div");
    root.className = "touch-controls";
    root.innerHTML = `
      <div class="touch-steer">
        <div class="steer-btn" data-dir="-1" aria-label="Steer left">◀</div>
        <div class="steer-btn" data-dir="1" aria-label="Steer right">▶</div>
        <div class="steer-slider"><div class="steer-knob"></div></div>
        <div class="tilt-hint">Tilt to steer</div>
      </div>
      <div class="touch-pedals">
        <div class="pedal hb" aria-label="Handbrake">HB</div>
        <div class="pedal brake" aria-label="Brake">BRAKE</div>
        <div class="pedal gas" aria-label="Accelerate">GAS</div>
      </div>`;
    parent.appendChild(root);
    this.touchRoot = root;

    const hold = (el: Element, set: (on: boolean) => void) => {
      el.addEventListener("pointerdown", (e) => {
        (e as PointerEvent).preventDefault();
        (el as HTMLElement).setPointerCapture((e as PointerEvent).pointerId);
        el.classList.add("on");
        set(true);
        this.usingTouch = true;
        this.buzz(8);
      });
      const off = () => {
        el.classList.remove("on");
        set(false);
      };
      el.addEventListener("pointerup", off);
      el.addEventListener("pointercancel", off);
      el.addEventListener("lostpointercapture", off);
    };
    hold(root.querySelector(".gas")!, (on) => (this.touchGas = on));
    hold(root.querySelector(".brake")!, (on) => (this.touchBrake = on));
    hold(root.querySelector(".hb")!, (on) => (this.touchHandbrake = on));

    // Steering buttons: track which button each finger is on (slide between them).
    const steerZone = root.querySelector(".touch-steer") as HTMLElement;
    const btns = [...root.querySelectorAll<HTMLElement>(".steer-btn")];
    const active = new Map<number, number>();
    const update = () => {
      let s = 0;
      for (const d of active.values()) s += d;
      this.touchSteerTarget = Math.max(-1, Math.min(1, s));
      btns.forEach((b) => b.classList.toggle("on", [...active.values()].includes(Number(b.dataset.dir))));
    };
    const slider = root.querySelector(".steer-slider") as HTMLElement;
    const knob = root.querySelector(".steer-knob") as HTMLElement;
    const pointerSteer = (e: PointerEvent) => {
      if (this.steeringMode === "slider") {
        const v = alongWidth(slider, e) * 2 - 1;
        this.touchSlider = shapeAxis(v * 1.15, 0.03, 1.2, this.sensitivity);
        knob.style.transform = `translateX(${Math.max(-1, Math.min(1, v)) * (slider.offsetWidth / 2 - 28)}px)`;
        return;
      }
      if (this.steeringMode !== "buttons") return;
      active.set(e.pointerId, alongWidth(steerZone, e) < 0.5 ? -1 : 1);
      update();
    };
    steerZone.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      steerZone.setPointerCapture(e.pointerId);
      this.usingTouch = true;
      pointerSteer(e);
    });
    steerZone.addEventListener("pointermove", (e) => {
      if (steerZone.hasPointerCapture(e.pointerId)) pointerSteer(e);
    });
    const release = (e: PointerEvent) => {
      active.delete(e.pointerId);
      update();
      if (this.steeringMode === "slider") {
        this.touchSlider = null;
        knob.style.transform = "translateX(0)";
      }
    };
    steerZone.addEventListener("pointerup", release);
    steerZone.addEventListener("pointercancel", release);
    this.applySteeringMode();
  }

  applySteeringMode(): void {
    if (!this.touchRoot) return;
    this.touchRoot.dataset.mode = this.steeringMode;
    if (this.steeringMode === "tilt") this.recenterTilt();
  }

  setTouchVisible(on: boolean): void {
    if (this.touchRoot) this.touchRoot.style.display = on ? "" : "none";
  }

  buzz(ms: number | number[]): void {
    if (this.vibration && "vibrate" in navigator) {
      try {
        navigator.vibrate(ms);
      } catch {
        /* not supported */
      }
    }
  }

  rumble(strength: number, ms = 120): void {
    if (!this.vibration) return;
    const pad = navigator.getGamepads?.().find((p) => p);
    const act = (pad as Gamepad & { vibrationActuator?: { playEffect: (t: string, o: object) => Promise<unknown> } })?.vibrationActuator;
    act?.playEffect("dual-rumble", { duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength * 0.6) }).catch(() => undefined);
    if (this.usingTouch) this.buzz(Math.round(ms * Math.min(1, strength)));
  }

  /** Call every frame. */
  update(dt: number): VehicleInput {
    // Keyboard (smoothed; sensitivity scales how far the keys turn the wheel)
    const kb = this.keyboard.update(dt, this.held("left"), this.held("right"), this.held("accelerate"), this.held("brake"));
    let steer = kb.steer * this.sensitivity;
    let throttle = kb.throttle;
    let brake = kb.brake;
    let handbrake = this.held("handbrake");
    let shiftUp = this.held("shiftUp");
    let shiftDown = this.held("shiftDown");
    this.lookBack = this.held("lookBack");

    // Touch
    if (this.usingTouch) {
      if (this.steeringMode === "tilt") steer = this.tiltSteer;
      else if (this.steeringMode === "slider" && this.touchSlider !== null) steer = this.touchSlider;
      else if (this.steeringMode === "buttons") {
        const t = this.touchButtons.update(dt, this.touchSteerTarget < 0, this.touchSteerTarget > 0, false, false);
        if (t.steer !== 0 || this.touchSteerTarget !== 0) steer = t.steer * this.sensitivity;
      }
      if (this.touchGas) throttle = 1;
      if (this.touchBrake) brake = 1;
      if (this.touchHandbrake) handbrake = true;
    }

    // Gamepad (standard mapping)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || pad.mapping !== "standard") continue;
      const b = pad.buttons;
      const axis = shapeAxis(pad.axes[0] ?? 0, this.gamepadDeadzone, this.gamepadLinearity, this.sensitivity);
      const rt = b[7]?.value ?? 0;
      const lt = b[6]?.value ?? 0;
      // Right stick up/down as an alternative to the triggers.
      const rsy = pad.axes[3] ?? 0;
      const any = Math.abs(axis) > 0 || rt > 0.05 || lt > 0.05 || Math.abs(rsy) > 0.3 || b.some((x) => x.pressed);
      if (any) this.usingGamepad = true;
      if (!this.usingGamepad) continue;
      steer = axis;
      throttle = Math.max(throttle, rt, rsy < -0.15 ? (-rsy - 0.15) / 0.85 : 0);
      brake = Math.max(brake, lt, rsy > 0.15 ? (rsy - 0.15) / 0.85 : 0);
      handbrake = handbrake || !!b[0]?.pressed || !!b[2]?.pressed;
      shiftUp = shiftUp || !!b[5]?.pressed;
      shiftDown = shiftDown || !!b[4]?.pressed;
      this.lookBack = this.lookBack || !!b[1]?.pressed;
      const edge = (i: number) => !!b[i]?.pressed && !this.gamepadPrev[i];
      if (edge(9)) this.emit("pause");
      if (edge(3)) this.emit("camera");
      if (edge(8)) this.emit("reset");
      if (edge(12)) this.emit("lights"); // d-pad up
      if (edge(13)) this.emit("weapon"); // d-pad down
      if (edge(15) || edge(11)) this.emit("boost"); // d-pad right, right stick click
      this.padFly = !!b[14]?.pressed;
      if (edge(14)) this.emit("fly"); // d-pad left
      this.gamepadPrev = b.map((x) => x.pressed);
      break;
    }

    const s = this.state;
    s.steer = Math.max(-1, Math.min(1, steer));
    s.throttle = throttle;
    s.brake = brake;
    s.handbrake = handbrake;
    s.shiftUp = shiftUp;
    s.shiftDown = shiftDown;
    return s;
  }

  reset(): void {
    this.keyboard.reset();
    this.touchButtons.reset();
  }
}
