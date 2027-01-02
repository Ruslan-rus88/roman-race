import { Vector3 } from "@babylonjs/core";
import type { AudioManager } from "../audio/AudioManager";
import type { World } from "../core/World";
import { FlyEffects } from "../graphics/FlyEffects";
import { FlyDrive, type FlyRoad } from "../physics/FlyDrive";
import { FlyTimer } from "./Fly";
import type { RaceCar } from "./RaceSession";

/** What a press of the Fly key did ("blocked": a weapon holds the car, or there is no road below) */
export type FlyResult = "flying" | "landing" | "charging" | "blocked" | "none";

/** Fly, for one NEXUS R-1 in a race: the player's, or another player's as their states show it. */
export class FlyUnit {
  readonly timer = new FlyTimer();
  /** Another player's car is flying now (from its states) */
  remote = false;
  /** The key is held: climb */
  climb = false;
  private readonly fx: FlyEffects;
  private readonly hum: ReturnType<AudioManager["createNexusHum"]> | null;
  /** 0 (on its wheels) .. 1 (wheels folded away) */
  private fold = 0;
  private wasRemote = false;
  private readonly road: FlyRoad = { y: 0, slope: 0, up: new Vector3(0, 1, 0), right: new Vector3(1, 0, 0), lateral: 0, limit: 4 };

  constructor(
    private readonly car: RaceCar,
    private readonly world: World,
    private readonly audio: AudioManager,
  ) {
    this.fx = new FlyEffects(world.scene, car.pose, car.def, world.particleTexture, world.quality);
    this.hum = car.isPlayer ? audio.createNexusHum() : null;
  }

  /** Off the ground (or on its way): what lies on the road doesn't touch it */
  get flying(): boolean {
    return this.car.remote ? this.remote : this.car.vehicle.fly !== null;
  }

  /** Height over the road (m) */
  get height(): number {
    const f = this.car.vehicle.fly;
    if (f) return f.height;
    return this.car.remote && this.fold > 0 ? Math.max(0, this.car.pose.position.y - this.car.def.cogHeight - this.roadY()) : 0;
  }

  /** The key is pressed: take off, or come down again. */
  press(): FlyResult {
    const { car, timer } = this;
    const v = car.vehicle;
    if (v.fly) {
      if (v.fly.landing) return "charging";
      this.land();
      return "landing";
    }
    if (!timer.ready) return "charging";
    if (v.carried || v.stunTime > 0 || v.rollTime > 0 || this.world.spline.sample(car.state.trackIndex).gap) return "blocked";
    timer.start();
    v.fly = new FlyDrive(v, () => this.roadBelow());
    this.audio.flyUp(1);
    return "flying";
  }

  /** Comes down, still driving on (time up, the key again, or the race is over). */
  land(): void {
    this.timer.end();
    this.car.vehicle.fly?.land();
  }

  private roadY(): number {
    const s = this.world.spline.sample(this.car.state.trackIndex);
    return s.pos.y + s.right.y * this.car.state.lateral;
  }

  private roadBelow(): FlyRoad {
    const st = this.car.state;
    const s = this.world.spline.sample(st.trackIndex);
    const fwd = this.car.vehicle.node.forward;
    const r = this.road;
    r.y = this.roadY();
    r.slope = s.tangent.y * (fwd.x * s.tangent.x + fwd.z * s.tangent.z);
    r.up.set(s.up.x, s.up.y, s.up.z);
    r.right.set(s.right.x, s.right.y, s.right.z);
    r.lateral = st.lateral;
    r.limit = s.width / 2;
    return r;
  }

  /** Every physics step (the player's car). */
  step(dt: number): void {
    const v = this.car.vehicle;
    if (v.fly) {
      if (v.carried) {
        // A tornado or the black hole took it: no flying there.
        v.fly = null;
        this.timer.end();
      } else v.fly.climb = this.climb;
    }
    const now = this.timer.update(dt);
    if (now === "over") this.land();
    else if (now === "ready") this.audio.flyReady();
  }

  /** Every frame. */
  frame(dt: number): void {
    const { car } = this;
    const v = car.vehicle;
    if (this.remote && !this.wasRemote) {
      const k = 1 - Vector3.Distance(car.pose.position, this.world.camera.camera.position) / 110;
      if (k > 0.02) this.audio.flyUp(k);
    }
    this.wasRemote = this.remote;
    const target = car.remote ? (this.remote ? 1 : 0) : (v.fly?.fold ?? 0);
    this.fold += Math.max(-dt * 3, Math.min(dt * 3, target - this.fold));
    if (car.visual.nexus) car.visual.nexus.fly = this.fold;
    this.fx.update(dt, this.fold, this.height);
    this.hum?.update(v.absSpeed, v.appliedThrottle, this.fold);
  }

  /** Put back on the road, or out of the race: the flight ends at once. */
  stop(): void {
    this.car.vehicle.fly = null;
    this.timer.end();
    this.fold = 0;
    this.climb = this.remote = false;
    if (this.car.visual.nexus) this.car.visual.nexus.fly = 0;
    this.fx.clear();
  }

  /** The replay starts: nothing of it is drawn or heard. */
  hush(): void {
    this.stop();
    this.hum?.mute();
  }

  dispose(): void {
    this.hum?.stop();
    this.fx.dispose();
  }
}
