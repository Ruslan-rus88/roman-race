import { Vector3 } from "@babylonjs/core";
import type { Vehicle, VehicleInput } from "../physics/Vehicle";
import { emptyInput } from "../physics/Vehicle";
import { CORNER_GRIP } from "../physics/Tire";
import type { RacingLine } from "./RacingLine";
import type { DifficultyDef } from "../game/Difficulty";
import type { TrackSpline } from "../tracks/TrackSpline";

export interface AIPersonality {
  name: string;
  /** Personal pace offset (e.g. 0.98 .. 1.02) */
  skill: number;
  aggression: number;
  /** Preferred lateral offset from the racing line (m) */
  lineBias: number;
}

export interface RaceCarState {
  vehicle: Vehicle;
  /** Total progress in meters (laps * length + distance) */
  progress: number;
  trackIndex: number;
  lateral: number;
}

const tmp = new Vector3();

/**
 * AI driver:
 * - Steering: pure pursuit toward a look-ahead point on the racing line.
 * - Speed: follows the racing-line speed profile scaled by difficulty pace,
 *   brakes when faster than the target, throttle otherwise.
 * - Traffic: shifts sideways to pass a slower car ahead, lifts if blocked.
 */
export class AIDriver {
  readonly input: VehicleInput = emptyInput();
  private sideOffset = 0;
  private mistakeTimer = 0;
  /** Temporary lateral error (m) from a driver mistake */
  private mistakeOffset = 0;
  /** >1 while the driver brakes too late */
  private lateBrake = 1;
  private stuckTime = 0;
  /** Cross-track error of the previous step (null after a reset) */
  private prevErr: number | null = null;
  /** Filtered rate of change of the cross-track error (m/s) */
  private errRate = 0;
  /** Extra pace factor set by the race (rubber banding) */
  catchUp = 1;

  constructor(
    readonly me: RaceCarState,
    readonly line: RacingLine,
    readonly spline: TrackSpline,
    readonly diff: DifficultyDef,
    readonly persona: AIPersonality,
  ) {}

  /** Held still on purpose (a weapon hit): not stuck. */
  clearStuck(): void {
    this.stuckTime = 0;
  }

