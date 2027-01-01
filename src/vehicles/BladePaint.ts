import { SEC, type BodyFrame } from "./CarBody";

/**
 * Vampa's drawing: its lines are traced from a side photo of the car (nose to
 * the right), so points are given in pixels of that photo. The wheels tie the
 * photo to the car: their centres are WHEELS px apart.
 */
const REAR_WHEEL_X = 253;
const WHEELS = 715;
const GROUND_Y = 357;

export interface SideView {
  /** z in car coordinates of a photo x */
  z: (px: number) => number;
  /** Height above the ground (m) of a photo y */
  h: (py: number) => number;
}

export function sideView(f: BodyFrame): SideView {
  const zR = f.zAt(f.tRear);
  const k = (f.zAt(f.tFront) - zR) / WHEELS;
  return { z: (px) => zR + (px - REAR_WHEEL_X) * k, h: (py) => (GROUND_Y - py) * k };
}

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

/** A hex colour mixed with black (k < 0) or white (k > 0), with an alpha. */
function tone(hex: string, k: number, alpha = 1): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgba(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)},${alpha})`;
}

/** The body sides: the black intake behind the door, the black waist, and the creases over and under them. */
export function paintBladeSides(ctx: Ctx, W: number, H: number, f: BodyFrame, paint: string): void {
  const view = sideView(f);
  /** Canvas point of a photo point on the right side (or its mirror on the left) */
  const at = ([px, py]: Pt, left: boolean): Pt => {
    const t = Math.max(0, Math.min(1, f.tAtZ(view.z(px))));
    const h = view.h(py);
    const sec = f.section(t);
    let v = f.vRight[h < sec[SEC.sill].h ? SEC.sill : SEC.topEdge];
    for (let i = SEC.sill; i < SEC.topEdge; i++) {
      if (h < sec[i].h || h > sec[i + 1].h) continue;
      v = f.vRight[i] + ((h - sec[i].h) / Math.max(1e-6, sec[i + 1].h - sec[i].h)) * (f.vRight[i + 1] - f.vRight[i]);
      break;
    }
    return [t * W, (left ? v : 1 - v) * H];
  };
  /** Straight lines on the photo bend on the texture: drawn in short steps. */
  const trace = (pts: Pt[], left: boolean, close: boolean) => {
    ctx.beginPath();
    const n = close ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      for (let k = i ? 1 : 0; k <= 12; k++) {
        const p = at([a[0] + ((b[0] - a[0]) * k) / 12, a[1] + ((b[1] - a[1]) * k) / 12], left);
        if (i + k === 0) ctx.moveTo(...p);
        else ctx.lineTo(...p);
      }
    }
    if (close) ctx.closePath();
  };
  const both = (pts: Pt[], draw: () => void, close = true) => {
    for (const left of [false, true]) {
      trace(pts, left, close);
      draw();
    }
  };
  const fill = (pts: Pt[], color: string) => both(pts, () => ((ctx.fillStyle = color), ctx.fill()));
  const line = (pts: Pt[], color: string, w: number) => both(pts, () => ((ctx.strokeStyle = color), (ctx.lineWidth = w), ctx.stroke()), false);
  ctx.lineJoin = "round";

  // Facets: the plane under the shoulder darker, a light edge where it turns.
  fill([[300, 126], [330, 134], [565, 158], [800, 168], [850, 200], [640, 196], [540, 210], [350, 210]], tone(paint, -0.14, 0.5));
  line([[345, 212], [540, 212], [640, 198], [850, 202]], tone(paint, 0.25, 0.25), 3);

  // Behind the door: a sharp black intake, deep at the front.
  const intake: Pt[] = [[322, 135], [470, 148], [566, 158], [490, 182], [440, 188], [410, 178]];
  fill(intake, "#050506");
  fill([[345, 139], [470, 150], [540, 157], [440, 170]], "#17191c");
  line([[322, 134], [470, 147], [566, 157]], tone(paint, 0.3, 0.8), 4);

  // The waist: black from the rear wheel to the blade, up to the overhang.
  fill([[385, 308], [462, 232], [560, 240], [735, 272], [850, 236], [858, 345], [380, 345]], "#0d0e10");
  line([[385, 308], [462, 231], [560, 239], [735, 271]], tone(paint, -0.5, 0.9), 4);
}

/**
 * The canopy: a tinted bubble with black frames from the middle of the roof to
 * the nose, tan seats and a dark roll bar behind the glass; behind it the
 * painted engine cover with black louvres down its middle. u runs from the
 * tail to the nose, k from the base of the side windows (0) to the roof (1).
 */
export function paintBladeCanopy(ctx: Ctx, W: number, H: number, vRoof: number, glass: CanvasGradient, paint: string): void {
  const both = (pts: Pt[], color: string | CanvasGradient, raw = false) => {
    for (const left of [false, true]) {
      ctx.beginPath();
      pts.forEach(([u, k], i) => {
        const v = raw ? k : k * vRoof;
        (i ? ctx.lineTo : ctx.moveTo).call(ctx, u * W, (left ? v : 1 - v) * H);
      });
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
  };
  // A dark valley where the engine cover meets the rear fenders.
  both([[0, 0], [0.6, 0], [0.55, 0.07], [0, 0.05]], tone(paint, -0.45));

  // Black frame: everything in front of the curved edge behind the doors.
  const top = 0.5 / vRoof;
  both([[0.48, top], [0.485, 1], [0.505, 0.66], [0.55, 0.32], [0.63, 0.04], [0.65, 0], [1, 0], [1, top]], "#060607");
  // Side window.
  both([[0.503, 0.98], [0.523, 0.66], [0.567, 0.34], [0.64, 0.09], [0.822, 0.06], [0.705, 0.98]], glass);
  // Seat (tan leather) and roll bar behind the glass.
  both([[0.592, 0.3], [0.604, 0.62], [0.622, 0.72], [0.642, 0.62], [0.655, 0.3], [0.7, 0.2], [0.76, 0.1], [0.642, 0.1]], "rgba(168, 102, 56, 0.6)");
  both([[0.545, 0.9], [0.56, 0.9], [0.592, 0.2], [0.58, 0.28]], "rgba(0, 0, 0, 0.7)");
  both([[0.735, 0.1], [0.748, 0.34], [0.758, 0.34], [0.75, 0.1]], "rgba(0, 0, 0, 0.6)");
  // Windshield: one piece round to the other side.
  both([[0.742, top], [0.742, 1.02], [0.868, 0.08], [0.982, 0.08], [0.982, top]], glass);
  both([[0.9, top], [0.9, 0.75], [0.945, 0.3], [0.965, 0.3], [0.965, top]], "rgba(150, 90, 50, 0.38)");
  // Roof windows on both sides of the middle bar.
  both([[0.53, 0.465], [0.53, vRoof * 1.12], [0.71, vRoof * 1.12], [0.71, 0.465]], glass, true);

  // Engine cover: black louvres narrowing towards the tail.
  both([[0.06, 0.5], [0.06, 0.475], [0.44, 0.44], [0.44, 0.5]], "#0a0b0c", true);
  for (let i = 0; i < 9; i++) {
    const u = 0.075 + i * 0.041;
    const half = 0.021 + (u - 0.06) * 0.09;
    both([[u, 0.5], [u, 0.5 - half], [u + 0.014, 0.5 - half], [u + 0.014, 0.5]], "#2b2e33", true);
  }
}
