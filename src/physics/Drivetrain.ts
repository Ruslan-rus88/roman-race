/**
 * Engine + gearbox + final drive.
 *
 * Engine torque comes from a torque curve (rpm -> Nm), is multiplied by the
 * gear ratio, final drive and efficiency, and delivered to the driven wheels.
 * Engine rpm follows the wheel speed through the gearing, with a slipping
 * clutch at launch and a "flare" when the driven wheels spin.
 */

export interface EngineSpec {
  idleRpm: number;
  redlineRpm: number;
  /** [rpm, torque Nm] points, sorted by rpm */
  torqueCurve: [number, number][];
  /** Engine braking torque at redline (Nm, positive number) */
  engineBrakeNm: number;
  /** Electric motor: full torque from standstill, no clutch slip */
  electric?: boolean;
}

export interface GearboxSpec {
  ratios: number[];
  reverse: number;
  finalDrive: number;
  /** Time without drive while shifting (s) */
  shiftTime: number;
  /** Mechanical efficiency 0..1 */
  efficiency: number;
}

export function torqueAt(spec: EngineSpec, rpm: number): number {
  const c = spec.torqueCurve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let k = 1; k < c.length; k++) {
    if (rpm <= c[k][0]) {
      const [r0, t0] = c[k - 1];
      const [r1, t1] = c[k];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return c[c.length - 1][1];
}

/** Peak power in kW, useful for car stat cards. */
export function peakPowerKw(spec: EngineSpec): number {
  let best = 0;
  for (let rpm = spec.idleRpm; rpm <= spec.redlineRpm; rpm += 50) {
    best = Math.max(best, (torqueAt(spec, rpm) * rpm * 2 * Math.PI) / 60 / 1000);
  }
  return best;
}

const RAD_S_TO_RPM = 60 / (2 * Math.PI);

export class Drivetrain {
  /** -1 = reverse, 1..n = forward gears */
  gear = 1;
  rpm: number;
  shiftTimer = 0;
  automatic = true;
  limiterCut = false;

  constructor(
    public engine: EngineSpec,
    public gearbox: GearboxSpec,
  ) {
    this.rpm = engine.idleRpm;
  }

  get gearCount(): number {
    return this.gearbox.ratios.length;
  }

  ratio(gear = this.gear): number {
    if (gear < 0) return -this.gearbox.reverse;
    return this.gearbox.ratios[gear - 1] ?? this.gearbox.ratios[0];
  }

  shiftUp(): void {
    if (this.gear === -1) this.gear = 1;
    else if (this.gear < this.gearCount) this.gear++;
    else return;
    this.shiftTimer = this.gearbox.shiftTime;
  }

  shiftDown(): void {
    if (this.gear > 1) {
      this.gear--;
      this.shiftTimer = this.gearbox.shiftTime;
    }
  }

  setReverse(on: boolean): void {
    if (on && this.gear !== -1) {
      this.gear = -1;
      this.shiftTimer = this.gearbox.shiftTime;
    } else if (!on && this.gear === -1) {
      this.gear = 1;
      this.shiftTimer = this.gearbox.shiftTime;
    }
  }

  /**
   * Advances the engine one step.
   * @param wheelOmega average angular speed of the driven wheels if they rolled freely (rad/s)
   * @param throttle 0..1
   * @param spin how much the driven wheels are spinning (0 = gripping)
   * @returns total drive torque at the driven wheels (Nm, signed in the car's forward direction)
   */
  update(dt: number, wheelOmega: number, throttle: number, spin: number): number {
    const e = this.engine;
    const gb = this.gearbox;
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    const totalRatio = this.ratio() * gb.finalDrive;
    const wheelRpm = Math.abs(wheelOmega * totalRatio * RAD_S_TO_RPM);

    // Slipping clutch at low speed: the engine can rev above the wheel speed.
    const launchRpm = e.idleRpm + throttle * (e.redlineRpm * 0.55 - e.idleRpm);
    let target = Math.max(wheelRpm, !e.electric && (this.gear === 1 || this.gear === -1) ? launchRpm : e.idleRpm);
    // Wheelspin lets the engine flare up.
    if (spin > 0) target = Math.max(target, wheelRpm * (1 + Math.min(0.35, spin * 0.5)));
    if (this.shiftTimer > 0) target = Math.max(e.idleRpm, wheelRpm);
    target = Math.min(target, e.redlineRpm * 1.02);
    // Engine inertia smoothing.
    const k = Math.min(1, dt * 18);
    this.rpm += (target - this.rpm) * k;

    if (this.automatic && this.shiftTimer <= 0 && this.gear > 0) this.autoShift(wheelOmega);

    if (this.shiftTimer > 0) return 0;

    // Rev limiter: cut fuel above the redline.
    if (this.rpm >= e.redlineRpm) this.limiterCut = true;
    else if (this.rpm < e.redlineRpm - 250) this.limiterCut = false;

    let engineTorque: number;
    if (throttle > 0.02 && !this.limiterCut) {
      engineTorque = torqueAt(e, this.rpm) * throttle;
    } else {
      engineTorque = -e.engineBrakeNm * (this.rpm / e.redlineRpm) * (1 - throttle);
      // No engine braking against a wheel that is nearly stopped.
      if (Math.abs(wheelOmega) < 1) engineTorque = 0;
      else engineTorque *= Math.sign(wheelOmega) * Math.sign(totalRatio);
    }
    return engineTorque * totalRatio * gb.efficiency;
  }

  private autoShift(wheelOmega: number): void {
    const e = this.engine;
    const up = e.redlineRpm * 0.94;
    if (this.rpm > up && this.gear < this.gearCount) {
      this.shiftUp();
      return;
    }
    if (this.gear > 1) {
      // Downshift if the lower gear would still be safely below the redline.
      const lowerRpm = Math.abs(wheelOmega * this.ratio(this.gear - 1) * this.gearbox.finalDrive * RAD_S_TO_RPM);
      if (lowerRpm < e.redlineRpm * 0.72 && this.rpm < e.redlineRpm * 0.5) this.shiftDown();
    }
  }
}
