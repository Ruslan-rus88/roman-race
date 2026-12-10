import type { TrackSpline, V3 } from "../tracks/TrackSpline";
import { GRAVITY } from "../physics/Aero";
import { CORNER_GRIP } from "../physics/Tire";
import type { RoadBlock } from "../tracks/ForestLayout";

/** Room kept between a car's centre and something blocking the road (half a car and a bit) */
export const BLOCK_CLEARANCE = 2.3;
/** Road kept free before and after a block (m): about a car's length */
const BLOCK_PAD = 8;

export interface RacingLineOptions {
  /** Distance kept from the road edge (m) */
  margin: number;
  /** Usable friction coefficient for cornering */
  mu: number;
  /** Speed cap (m/s) */
  maxSpeed: number;
  /** Braking deceleration the AI plans with (m/s^2) */
  brakeDecel: number;
}

/**
 * Minimum-curvature racing line plus a speed profile.
 * The line minimizes the sum of squared second differences (≈ curvature²)
 * by gradient descent, moving each point sideways within the road. Unlike
 * simple neighbor-averaging (which minimizes length and hugs the inside of
 * the whole lap), this produces the classic outside-apex-outside line.
 * Speeds come from the cornering limit v = sqrt(mu * g * R) with a backward
 * pass so the car brakes in time.
 */
export class RacingLine {
  readonly offsets: number[];
  readonly points: V3[];
  readonly radius: number[];
  /**
   * Where a car's centre may be at each sample (m, + = right): the road less
   * the margin, and less anything blocking it (Forest: fallen trees).
   */
  readonly lo: number[];
  readonly hi: number[];
  /** Something blocks part of the road somewhere (the AI then checks lo/hi ahead) */
  readonly hasBlocks: boolean;
  speeds: number[] = [];