  /** Returns true when the car seems stuck and should be reset to the track. */
  update(dt: number, others: RaceCarState[]): boolean {
    const v = this.me.vehicle;
    const n = this.line.points.length;
    const speed = Math.max(0, v.speed);
    const idx = this.me.trackIndex;

    // ---- How straight is the road ahead? (1 = straight, 0 = a real corner)
    // Overtaking moves the car off the racing line, which is only safe where
    // the line is nearly straight; in corners a driver follows instead.
    const horizon = Math.round((40 + speed * 1.2) / this.spline.spacing);
    let rMin = Infinity;
    for (let k = 0; k <= horizon; k += 2) rMin = Math.min(rMin, this.line.radius[(idx + k) % n]);
    const straight = Math.max(0, Math.min(1, (rMin - 90) / 160));

    // ---- Traffic: the car just ahead, and cars alongside
    let blocker: RaceCarState | null = null;
    let blockerGap = Infinity;
    let avoid = 0;
    const len = this.spline.length;
    for (const o of others) {
      if (o === this.me) continue;
      const gap = this.spline.delta(this.me.progress % len, o.progress % len);
      const dLat = o.lateral - this.me.lateral;
      if (gap > 0 && gap < 22 && Math.abs(dLat) < 2.6 && gap < blockerGap) {
        blocker = o;
        blockerGap = gap;
      }
      // Side by side: keep a car's width of space instead of squeezing.
      if (Math.abs(gap) < 5.5 && Math.abs(dLat) < 2.7) avoid -= Math.sign(dLat || 1) * (2.7 - Math.abs(dLat));
    }
    const room = this.spline.sample(idx).width / 2 - 1.4;
    // Where the car may go over the next stretch: the road, less anything
    // lying on it (Forest: a fallen tree) between here and there.
    const [passLo, passHi] = this.line.hasBlocks ? this.line.bandAhead(idx, Math.round((12 + speed * 0.9) / this.spline.spacing)) : [-room, room];
    let targetSide = this.persona.lineBias;
    const lineHere = this.line.offsets[idx];
    const passing = Math.abs(this.sideOffset - this.persona.lineBias) > 1;
    if (blocker && (straight > 0.5 || (passing && blockerGap < 6))) {
      // Pass on the side with more room (or finish a pass already under way).
      const passLeft = blocker.lateral > 0;
      const desired = passLeft ? blocker.lateral - 3.2 : blocker.lateral + 3.2;
      targetSide = Math.max(passLo, Math.min(passHi, desired)) - lineHere;
    }
    targetSide = Math.max(passLo, Math.min(passHi, lineHere + targetSide + avoid)) - lineHere;
    this.sideOffset += Math.max(-dt * 2.2, Math.min(dt * 2.2, targetSide - this.sideOffset));

    // ---- Mistakes: now and then drift off the line or brake late, like a human
    this.mistakeTimer -= dt;
    if (this.mistakeTimer <= 0) {
      this.mistakeTimer = 2 + Math.random() * 3;
      const err = Math.random() < this.diff.aiMistakes;
      // Smaller errors in corners, where running wide quickly ends on the grass.
      this.mistakeOffset = err ? (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 1.5 * (0.3 + 0.7 * straight)) : 0;
      this.lateBrake = err && Math.random() < 0.4 ? 1.04 : 1;
    }
    this.mistakeOffset *= 1 - dt * 0.6;
    this.lateBrake += (1 - this.lateBrake) * dt * 0.5;

    // ---- Steering: pure pursuit
    const lookDist = 7 + speed * 0.55;
    const ahead = (idx + Math.round(lookDist / this.spline.spacing)) % n;
    const p = this.line.pointAt(ahead);
    const s = this.spline.sample(ahead);
    // Keep the aim point on the asphalt even with a mistake on top.
    const aimRoom = s.width / 2 - 1.3;
    // ... and never past a block before the aim point (cutting back in too early).
    const [aimLo, aimHi] = this.line.hasBlocks ? this.line.bandAhead(idx, (ahead - idx + n) % n) : [-aimRoom, aimRoom];
    const side = Math.max(Math.max(-aimRoom, aimLo), Math.min(Math.min(aimRoom, aimHi), this.line.offsets[ahead] + this.sideOffset + this.mistakeOffset)) - this.line.offsets[ahead];
    tmp.set(p.x + s.right.x * side, p.y, p.z + s.right.z * side);
    const node = v.node;
    const inv = node.getWorldMatrix().clone().invert();
    const local = Vector3.TransformCoordinates(tmp, inv);
    const angle = Math.atan2(local.x, Math.max(0.1, local.z));
    const L = v.def.wheelbase;
    const ld = Math.max(4, Math.hypot(local.x, local.z));
    let steerAngle = Math.atan((2 * L * Math.sin(angle)) / ld);
    // Cross-track correction: the long look-ahead alone is slow to pull the
    // car back when it runs wide. A PD controller on the distance to the line;
    // the damping (rate) term stops the car swinging across the road.
    // Lateral dynamics are y'' ≈ v²/L · δ, so the gains scale with speed.
    const intended = this.line.offsets[idx] + side;
    const crossErr = Math.max(-4, Math.min(4, intended - this.me.lateral));
    const errRate = this.prevErr === null ? 0 : (crossErr - this.prevErr) / dt;
    this.prevErr = crossErr;
    this.errRate += (Math.max(-15, Math.min(15, errRate)) - this.errRate) * Math.min(1, dt * 20);
    const kp = 0.8 / (speed + 6);
    const kd = (1.6 * Math.sqrt(kp * L)) / Math.max(5, speed);
    steerAngle += kp * crossErr + kd * this.errRate;
    // Counter-steer when the rear steps out. In a big slide, steer into it
    // (front wheels toward the direction of travel) and let the line wait.
    const slide = Math.abs(v.bodySlip);
    const recover = Math.max(0, Math.min(1, (slide - 0.1) / 0.12));
    steerAngle = steerAngle * (1 - 0.6 * recover) + v.bodySlip * (0.6 + 0.5 * recover);
    // Never ask the front tires for more than they can give: beyond the
    // kinematic angle for the grip limit plus the peak slip angle the front
    // just scrubs (understeer) and the car stops turning.
    // Extra lock is allowed only for counter-steering (toward the slide).
    const maxAngle = (L * v.def.tires.mu * CORNER_GRIP * 9.81) / Math.max(1, speed * speed) + 0.09;
    const slideRoom = Math.abs(v.bodySlip);
    steerAngle = Math.max(-maxAngle - (v.bodySlip < 0 ? slideRoom : 0), Math.min(maxAngle + (v.bodySlip > 0 ? slideRoom : 0), steerAngle));

    this.input.steer = v.inputForSteerAngle(steerAngle);

    // ---- Speed control
    const pace = this.diff.aiPace * this.persona.skill * this.catchUp;
    const brakeLead = Math.round((speed * 0.35) / this.spline.spacing);
    let target = Infinity;
    for (let k = 0; k <= brakeLead + 2; k++) target = Math.min(target, this.line.speedAt(idx + k));
    target *= pace * this.lateBrake;
    if (blocker && blockerGap < 10 && Math.abs(blocker.lateral - this.me.lateral) < 1.8) {
      target = Math.min(target, Math.max(0, blocker.vehicle.speed) * (1 - 0.15 * (1 - this.persona.aggression)));
    }
    // Away from the intended line (pushed wide, or passing) -> the corner is tighter, slow down.
    const offLine = Math.abs(this.me.lateral - intended);
    // In a corner a few meters off the line already means a much tighter radius.
    target *= 1 - Math.min(0.18, Math.max(0, offLine - 0.8) * (0.02 + 0.04 * (1 - straight)));

    // On the grass there is much less grip: slow down to rejoin safely.
    const offTrack = Math.abs(this.me.lateral) > this.spline.sample(idx).width / 2 + 0.5;
    if (offTrack) target *= 0.75;

    const err = target - speed;
    if (err > 0) {
      this.input.throttle = Math.min(1, err * 0.5 + 0.35);
      this.input.brake = 0;
    } else {
      this.input.throttle = 0;
      // Friction circle: hard cornering leaves less grip for braking (trail braking).
      const latUse = (speed * speed) / Math.max(1, this.line.radius[idx]) / (v.def.tires.mu * CORNER_GRIP * 9.81);
      this.input.brake = Math.min(1, -err * 0.25) * Math.max(0.3, Math.min(1, 1.25 - latUse)) * (1 - recover);
    }
    // Feed the throttle in progressively when the car slides (avoids power oversteer).
    if (slide > 0.05) this.input.throttle *= Math.max(0.15, 1 - (slide - 0.05) / 0.12);
    // Off the asphalt: less throttle, the grass has little grip.
    if (offTrack) this.input.throttle *= 0.6;
    this.input.handbrake = false;

    // ---- Stuck detection
    if (speed < 1.5 && this.input.throttle > 0.3) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt);
    if (this.stuckTime > 3.5) {
      this.stuckTime = 0;
      return true;
    }
    return false;
  }
}

export const AI_NAMES = ["Marcus", "Livia", "Cassius", "Octavia", "Titus", "Aurelia", "Brutus", "Valeria", "Severus", "Flavia", "Decimus", "Julia"];
