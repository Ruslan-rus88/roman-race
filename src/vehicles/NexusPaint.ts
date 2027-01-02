import { SEC, type BodyFrame } from "./CarBody";

/** NEXUS R-1's drawing on the body and canopy textures (its neon strips are real parts: NexusParts.ts). */

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

/** A hex colour mixed with black (k < 0) or white (k > 0), with an alpha. */
function tone(hex: string, k: number, alpha = 1): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgba(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)},${alpha})`;
}

/**
 * The body sides: a black hollow behind the door that deepens towards the
 * rear wheel, a black waist, and light creases over them. Points are
 * (station t, section index s): see BodyFrame.surface.
 */
export function paintNexusSides(ctx: Ctx, W: number, H: number, f: BodyFrame, paint: string): void {
  const vAt = (s: number) => {
    const i = Math.min(SEC.topEdge, Math.floor(s));
    return f.vRight[i] + (f.vRight[i + 1] - f.vRight[i]) * (s - i);
  };
  const both = (pts: Pt[], close: boolean, draw: () => void) => {
    for (const left of [false, true]) {
      ctx.beginPath();
      pts.forEach(([t, s], i) => {
        const v = vAt(s);
        (i ? ctx.lineTo : ctx.moveTo).call(ctx, t * W, (left ? v : 1 - v) * H);
      });
      if (close) ctx.closePath();
      draw();
    }
  };
  const fill = (pts: Pt[], color: string) => both(pts, true, () => ((ctx.fillStyle = color), ctx.fill()));
  const line = (pts: Pt[], color: string, w: number) => both(pts, false, () => ((ctx.strokeStyle = color), (ctx.lineWidth = w), ctx.stroke()));
  ctx.lineJoin = "round";
  const arch = f.archR / f.length;
  const r = f.tRear + arch;
  const q = f.tFront - arch;
  // The waist is black from wheel to wheel; its upper edge rises towards the tail.
  fill([[r - 0.01, 4], [q + 0.01, 4], [q + 0.01, 4.5], [q - 0.1, 5], [r + 0.16, 5.6], [r + 0.02, 7.3], [r - 0.01, 7.3]], "#08090c");
  line([[q + 0.01, 4.5], [q - 0.1, 5], [r + 0.16, 5.6], [r + 0.02, 7.3]], tone(paint, 0.35, 0.8), 3);
  // A crease along the door.
  line([[q, 6.4], [r + 0.2, 6.7], [r + 0.08, 7.5]], tone(paint, 0.25, 0.45), 3);
  fill([[q, 6.35], [r + 0.2, 6.65], [r + 0.12, 7.1], [r + 0.16, 5.7], [q - 0.1, 5.1], [q, 4.7]], tone(paint, -0.35, 0.55));
  // Louvres on top of the front fenders.
  for (let k = 0; k < 4; k++) fill([[f.tFront - 0.06 + k * 0.016, 11.1], [f.tFront - 0.052 + k * 0.016, 11.1], [f.tFront - 0.052 + k * 0.016, 11.85], [f.tFront - 0.06 + k * 0.016, 11.85]], "#050608");
}

/**
 * The teardrop canopy: one sheet of dark glass from the nose round to the
 * sides, thin lines of light along its edges, the painted spine behind it.
 * u runs from the tail to the nose, k from the base of the side windows (0)
 * to the roof (1).
 */
export function paintNexusCanopy(ctx: Ctx, W: number, H: number, vRoof: number, glass: CanvasGradient, paint: string): void {
  const top = 0.5 / vRoof;
  const path = (pts: Pt[], left: boolean) => {
    ctx.beginPath();
    pts.forEach(([u, k], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, u * W, (left ? k * vRoof : 1 - k * vRoof) * H));
  };
  const both = (pts: Pt[], color: string | CanvasGradient) => {
    for (const left of [false, true]) {
      path(pts, left);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
  };
  const line = (pts: Pt[], color: string, w: number) => {
    for (const left of [false, true]) {
      path(pts, left);
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.stroke();
    }
  };
  ctx.lineJoin = "round";
  // Black surround, then the glass in one piece with a slim roof bar.
  const frame: Pt[] = [[0.2, 0], [0.36, 0.5], [0.46, 1], [0.5, top], [1, top], [1, 0]];
  both(frame, "#040507");
  both([[0.27, 0.06], [0.4, 0.5], [0.49, 0.96], [0.7, 0.98], [0.86, 0.06]], glass);
  both([[0.715, 1], [0.725, top], [0.985, top], [0.985, 0.07], [0.885, 0.07]], glass);
  both([[0.5, 1.06], [0.53, top - 0.12], [0.69, top - 0.12], [0.69, 1.06]], glass);
  // Lines of light along the edge of the glass.
  line([[0.2, 0.02], [0.36, 0.5], [0.46, 1], [0.5, top]], "#8fd0ff", 2.4);
  line([[0.22, 0.03], [0.99, 0.03]], "#5fb4ff", 2);
  line([[0.875, 0.05], [0.708, 1], [0.715, top]], tone("#8fd0ff", -0.35), 1.5);
  // The spine behind it: black louvres that narrow towards the tail.
  for (let i = 0; i < 7; i++) {
    const u = 0.06 + i * 0.05;
    both([[u, top], [u, top - 0.1 - u * 0.5], [u + 0.018, top - 0.1 - u * 0.5], [u + 0.018, top]], "#06070a");
  }
  both([[0, 0], [0.24, 0], [0.2, 0.08], [0, 0.06]], tone(paint, -0.5));
}
