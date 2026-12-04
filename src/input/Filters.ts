/**
 * Turns digital inputs (keys, touch buttons) into smooth analog values, and
 * shapes analog ones (stick dead zone and curve). Pure: no DOM, easy to test.
 */

export type SteerResponseId = "smooth" | "normal" | "quick";

/** Rates in units per second: `in` towards a held key, `out` back to centre (and when reversing). */
export interface SteerResponse {
  in: number;
  out: number;
}

export const STEER_RESPONSE: Record<SteerResponseId, SteerResponse> = {
  smooth: { in: 5.5, out: 10 },
  normal: { in: 8.5, out: 15 },
  quick: { in: 13, out: 22 },
};

export interface FilteredInput {
  steer: number;
  throttle: number;
  brake: number;
}

const approach = (v: number, target: number, rate: number, dt: number) => v + Math.max(-rate * dt, Math.min(rate * dt, target - v));

export class KeyboardFilter {
  private readonly out: FilteredInput = { steer: 0, throttle: 0, brake: 0 };

  constructor(public response: SteerResponse = STEER_RESPONSE.normal) {}

  update(dt: number, left: boolean, right: boolean, up: boolean, down: boolean): FilteredInput {
    const o = this.out;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // Towards the key at the "in" rate; back to the centre (or through it,
    // when the other key is pressed) at the faster "out" rate.
    const returning = target === 0 || (o.steer !== 0 && Math.sign(target) !== Math.sign(o.steer));
    o.steer = approach(o.steer, target, returning ? this.response.out : this.response.in, dt);
    // Pedals: a short ramp lets a tap give part throttle (feathering) and
    // takes the edge off wheelspin; release is quicker.
    o.throttle = approach(o.throttle, up ? 1 : 0, up ? 7 : 12, dt);
    o.brake = approach(o.brake, down ? 1 : 0, down ? 10 : 14, dt);
    return o;
  }

  reset(): void {
    this.out.steer = this.out.throttle = this.out.brake = 0;
  }
}

/**
 * Stick shaping: dead zone, then a power curve (1 = linear, 2 = fine control
 * near the centre), then sensitivity.
 */
export function shapeAxis(raw: number, deadZone: number, linearity: number, sensitivity = 1): number {
  const a = Math.abs(raw);
  if (a <= deadZone) return 0;
  const n = Math.min(1, (a - deadZone) / Math.max(0.01, 1 - deadZone));
  return Math.max(-1, Math.min(1, Math.sign(raw) * n ** linearity * sensitivity));
}
