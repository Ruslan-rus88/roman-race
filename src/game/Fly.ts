/** NEXUS R-1's Fly: how it plays. Its forces are in FlyDrive.ts, the car and the race in FlyUnit.ts. */
export const FLY = {
  /** Longest flight, and the time to recharge once the car comes down (s) */
  time: 6,
  recharge: 12,
  /** Height over the road: where it settles, and the most it can climb to while the key is held (m) */
  cruise: 2.7,
  maxHeight: 5,
  /** Climb and sink speed (m/s) */
  climb: 3.2,
  sink: 3.4,
  /** Hardest push of the motor and the brakes (m/s²) */
  accel: 13,
  brake: 15,
  /** Steering: most turn rate (rad/s) and least sideways grip (m/s²; with the speed it grows like the tyres') */
  yaw: 1.05,
  grip: 17,
  /** Room kept to the edge of the road, in the air and when it lands (m from the middle of the car): inside the barriers and the posts of the gates */
  edge: 1.1,
  landEdge: 1.7,
  /** Room kept under a roof or a bridge (m) */
  headroom: 1.3,
  /** Longest wait above another car before it comes down anyway (s) */
  landWait: 2.5,
} as const;

/** The time in the air and the recharging, like the Booster's. */
export class FlyTimer {
  /** Seconds of flight left (0: not flying) */
  left = 0;
  /** Seconds until it can fly again (counts once the flight is over) */
  wait = 0;

  get ready(): boolean {
    return this.left <= 0 && this.wait <= 0;
  }

  /** 0..1 for its button: how much of the flight is left, or how far it has recharged */
  get charge(): number {
    return this.left > 0 ? this.left / FLY.time : 1 - this.wait / FLY.recharge;
  }

  /** Takes off: false when it isn't ready yet. */
  start(): boolean {
    if (!this.ready) return false;
    this.left = FLY.time;
    return true;
  }

  /** The flight is over (early). */
  end(): void {
    if (this.left <= 0) return;
    this.left = 0;
    this.wait = FLY.recharge;
  }

  /** "over": the time has just run out; "ready": it has just recharged. */
  update(dt: number): "over" | "ready" | null {
    if (this.left > 0) {
      if (this.left > dt) {
        this.left -= dt;
        return null;
      }
      this.end();
      return "over";
    }
    if (this.wait <= 0) return null;
    this.wait = Math.max(0, this.wait - dt);
    return this.wait > 0 ? null : "ready";
  }
}