  constructor(
    readonly spline: TrackSpline,
    margin = 1.6,
    blocks: RoadBlock[] = [],
  ) {
    const n = spline.count;
    const off = new Array<number>(n).fill(0);
    const S = spline.samples;
    const lo = S.map((s) => -Math.max(0, s.width / 2 - margin));
    const hi = S.map((s) => Math.max(0, s.width / 2 - margin));
    // A block reaching in from the right edge pushes the upper bound left, and
    // the other way round; half a car's length is kept free before and after.
    const pad = Math.ceil(BLOCK_PAD / spline.spacing);
    for (const b of blocks) {
      for (let k = b.k0 - pad; k <= b.k1 + pad; k++) {
        const i = ((k % n) + n) % n;
        const half = S[i].width / 2;
        if (b.lat1 >= half) hi[i] = Math.min(hi[i], b.lat0 - BLOCK_CLEARANCE);
        else if (b.lat0 <= -half) lo[i] = Math.max(lo[i], b.lat1 + BLOCK_CLEARANCE);
        if (hi[i] < lo[i]) hi[i] = lo[i] = (hi[i] + lo[i]) / 2;
      }
    }
    this.lo = lo;
    this.hi = hi;
    this.hasBlocks = blocks.length > 0;

    // Flat (x/z) right vectors, unit length.
    const rx = S.map((s) => s.right.x / (Math.hypot(s.right.x, s.right.z) || 1));
    const rz = S.map((s) => s.right.z / (Math.hypot(s.right.x, s.right.z) || 1));
    const px = new Float64Array(n);
    const pz = new Float64Array(n);
    const dx = new Float64Array(n);
    const dz = new Float64Array(n);
    // Multi-scale gradient descent on E = sum |P[k-h] - 2P[k] + P[k+h]|^2.
    for (const [stride, iters] of [
      [16, 400],
      [8, 400],
      [4, 400],
      [2, 300],
      [1, 300],
    ] as const) {
      for (let it = 0; it < iters; it++) {
        for (let k = 0; k < n; k++) {
          px[k] = S[k].pos.x + rx[k] * off[k];
          pz[k] = S[k].pos.z + rz[k] * off[k];
        }
        for (let k = 0; k < n; k++) {
          const a = (k - stride + n) % n;
          const b = (k + stride) % n;
          dx[k] = px[a] - 2 * px[k] + px[b];
          dz[k] = pz[a] - 2 * pz[k] + pz[b];
        }
        for (let k = 0; k < n; k++) {
          const a = (k - stride + n) % n;
          const b = (k + stride) % n;
          // Gradient of E with respect to P[k] (up to a factor 2)
          const gx = dx[a] - 2 * dx[k] + dx[b];
          const gz = dz[a] - 2 * dz[k] + dz[b];
          off[k] = Math.max(lo[k], Math.min(hi[k], off[k] - 0.06 * (gx * rx[k] + gz * rz[k])));
        }
      }
    }
    this.offsets = off;
    this.points = off.map((o, k) => this.at(k, o));

    // Radius of curvature from three points (circumcircle).
    const h = 4;
    this.radius = this.points.map((_, k) => {
      // No road here (Space: the cars are carried across): nothing to slow down for.
      if (S[k].gap) return 1e5;
      const p0 = this.points[(k - h + n) % n];
      const p1 = this.points[k];
      const p2 = this.points[(k + h) % n];
      const a = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      const b = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      const c = Math.hypot(p2.x - p0.x, p2.z - p0.z);
      const area2 = Math.abs((p1.x - p0.x) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.x - p0.x));
      if (area2 < 1e-6) return 1e5;
      return (a * b * c) / (2 * area2);
    });
  }

  private at(k: number, offset: number): V3 {
    const s = this.spline.samples[k];
    return { x: s.pos.x + s.right.x * offset, y: s.pos.y + s.right.y * offset, z: s.pos.z + s.right.z * offset };
  }

  /** Builds the speed profile for a car (call again for a different car/grip). */
  computeSpeeds(o: RacingLineOptions): number[] {
    const n = this.points.length;
    const ds = this.spline.length / n;
    const grip = o.mu * GRAVITY;
    const v = this.radius.map((r) => Math.min(o.maxSpeed, Math.sqrt(grip * r)));
    // Backward pass (twice, for the wrap-around): never arrive too fast.
    // Friction ellipse: grip already used for cornering is not available for
    // braking, so braking in a curve is gentler than on a straight.
    for (let pass = 0; pass < 2; pass++) {
      for (let k = n - 1; k >= 0; k--) {
        const next = v[(k + 1) % n];
        const latUse = Math.min(1, (next * next) / this.radius[k] / grip);
        const decel = o.brakeDecel * Math.sqrt(Math.max(0.15, 1 - latUse * latUse));
        v[k] = Math.min(v[k], Math.sqrt(next * next + 2 * decel * ds));
      }
    }
    this.speeds = v;
    return v;
  }

  /**
   * Estimated lap time (s) for a car on this line: cornering and braking limits
   * from the speed profile, plus a forward pass limited by engine power,
   * traction and aerodynamic drag. Does not change the stored profile.
   */
  estimateLapTime(car: { mass: number; peakPowerKw: number; mu: number; cdA: number; clA: number }): number {
    const prev = this.speeds;
    const caps = this.computeSpeeds(aiSpeedOptions(car.mu));
    this.speeds = prev;
    const n = caps.length;
    const ds = this.spline.length / n;
    const power = car.peakPowerKw * 1000 * 0.85;
    const v = caps.slice();
    // Two laps so the start speed is the flying-lap speed.
    let speed = caps[0];
    let time = 0;
    for (let lap = 0; lap < 2; lap++) {
      time = 0;
      for (let k = 0; k < n; k++) {
        const drag = 0.5 * 1.2 * car.cdA * speed * speed;
        const traction = car.mu * GRAVITY * car.mass * 0.9 + 0.5 * 1.2 * car.clA * speed * speed * 0.4;
        const force = Math.min(traction, power / Math.max(5, speed)) - drag - car.mass * GRAVITY * 0.012;
        const next = Math.sqrt(Math.max(1, speed * speed + (2 * force * ds) / car.mass));
        v[k] = Math.min(caps[(k + 1) % n], next);
        time += ds / Math.max(1, (speed + v[k]) / 2);
        speed = v[k];
      }
    }
    return time;
  }

  speedAt(index: number): number {
    const n = this.speeds.length;
    return this.speeds[((index % n) + n) % n];
  }

  /**
   * The tightest free band for a car's centre from sample `from` over the
   * next `count` samples (where it may steer without hitting a block on the way).
   */
  bandAhead(from: number, count: number): [number, number] {
    const n = this.lo.length;
    let a = -Infinity;
    let b = Infinity;
    for (let j = 0; j <= count; j++) {
      const i = (((from + j) % n) + n) % n;
      a = Math.max(a, this.lo[i]);
      b = Math.min(b, this.hi[i]);
    }
    if (a > b) {
      const i = ((from % n) + n) % n;
      return [this.lo[i], this.hi[i]];
    }
    return [a, b];
  }

  pointAt(index: number): V3 {
    const n = this.points.length;
    return this.points[((index % n) + n) % n];
  }
}

/**
 * Speed-profile settings for a car with tire friction `mu`. A real car cannot
 * use the full mu*g in corners (load transfer + tire load sensitivity), so the
 * AI plans with 88 % of it; braking uses a similar margin.
 */
export function aiSpeedOptions(mu: number): RacingLineOptions {
  // Corners use the tires cornering grip; braking the plain mu.
  return { margin: 1.6, mu: mu * CORNER_GRIP * 0.88, maxSpeed: 95, brakeDecel: 8.2 * mu };
}
