/**
 * Tire model.
 *
 * Lateral grip uses a simplified Pacejka "magic formula" on the slip angle.
 * Longitudinal grip is limited by a friction circle: drive/brake force that
 * exceeds what the tire can carry makes the wheel spin or lock, and a sliding
 * tire loses part of its sideways grip (which is what makes power-oversteer
 * and handbrake drifts happen).
 */

export interface PacejkaParams {
  /** Stiffness factor */
  B: number;
  /** Shape factor */
  C: number;
  /** Peak factor (1 = force equals mu * Fz at the peak) */
  D: number;
  /** Curvature factor */
  E: number;
}

/** Lateral curve: peak around 8-10 degrees, keeps ~90 % of grip at large angles (drift friendly). */
export const LATERAL_CURVE: PacejkaParams = { B: 12, C: 1.9, D: 1, E: 0.97 };

/**
 * Cornering grip of every tire relative to its compound's mu (braking and
 * traction keep the plain mu): arcade-sharp turning, 50 % more than a road
 * tire would give. The car's lateral force is applied higher up to match (see
 * Vehicle), so the extra grip does not roll the cars over.
 */
export const CORNER_GRIP = 1.5;

/** Magic formula, normalized: returns a value in about [-D, D]. */
export function pacejka(x: number, p: PacejkaParams): number {
  const bx = p.B * x;
  return p.D * Math.sin(p.C * Math.atan(bx - p.E * (bx - Math.atan(bx))));
}

/** Below this forward speed the slip angle is computed against this value to stay stable. */
export const LOW_SPEED_SLIP_REF = 3;

/** Slip angle in radians from the contact patch velocity (forward, sideways) in m/s. */
export function slipAngle(vLong: number, vLat: number): number {
  return Math.atan2(vLat, Math.max(Math.abs(vLong), LOW_SPEED_SLIP_REF));
}

/**
 * Tire load sensitivity: grip coefficient drops as the load grows, so a car
 * that transfers a lot of weight to one tire loses total grip (real tire behavior).
 */
export function loadSensitiveMu(mu: number, fz: number, fzNominal: number, sensitivity = 0.12): number {
  const ratio = fz / Math.max(1, fzNominal);
  return mu * Math.max(0.6, 1 - sensitivity * (ratio - 1));
}

export interface TireForceInput {
  /** Forward velocity of the contact patch (m/s) */
  vLong: number;
  /** Sideways velocity of the contact patch (m/s) */
  vLat: number;
  /** Normal load (N) */
  fz: number;
  /** Effective friction coefficient (tire * surface * weather) */
  mu: number;
  /** Longitudinal force asked by engine + brakes, before grip limits (N, + = forward) */
  fxDemand: number;
  /** Rear handbrake on this wheel */
  handbrake: boolean;
  /** Lateral grip multiplier (rear tires a bit lower for a more lively car) */
  lateralScale: number;
  /** Mass share of this corner (kg), for low-speed damping */
  cornerMass: number;
  dt: number;
}

export interface TireForceOutput {
  fx: number;
  fy: number;
  /** 0 = rolling, > 0 = how far over the grip limit (wheelspin, lock-up or slide) */
  longSlip: number;
  /** Slip angle (rad) */
  slipAngle: number;
  /** Combined "sliding amount" 0..1+ used for smoke, sound and skid marks */
  sliding: number;
  /** The side force was cut by the friction circle because of a big drive/brake force */
  circleLimited: boolean;
}

const SLIDING_FRICTION = 0.82;

export function computeTireForces(i: TireForceInput, out: TireForceOutput): TireForceOutput {
  const maxF = Math.max(0, i.mu * i.fz);
  let fx = i.fxDemand;
  let longSlip = 0;

  if (i.handbrake) {
    // Locked wheel: kinetic friction opposing the rolling direction.
    const lockForce = maxF * SLIDING_FRICTION;
    const stopForce = (Math.abs(i.vLong) * i.cornerMass) / i.dt;
    fx = -Math.sign(i.vLong) * Math.min(lockForce, stopForce);
    longSlip = Math.abs(i.vLong) > 0.5 ? 1 : 0;
  } else if (Math.abs(fx) > maxF) {
    longSlip = Math.abs(fx) / Math.max(1, maxF) - 1;
    fx = Math.sign(fx) * maxF * SLIDING_FRICTION;
  }

  // Lateral force from the slip angle.
  const alpha = slipAngle(i.vLong, i.vLat);
  let fy = -pacejka(alpha, LATERAL_CURVE) * maxF * i.lateralScale;

  // Friction circle: what is left after the longitudinal force.
  const latMax = Math.sqrt(Math.max(0, maxF * maxF - fx * fx));
  let slideFactor = 1;
  if (longSlip > 0) slideFactor = i.handbrake ? 0.45 : 0.7; // spinning / locked tires carry less side force
  const latLimit = latMax * slideFactor * i.lateralScale;
  out.circleLimited = false;
  if (Math.abs(fy) > latLimit) {
    out.circleLimited = Math.abs(fx) > maxF * 0.35;
    fy = Math.sign(fy) * latLimit;
  }

  // At very low speed, damp sideways creep so a parked car does not slide.
  const speed = Math.hypot(i.vLong, i.vLat);
  if (speed < 2) {
    const stop = (-i.vLat * i.cornerMass) / i.dt;
    const w = 1 - speed / 2;
    const damp = Math.max(-maxF, Math.min(maxF, stop));
    fy = fy * (1 - w) + damp * w;
  }

  const lateralSliding = Math.max(0, Math.abs(alpha) - 0.14) * 4;
  out.fx = fx;
  out.fy = fy;
  out.longSlip = longSlip;
  out.slipAngle = alpha;
  out.sliding = speed < 3 ? 0 : Math.min(1.5, lateralSliding + Math.min(1, longSlip));
  return out;
}
