/**
 * Closed Catmull-Rom centerline, resampled at a fixed spacing.
 * Pure math (no engine types) so it can be unit-tested and used by the AI.
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface TrackControlPoint {
  x: number;
  z: number;
  /** Elevation of the road (m above sea level) */
  y: number;
  /** Road width (m). Defaults to the track's width. */
  width?: number;
  /** Extra banking (rad, + raises the right edge) on top of the automatic banking */
  bank?: number;
  /**
   * No road from this point to the next one (Space: the cars are carried
   * across by the bubble). The rest of the loop is a one-way road.
   */
  gap?: boolean;
  /** The start line is here. Default: the first point, which is always the finish line. */
  start?: boolean;
}

export interface TrackSample {
  pos: V3;
  /** Unit tangent (driving direction) */
  tangent: V3;
  /** Unit right vector, rotated by the banking */
  right: V3;
  /** Unit road normal */
  up: V3;
  width: number;
  bank: number;
  /** Distance from the start line (m) */
  dist: number;
  /** Signed curvature (1/m): negative = left turn, positive = right turn */
  curvature: number;
  /** No road here (see TrackControlPoint.gap) */
  gap: boolean;
}

export interface NearestResult {
  index: number;
  /** Distance along the track (m) */
  dist: number;
  /** Signed lateral offset from the centerline (m, + = right) */
  lateral: number;
  /** Height of the road surface at that point */
  roadY: number;
}

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const sub = (a: V3, b: V3): V3 => v(a.x - b.x, a.y - b.y, a.z - b.z);
const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return v(a.x / l, a.y / l, a.z / l);
};
const cross = (a: V3, b: V3): V3 => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export class TrackSpline {
  readonly samples: TrackSample[] = [];
  readonly length: number;
  /** Sample and distance of the start line: 0 unless the start is not the finish (Space) */
  readonly startIndex: number;
  readonly startDist: number;
  /** Part of the loop has no road (Space) */
  readonly hasGap: boolean;
  private readonly grid = new Map<string, number[]>();
  private readonly cell = 24;

  constructor(
    points: TrackControlPoint[],
    defaultWidth: number,
    readonly spacing = 2,
    autoBank = 3.5,
  ) {
    // 1. Dense evaluation of the closed spline.
    const n = points.length;
    const dense: { p: V3; w: number; b: number; g: boolean }[] = [];
    const steps = 60;
    const startPoint = Math.max(0, points.findIndex((p) => p.start));
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n];
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      const p3 = points[(i + 2) % n];
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        dense.push({
          p: v(catmull(p0.x, p1.x, p2.x, p3.x, t), catmull(p0.y, p1.y, p2.y, p3.y, t), catmull(p0.z, p1.z, p2.z, p3.z, t)),
          w: (p1.width ?? defaultWidth) + ((p2.width ?? defaultWidth) - (p1.width ?? defaultWidth)) * (t * t * (3 - 2 * t)),
          b: (p1.bank ?? 0) + ((p2.bank ?? 0) - (p1.bank ?? 0)) * (t * t * (3 - 2 * t)),
          g: !!p1.gap,
        });
      }
    }
    // 2. Cumulative length.
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      cum.push(cum[i - 1] + len(sub(dense[i % dense.length].p, dense[i - 1].p)));
    }
    const total = cum[dense.length];
    const count = Math.max(16, Math.round(total / spacing));
    this.length = total;
    const step = total / count;

    // 3. Uniform resampling.
    let j = 0;
    const raw: { p: V3; w: number; b: number; g: boolean }[] = [];
    for (let k = 0; k < count; k++) {
      const d = k * step;
      while (cum[j + 1] < d) j++;
      const a = dense[j];
      const b = dense[(j + 1) % dense.length];
      const f = (d - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      raw.push({
        p: v(a.p.x + (b.p.x - a.p.x) * f, a.p.y + (b.p.y - a.p.y) * f, a.p.z + (b.p.z - a.p.z) * f),
        w: a.w + (b.w - a.w) * f,
        b: a.b + (b.b - a.b) * f,
        g: a.g,
      });
    }
    this.startIndex = Math.round(cum[startPoint * steps] / step) % count;
    this.startDist = this.startIndex * step;
    this.hasGap = raw.some((r) => r.g);

    // 4. Tangents and curvature (smoothed).
    const tangents = raw.map((_, k) => norm(sub(raw[(k + 1) % count].p, raw[(k - 1 + count) % count].p)));
    const curvRaw = tangents.map((t, k) => {
      const t2 = tangents[(k + 1) % count];
      // y component of the cross product: sign tells the turn direction
      return (t.z * t2.x - t.x * t2.z) / step;
    });
    const curv = curvRaw.map((_, k) => {
      let s = 0;
      const R = 6;
      for (let o = -R; o <= R; o++) s += curvRaw[(k + o + count) % count];
      return s / (2 * R + 1);
    });

    for (let k = 0; k < count; k++) {
      const t = tangents[k];
      const flatRight = norm(cross(v(0, 1, 0), t));
      const bank = Math.max(-0.14, Math.min(0.14, -curv[k] * autoBank)) + raw[k].b;
      const c = Math.cos(bank);
      const s = Math.sin(bank);
      const right = norm(v(flatRight.x * c, s, flatRight.z * c));
      const up = norm(cross(t, right));
      this.samples.push({ pos: raw[k].p, tangent: t, right, up, width: raw[k].w, bank, dist: k * step, curvature: curv[k], gap: raw[k].g });
    }
    // Make sure "up" points up (cross order depends on handedness conventions).
    for (const s of this.samples) {
      if (s.up.y < 0) s.up = v(-s.up.x, -s.up.y, -s.up.z);
    }

    // 5. Spatial grid for nearest queries.
    this.samples.forEach((s, k) => {
      const key = this.key(s.pos.x, s.pos.z);
      let list = this.grid.get(key);
      if (!list) this.grid.set(key, (list = []));
      list.push(k);
    });
  }

  private key(x: number, z: number): string {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  }

  get count(): number {
    return this.samples.length;
  }

  sample(index: number): TrackSample {
    const n = this.samples.length;
    return this.samples[((index % n) + n) % n];
  }

  /** Index of the sample at a given distance along the track (wraps). */
  indexAt(dist: number): number {
    const n = this.samples.length;
    return ((Math.round(dist / (this.length / n)) % n) + n) % n;
  }

  /**
   * Nearest centerline point. With a hint (last known index) only a window
   * around it is searched, which is fast and avoids jumping to a nearby
   * section of track on another level.
   */
  nearest(x: number, y: number, z: number, hint = -1, window = 30): NearestResult {
    let best = -1;
    let bestD = Infinity;
    const n = this.samples.length;
    const test = (k: number) => {
      const p = this.samples[k].pos;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2 + ((p.y - y) * 2) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    };
    if (hint >= 0) {
      for (let o = -window; o <= window; o++) test((hint + o + n) % n);
    } else {
      const radius = 3;
      const cx = Math.floor(x / this.cell);
      const cz = Math.floor(z / this.cell);
      for (let r = 0; r <= radius && best < 0; r++) {
        for (let i = cx - r; i <= cx + r; i++) {
          for (let k = cz - r; k <= cz + r; k++) {
            const list = this.grid.get(`${i},${k}`);
            if (list) for (const idx of list) test(idx);
          }
        }
      }
      if (best < 0) for (let k = 0; k < n; k++) test(k);
    }
    // Refine: project onto the segment to the better neighbor.
    const s = this.samples[best];
    const dx = x - s.pos.x;
    const dz = z - s.pos.z;
    const along = dx * s.tangent.x + dz * s.tangent.z;
    const lateral = (dx * s.right.x + dz * s.right.z) / Math.max(0.3, Math.hypot(s.right.x, s.right.z));
    let dist = s.dist + along;
    if (dist < 0) dist += this.length;
    if (dist >= this.length) dist -= this.length;
    const roadY = s.pos.y + along * s.tangent.y + lateral * (s.right.y / Math.max(0.3, Math.hypot(s.right.x, s.right.z)));
    return { index: best, dist, lateral, roadY };
  }

  /** Horizontal distance from a point to the centerline, using the spatial grid (for terrain). */
  distanceToCenter(x: number, z: number, maxRange: number): { d: number; index: number } {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    const r = Math.ceil(maxRange / this.cell);
    let bestD = Infinity;
    let best = -1;
    for (let i = cx - r; i <= cx + r; i++) {
      for (let k = cz - r; k <= cz + r; k++) {
        const list = this.grid.get(`${i},${k}`);
        if (!list) continue;
        for (const idx of list) {
          const p = this.samples[idx].pos;
          const d = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = idx;
          }
        }
      }
    }
    return { d: Math.sqrt(bestD), index: best };
  }

  /** The sample with road nearest to `index` along the loop (`index` itself unless it is in the gap). */
  onRoad(index: number): number {
    const n = this.samples.length;
    const k0 = ((index % n) + n) % n;
    if (!this.samples[k0].gap) return k0;
    for (let o = 1; o < n; o++) {
      if (!this.samples[(k0 + o) % n].gap) return (k0 + o) % n;
      if (!this.samples[(k0 - o + n) % n].gap) return (k0 - o + n) % n;
    }
    return k0;
  }

  /** Is sample `index` on the race route (from the start line to the finish), at least `margin` m from either end? */
  inRace(index: number, margin = 0): boolean {
    const n = this.samples.length;
    const k = ((index % n) + n) % n;
    const d = k * (this.length / n);
    if (this.startIndex === 0) return d >= margin && d <= this.length - margin;
    return d >= this.startDist + margin && d <= this.length - margin;
  }

  /** Signed distance along the track from a to b, in (-L/2, L/2]. */
  delta(a: number, b: number): number {
    let d = b - a;
    if (d > this.length / 2) d -= this.length;
    if (d <= -this.length / 2) d += this.length;
    return d;
  }
}
