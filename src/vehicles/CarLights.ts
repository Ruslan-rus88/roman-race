import { DynamicTexture, Scene, Texture } from "@babylonjs/core";

/**
 * Headlight and tail-light designs. Every car has its own pair: the lens
 * outline is drawn into the texture (the rest is transparent, alpha-tested),
 * so a lamp can be a teardrop, a pair of round lamps, an arrow, a hexagon…
 * instead of the shape of the body patch it sits on. Drawing is done in
 * metres on the lamp itself, so circles stay round on any car.
 */

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

export type HeadStyle = "blade" | "oval" | "twinRound" | "hex" | "almond" | "pixel" | "chevron" | "quad" | "arrow" | "fang" | "square" | "swept" | "round" | "slit" | "popup" | "claw" | "spear";
export type TailStyle = "cShape" | "round" | "hex" | "lines" | "slats" | "pixel" | "wing" | "bar" | "arrow" | "bigRound" | "cross" | "heart" | "claw" | "pulse";

export interface LightStyle {
  head: HeadStyle;
  tail: TailStyle;
  /** Colour of the tail lights when they glow (red when not set) */
  tailColor?: string;
  /** Body patch of the headlights, when not the usual one (HEAD_PATCH) */
  headPatch?: { t0: number; t1: number; s0: number; s1: number };
}

/** Tail-light colours */
export const LAMP_RED = "#ff2a14";
const BLUE = "#2f7dff";
const ICE = "#62d6ff";
const GOLD = "#ffb21a";
const ORANGE = "#ff7a12";
const PURPLE = "#b45cff";
const GREEN = "#36f07a";
const PINK = "#ff5fae";

/** Body patch of the long headlights swept back along the fenders. */
export const SWEPT_PATCH = { t0: 0.79, t1: 0.996, s0: 9.4, s1: 11.9 };

/** The lights of each car (a car not listed gets the first design). */
export const CAR_LIGHTS: Record<string, LightStyle> = {
  gladius: { head: "blade", tail: "cShape" },
  aurelia: { head: "oval", tail: "round", tailColor: GOLD },
  praetor: { head: "hex", tail: "hex", tailColor: GOLD },
  fiora: { head: "almond", tail: "lines", tailColor: BLUE },
  centurion: { head: "twinRound", tail: "slats" },
  vesta: { head: "pixel", tail: "pixel", tailColor: ICE },
  lupa: { head: "chevron", tail: "wing" },
  vulcano: { head: "quad", tail: "bar", tailColor: ORANGE },
  titan: { head: "twinRound", tail: "round" },
  squalo: { head: "arrow", tail: "lines", tailColor: BLUE },
  pipistrello: { head: "fang", tail: "wing", tailColor: PURPLE },
  grsport: { head: "square", tail: "slats", tailColor: GOLD },
  trattore: { head: "twinRound", tail: "round" },
  muletto: { head: "square", tail: "round", tailColor: ORANGE },
  betoniera: { head: "quad", tail: "slats" },
  rullo: { head: "twinRound", tail: "round", tailColor: GOLD },
  pompiere: { head: "quad", tail: "bar" },
  erbro: { head: "twinRound", tail: "bar", tailColor: GREEN },
  tank: { head: "square", tail: "slats" },
  ocean: { head: "almond", tail: "round", tailColor: BLUE },
  freccia: { head: "blade", tail: "wing", tailColor: GREEN },
  icecream: { head: "oval", tail: "round", tailColor: PINK },
  // Long headlights swept back along the fenders, as in Gold Car's photos.
  gold: { head: "swept", tail: "arrow", headPatch: SWEPT_PATCH },
  fulmen: { head: "chevron", tail: "bar", tailColor: GOLD },
  nexus: { head: "spear", tail: "pulse", tailColor: "#ff2a5e", headPatch: { t0: 0.72, t1: 0.985, s0: 9.3, s1: 11.7 } },
  vampa: { head: "claw", tail: "claw", tailColor: LAMP_RED },
  airtiger: { head: "fang", tail: "claw", tailColor: ORANGE },
  tempesta: { head: "arrow", tail: "lines", tailColor: ICE },
  cometa: { head: "pixel", tail: "pixel", tailColor: BLUE },
  fenice: { head: "fang", tail: "wing", tailColor: ORANGE },
  mercurio: { head: "blade", tail: "cShape", tailColor: BLUE },
  giove: { head: "quad", tail: "bar", tailColor: GOLD },
};

export function carLights(id: string): LightStyle {
  return CAR_LIGHTS[id] ?? CAR_LIGHTS.gladius;
}

/** Body patch every headlight is drawn on: stations t0..t1, section indices s0..s1 (side → hood). */
export const HEAD_PATCH = { t0: 0.885, t1: 0.996, s0: 7.5, s1: 11.8 };

/** Headlight designs with a thin LED bar across the nose between the lamps. */
export const NOSE_BAR: ReadonlySet<HeadStyle> = new Set(["pixel", "quad"]);

/**
 * Tail lamp strip of each design: height (m), where it starts on the rear face
 * (fraction of the half width from the centre), how far it wraps onto the
 * sides (station) and whether a light bar joins the two lamps.
 */
export const TAIL_LAYOUT: Record<TailStyle, { height: number; inner: number; wrap: number; bar: boolean }> = {
  cShape: { height: 0.16, inner: 0.42, wrap: 0.05, bar: false },
  round: { height: 0.18, inner: 0.42, wrap: 0.025, bar: false },
  hex: { height: 0.16, inner: 0.4, wrap: 0.04, bar: false },
  lines: { height: 0.15, inner: 0.36, wrap: 0.06, bar: false },
  slats: { height: 0.15, inner: 0.32, wrap: 0.03, bar: false },
  pixel: { height: 0.13, inner: 0.3, wrap: 0.05, bar: true },
  wing: { height: 0.16, inner: 0.4, wrap: 0.06, bar: false },
  bar: { height: 0.11, inner: 0.3, wrap: 0.05, bar: true },
  arrow: { height: 0.13, inner: 0.44, wrap: 0.05, bar: false },
  bigRound: { height: 0.2, inner: 0.56, wrap: 0.02, bar: false },
  cross: { height: 0.17, inner: 0.42, wrap: 0.03, bar: false },
  heart: { height: 0.19, inner: 0.42, wrap: 0.025, bar: false },
  claw: { height: 0.18, inner: 0.4, wrap: 0.05, bar: false },
  pulse: { height: 0.12, inner: 0.3, wrap: 0.07, bar: false },
};

// ---------------------------------------------------------------------------
// Drawing

/** The colours of one kind of lamp: unlit (albedo) and lit (emissive) */
interface LampKind {
  head: boolean;
  led: string;
  lit: string;
  glow: string;
  /** Housing (smoked glass): unlit gradient bottom → top, and lit (the whole lens glows a little) */
  housing: [string, string, string];
  housingLit: string;
  /** Reflector bowls: unlit gradient, and lit */
  bowl: [string, string, string];
  bowlLit: string;
}

const HEAD: LampKind = {
  head: true, led: "#e6ebf2", lit: "#ffffff", glow: "rgba(170, 205, 255, 0.95)",
  housing: ["#0b0d10", "#22272d", "#3b424a"], housingLit: "#000",
  bowl: ["#f2f4f8", "#9ba3ad", "#3c434c"], bowlLit: "#05070a",
};

/** A colour scaled by k (0..1 darker, >1 brighter, capped) */
function scale(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
}

/**
 * Tail lamps of one colour. Lit, the whole lens glows (not only the LEDs),
 * so the lamps read as on in daylight too.
 */
function tailKind(hex: string): LampKind {
  const n = parseInt(hex.slice(1), 16);
  return {
    head: false,
    led: scale(hex, 0.75),
    lit: hex,
    glow: `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.95)`,
    housing: [scale(hex, 0.15), scale(hex, 0.24), scale(hex, 0.38)],
    housingLit: scale(hex, 0.42),
    bowl: [scale(hex, 0.54), scale(hex, 0.35), scale(hex, 0.16)],
    bowlLit: scale(hex, 0.3),
  };
}

/**
 * Draws one lamp in metres: x along the lamp (headlight: rear → front;
 * tail light: inner end → corner → side), y up (0 at the bottom edge).
 * `lit` draws the emissive layer: only what glows, on black.
 */
class Pen {
  constructor(
    readonly ctx: Ctx,
    readonly L: number,
    readonly H: number,
    readonly lit: boolean,
    readonly kind: LampKind,
    /** Tail lights: where the lamp turns round the corner (m) */
    readonly corner = L,
  ) {}

  /** Point from fractions of the lamp size. */
  P = (fx: number, fy: number): Pt => [fx * this.L, fy * this.H];

  private glowOn(px: number): void {
    if (!this.lit) return;
    this.ctx.shadowColor = this.kind.glow;
    this.ctx.shadowBlur = px;
  }

  private glowOff(): void {
    this.ctx.shadowBlur = 0;
    this.ctx.shadowColor = "transparent";
  }

  /** LED strip along a polyline (width in m). */
  led(pts: Pt[], w: number): void {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.lineWidth = w;
    c.lineJoin = "round";
    c.lineCap = "round";
    c.strokeStyle = this.lit ? this.kind.lit : this.kind.led;
    this.glowOn(10);
    c.stroke();
    this.glowOff();
  }

  /** LED strip along a path built by `build` (curves). */
  ledPath(build: (c: Ctx) => void, w: number): void {
    const c = this.ctx;
    c.beginPath();
    build(c);
    c.lineWidth = w;
    c.lineCap = "round";
    c.strokeStyle = this.lit ? this.kind.lit : this.kind.led;
    this.glowOn(10);
    c.stroke();
    this.glowOff();
  }

  /** Filled LED shape. */
  ledFill(build: (c: Ctx) => void): void {
    const c = this.ctx;
    c.beginPath();
    build(c);
    c.fillStyle = this.lit ? this.kind.lit : this.kind.led;
    this.glowOn(8);
    c.fill();
    this.glowOff();
  }

  /** LED ring (halo) of radius r. */
  ring(x: number, y: number, r: number, w: number): void {
    this.ledPath((c) => c.arc(x, y, r, 0, Math.PI * 2), w);
  }

  /** Chrome reflector bowl (dark when lit). */
  bowl(build: (c: Ctx) => void, x: number, y: number, r: number): void {
    const c = this.ctx;
    c.beginPath();
    build(c);
    if (this.lit) {
      c.fillStyle = this.kind.bowlLit;
    } else {
      const g = c.createRadialGradient(x, y + r * 0.3, r * 0.1, x, y, r);
      g.addColorStop(0, this.kind.bowl[0]);
      g.addColorStop(0.55, this.kind.bowl[1]);
      g.addColorStop(1, this.kind.bowl[2]);
      c.fillStyle = g;
    }
    c.fill();
  }

  /** Projector lens: glass ball in a chrome ring; lit, a white-blue glow. */
  lens(x: number, y: number, r: number): void {
    const c = this.ctx;
    this.bowl((k) => k.arc(x, y, r, 0, Math.PI * 2), x, y, r);
    c.beginPath();
    c.arc(x, y, r * 0.68, 0, Math.PI * 2);
    if (this.lit) {
      const g = c.createRadialGradient(x, y, 0, x, y, r * 0.68);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.55, "#dfe9ff");
      g.addColorStop(1, "#6f8fd0");
      c.fillStyle = g;
      this.glowOn(12);
    } else {
      const g = c.createRadialGradient(x - r * 0.2, y + r * 0.25, r * 0.05, x, y, r * 0.68);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.25, "#7d8794");
      g.addColorStop(1, "#14171b");
      c.fillStyle = g;
    }
    c.fill();
    this.glowOff();
  }

  /** Small square LED projector (side s). */
  cube(x: number, y: number, s: number): void {
    const c = this.ctx;
    c.beginPath();
    roundRect(c, x - s / 2, y - s / 2, s, s, s * 0.18);
    if (this.lit) c.fillStyle = "#05070a";
    else c.fillStyle = "#aab2bc";
    c.fill();
    c.beginPath();
    roundRect(c, x - s * 0.34, y - s * 0.34, s * 0.68, s * 0.68, s * 0.12);
    if (this.lit) {
      c.fillStyle = "#ffffff";
      this.glowOn(10);
    } else {
      const g = c.createLinearGradient(x, y - s / 2, x, y + s / 2);
      g.addColorStop(0, "#1a1e23");
      g.addColorStop(1, "#5b6470");
      c.fillStyle = g;
    }
    c.fill();
    this.glowOff();
  }

  /** A part that is not lit by the position lights (reversing light, indicator). */
  dark(build: (c: Ctx) => void, color: string): void {
    const c = this.ctx;
    c.beginPath();
    build(c);
    c.fillStyle = this.lit ? "#000" : color;
    c.fill();
  }
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.min(r, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** A heart of half width r, as a path. */
const heart = (x: number, y: number, r: number) => (c: Ctx) => {
  c.moveTo(x, y - r * 0.95);
  c.bezierCurveTo(x - r * 1.5, y + r * 0.1, x - r * 0.9, y + r * 1.25, x, y + r * 0.45);
  c.bezierCurveTo(x + r * 0.9, y + r * 1.25, x + r * 1.5, y + r * 0.1, x, y - r * 0.95);
  c.closePath();
};

/** Polygon with rounded corners (radius r in m) added to the current path. */
function roundPoly(c: Ctx, pts: Pt[], r: number): void {
  const n = pts.length;
  const m: Pt = [(pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2];
  c.moveTo(m[0], m[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const lim = Math.min(Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(p[0] - pts[(i + n - 1) % n][0], p[1] - pts[(i + n - 1) % n][1])) * 0.45;
    c.arcTo(p[0], p[1], q[0], q[1], Math.min(r, lim));
  }
  c.closePath();
}

const circle = (x: number, y: number, r: number) => (c: Ctx) => {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, Math.PI * 2);
};

interface Design {
  /** Adds the lens outline(s) to the current path. */
  outline(c: Ctx, p: Pen): void;
  /** Lenses and LEDs inside the outline. */
  draw(p: Pen): void;
}

const pts = (p: Pen, list: [number, number][]): Pt[] => list.map(([x, y]) => p.P(x, y));

const HEADS: Record<HeadStyle, Design> = {
  // Swept blade: two projectors under an L-shaped LED eyebrow.
  blade: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.04, 0.78], [0.5, 0.9], [0.985, 0.93], [0.99, 0.5], [0.9, 0.27], [0.6, 0.33], [0.3, 0.5]]), 0.018),
    draw: (p) => {
      const r = Math.min(0.048, p.H * 0.14);
      p.lens(...p.P(0.62, 0.58), r);
      p.lens(...p.P(0.82, 0.6), r);
      p.led(pts(p, [[0.12, 0.76], [0.5, 0.85], [0.93, 0.87], [0.95, 0.42]]), 0.014);
    },
  },
  // Grand tourer: a tilted oval with a big projector in an LED halo.
  oval: {
    outline: (c, p) => {
      const [x, y] = p.P(0.55, 0.55);
      c.ellipse(x, y, p.L * 0.43, p.H * 0.37, 0.12, 0, Math.PI * 2);
    },
    draw: (p) => {
      const [x, y] = p.P(0.55, 0.55);
      p.bowl((c) => c.ellipse(x, y, p.L * 0.39, p.H * 0.32, 0.12, 0, Math.PI * 2), x, y, p.L * 0.4);
      const r = Math.min(0.07, p.H * 0.24);
      const [lx, ly] = p.P(0.7, 0.56);
      p.ring(lx, ly, r * 1.25, 0.01);
      p.lens(lx, ly, r);
      p.lens(...p.P(0.36, 0.58), r * 0.6);
      p.ledPath((c) => c.ellipse(x, y, p.L * 0.39, p.H * 0.31, 0.12, Math.PI * 0.62, Math.PI * 0.95), 0.009);
    },
  },
  // Retro pair of round lamps with LED halo rings.
  twinRound: {
    outline: (c, p) => {
      const r = Math.min(p.L * 0.21, p.H * 0.42);
      for (const fx of [0.3, 0.73]) circle(...p.P(fx, 0.52), r)(c);
    },
    draw: (p) => {
      const r = Math.min(p.L * 0.21, p.H * 0.42);
      for (const fx of [0.3, 0.73]) {
        const [x, y] = p.P(fx, 0.52);
        p.bowl(circle(x, y, r * 0.92), x, y, r);
        p.ring(x, y, r * 0.76, 0.009);
        p.lens(x, y, r * 0.46);
      }
    },
  },
  // Rally hexagon: three LED cubes above a light strip.
  hex: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.05, 0.52], [0.2, 0.9], [0.9, 0.92], [0.99, 0.55], [0.88, 0.14], [0.2, 0.13]]), 0.012),
    draw: (p) => {
      const s = Math.min(0.06, p.H * 0.2);
      for (const fx of [0.42, 0.6, 0.78]) p.cube(...p.P(fx, 0.6), s);
      p.led(pts(p, [[0.18, 0.3], [0.86, 0.28], [0.94, 0.52]]), 0.012);
    },
  },
  // Teardrop: one big projector, LED along the lower curve.
  almond: {
    outline: (c, p) => {
      const P = p.P;
      c.moveTo(...P(0.03, 0.72));
      c.bezierCurveTo(...P(0.35, 0.99), ...P(0.8, 0.98), ...P(0.97, 0.8));
      c.bezierCurveTo(...P(1.02, 0.5), ...P(0.95, 0.16), ...P(0.75, 0.14));
      c.bezierCurveTo(...P(0.45, 0.14), ...P(0.2, 0.45), ...P(0.03, 0.72));
      c.closePath();
    },
    draw: (p) => {
      const P = p.P;
      const r = Math.min(0.075, p.H * 0.26);
      p.lens(...P(0.72, 0.56), r);
      p.lens(...P(0.44, 0.64), r * 0.55);
      p.ledPath((c) => {
        c.moveTo(...P(0.12, 0.66));
        c.bezierCurveTo(...P(0.3, 0.4), ...P(0.5, 0.24), ...P(0.76, 0.24));
        c.bezierCurveTo(...P(0.88, 0.24), ...P(0.94, 0.4), ...P(0.95, 0.56));
      }, 0.011);
    },
  },
  // Electric: a thin full-length LED slit over a pixel-matrix block.
  pixel: {
    outline: (c, p) => {
      roundRect(c, ...p.P(0.02, 0.72), p.L * 0.97, p.H * 0.18, 0.02);
      roundRect(c, ...p.P(0.42, 0.24), p.L * 0.55, p.H * 0.36, 0.012);
    },
    draw: (p) => {
      p.ledFill((c) => roundRect(c, ...p.P(0.04, 0.76), p.L * 0.93, p.H * 0.1, 0.02));
      const s = 0.011;
      const x0 = p.L * 0.45;
      const x1 = p.L * 0.95;
      const cols = Math.max(4, Math.floor((x1 - x0) / (s * 1.8)));
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < 3; j++) {
          const x = x0 + ((i + 0.5) / cols) * (x1 - x0);
          const y = p.H * (0.3 + j * 0.11);
          p.ledFill((c) => c.rect(x - s / 2, y - s / 2, s, s));
        }
    },
  },
  // Narrow wedge with a "<" LED and a small projector.
  chevron: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.0, 0.86], [0.6, 0.95], [0.99, 0.96], [0.99, 0.38], [0.86, 0.18], [0.55, 0.4]]), 0.01),
    draw: (p) => {
      p.lens(...p.P(0.86, 0.66), Math.min(0.045, p.H * 0.15));
      p.led(pts(p, [[0.1, 0.85], [0.92, 0.9], [0.62, 0.58], [0.88, 0.28]]), 0.013);
    },
  },
  // Hypercar slit with four LED cubes and an LED edge on top.
  quad: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.06, 0.6], [0.3, 0.8], [0.99, 0.93], [0.99, 0.42], [0.7, 0.34], [0.3, 0.4]]), 0.01),
    draw: (p) => {
      const s = Math.min(0.042, p.H * 0.15);
      for (let k = 0; k < 4; k++) p.cube(...p.P(0.42 + k * 0.16, 0.55 + k * 0.035), s);
      p.led(pts(p, [[0.12, 0.62], [0.32, 0.77], [0.97, 0.89]]), 0.011);
    },
  },
  // Arrow pointing forward, a projector at the tip.
  arrow: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.0, 0.6], [0.35, 0.88], [0.99, 0.92], [0.99, 0.28], [0.35, 0.32]]), 0.02),
    draw: (p) => {
      p.lens(...p.P(0.84, 0.6), Math.min(0.055, p.H * 0.18));
      p.led(pts(p, [[0.06, 0.6], [0.66, 0.6]]), 0.012);
      p.led(pts(p, [[0.46, 0.8], [0.68, 0.6], [0.46, 0.4]]), 0.012);
    },
  },
  // Fang: a slanted strip with a hook down at the front.
  fang: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.04, 0.86], [0.98, 0.96], [0.99, 0.14], [0.86, 0.05], [0.8, 0.52], [0.2, 0.64]]), 0.01),
    draw: (p) => {
      const r = Math.min(0.034, p.L * 0.075);
      p.lens(...p.P(0.9, 0.62), r);
      p.lens(...p.P(0.56, 0.74), r * 0.85);
      p.led(pts(p, [[0.1, 0.82], [0.94, 0.9], [0.92, 0.16]]), 0.012);
    },
  },
  // Boxy: square lamp, four square projectors in an LED frame.
  square: {
    outline: (c, p) => roundRect(c, ...p.P(0.08, 0.16), p.L * 0.9, p.H * 0.76, 0.025),
    draw: (p) => {
      p.ledPath((c) => roundRect(c, ...p.P(0.13, 0.24), p.L * 0.8, p.H * 0.6, 0.018), 0.011);
      const s = Math.min(0.06, p.H * 0.19);
      for (const fx of [0.42, 0.72]) for (const fy of [0.4, 0.66]) p.cube(...p.P(fx, fy), s);
    },
  },
  // Classic: one big round lamp with a halo.
  round: {
    outline: (c, p) => circle(...p.P(0.62, 0.52), Math.min(p.L * 0.34, p.H * 0.44))(c),
    draw: (p) => {
      const r = Math.min(p.L * 0.34, p.H * 0.44);
      const [x, y] = p.P(0.62, 0.52);
      p.bowl(circle(x, y, r * 0.92), x, y, r);
      p.ring(x, y, r * 0.8, 0.011);
      p.lens(x, y, r * 0.5);
    },
  },
  // Almost nothing: one thin bright line along the edge of the hood.
  slit: {
    outline: (c, p) => roundPoly(c, pts(p, [[0.02, 0.62], [0.5, 0.74], [0.99, 0.78], [0.99, 0.6], [0.5, 0.57]]), 0.008),
    draw: (p) => p.led(pts(p, [[0.08, 0.63], [0.5, 0.66], [0.96, 0.69]]), 0.018),
  },
  // Pop-up lamps (the lamp itself is a real part on the hood): only a small running light in the nose.
  popup: {
    outline: (c, p) => roundRect(c, ...p.P(0.7, 0.2), p.L * 0.29, p.H * 0.16, 0.012),
    draw: (p) => p.ledFill((c) => roundRect(c, ...p.P(0.74, 0.25), p.L * 0.21, p.H * 0.06, 0.006)),
  },
  // Three claw marks torn into the corner.
  claw: {
    outline: (c, p) => {
      for (const k of [0, 1, 2]) roundPoly(c, pts(p, [[0.02 + k * 0.22, 0.95], [0.36 + k * 0.21, 0.72], [0.55 + k * 0.215, 0.08], [0.43 + k * 0.2, 0.42]]), 0.006);
    },
    draw: (p) => {
      for (const k of [0, 1, 2]) p.led(pts(p, [[0.13 + k * 0.215, 0.83], [0.37 + k * 0.205, 0.6], [0.5 + k * 0.212, 0.24]]), 0.014);
    },
  },
  // NEXUS R-1: a bright spear head at the front of the fender, and a row of
  // small LED dashes running back from it.
  spear: {
    outline: (c, p) => {
      roundPoly(c, pts(p, [[0.52, 0.72], [0.985, 0.82], [0.99, 0.1], [0.86, 0.22]]), 0.012);
      for (let k = 0; k < 8; k++) roundPoly(c, pts(p, [[0.04 + k * 0.058, 0.74], [0.085 + k * 0.058, 0.74], [0.1 + k * 0.058, 0.54], [0.055 + k * 0.058, 0.54]]), 0.003);
    },
    draw: (p) => {
      p.led(pts(p, [[0.58, 0.68], [0.95, 0.74], [0.965, 0.2]]), 0.02);
      for (const fx of [0.8, 0.89]) p.cube(...p.P(fx, 0.5), Math.min(0.06, p.H * 0.18));
      for (let k = 0; k < 8; k++) p.ledFill((c) => roundPoly(c, pts(p, [[0.046 + k * 0.058, 0.72], [0.082 + k * 0.058, 0.72], [0.094 + k * 0.058, 0.56], [0.058 + k * 0.058, 0.56]]), 0.002));
    },
  },
  swept: {
    // Long and slim, swept back along the fender to a point: a bright LED
    // strip along the lower edge, a thin one along the top, two projectors in
    // the wide front end (Gold Car). Only the smoked housing, its trim and
    // the glow are drawn: the LED light guides and the projector lenses are
    // real 3D parts on top (SWEPT_LIGHT, TurboParts).
    outline: (c, p) => {
      const P = p.P;
      // A sharp point at the rear.
      c.moveTo(...P(0, 0.95));
      c.bezierCurveTo(...P(0.35, 0.97), ...P(0.75, 0.99), ...P(0.97, 0.96));
      c.bezierCurveTo(...P(1.01, 0.7), ...P(1.0, 0.36), ...P(0.92, 0.16));
      c.bezierCurveTo(...P(0.7, 0.08), ...P(0.42, 0.42), ...P(0, 0.95));
      c.closePath();
    },
    draw: (p) => {
      const P = p.P;
      // Black inner panel, and a thin chrome trim along its top.
      p.dark((c) => {
        c.moveTo(...P(0.2, 0.84));
        c.bezierCurveTo(...P(0.5, 0.92), ...P(0.8, 0.93), ...P(0.93, 0.89));
        c.bezierCurveTo(...P(0.96, 0.62), ...P(0.95, 0.42), ...P(0.88, 0.32));
        c.bezierCurveTo(...P(0.7, 0.26), ...P(0.5, 0.4), ...P(0.2, 0.84));
        c.closePath();
      }, "#07080a");
      p.dark((c) => {
        c.moveTo(...P(0.24, 0.86));
        c.bezierCurveTo(...P(0.5, 0.925), ...P(0.8, 0.935), ...P(0.92, 0.9));
        c.lineTo(...P(0.92, 0.87));
        c.bezierCurveTo(...P(0.8, 0.905), ...P(0.5, 0.895), ...P(0.24, 0.86));
        c.closePath();
      }, "#9aa3ad");
      // Lit: the light guides and lenses glow onto the housing round them.
      for (const g of SWEPT_LIGHT.guides) p.ledPath((c) => {
        c.moveTo(...P(...g[0]));
        for (let i = 1; i + 2 < g.length; i += 3) c.bezierCurveTo(...P(...g[i]), ...P(...g[i + 1]), ...P(...g[i + 2]));
      }, g === SWEPT_LIGHT.guides[0] ? 0.022 : 0.01);
      for (const [fx, fy, k] of SWEPT_LIGHT.lenses) {
        const r = Math.min(0.05, p.H * 0.17) * k;
        p.dark(circle(...P(fx, fy), r * 1.15), "#1a1d22");
        if (p.lit) p.ledFill(circle(...P(fx, fy), r * 0.9));
      }
    },
  },
};

/**
 * The swept headlight's light guides (cubic Béziers: a start point, then
 * three points a curve) and projector lenses (x, y, size), in fractions of
 * the lamp: x rear → front, y bottom → top. The texture glows round them and
 * Gold Car builds them in 3D on top.
 */
export const SWEPT_LIGHT: { guides: [number, number][][]; lenses: [number, number, number][] } = {
  guides: [
    [[0.06, 0.86], [0.4, 0.3], [0.68, 0.14], [0.93, 0.22]],
    [[0.2, 0.93], [0.5, 0.96], [0.8, 0.96], [0.94, 0.92]],
  ],
  lenses: [[0.58, 0.68, 0.8], [0.72, 0.62, 1], [0.86, 0.58, 1.1]],
};

const TAILS: Record<TailStyle, Design> = {
  // "[" of LEDs opening towards the corner, a line along the side, reversing light.
  cShape: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.04, p.L, p.H * 0.92, 0.02),
    draw: (p) => {
      const cx = p.corner;
      p.led([[cx, p.H * 0.8], [p.L * 0.08, p.H * 0.8], [p.L * 0.08, p.H * 0.2], [cx, p.H * 0.2]], 0.012);
      p.led([[cx + 0.03, p.H * 0.5], [p.L - 0.02, p.H * 0.5]], 0.01);
      p.dark((c) => roundRect(c, p.L * 0.13, p.H * 0.36, p.L * 0.12, p.H * 0.28, 0.008), "#d8d8d8");
    },
  },
  // Two round lamps on each side and a side marker.
  round: {
    outline: (c, p) => {
      const r = p.H * 0.47;
      for (const f of [0.3, 0.74]) circle(p.corner * f, p.H / 2, r)(c);
      roundRect(c, p.corner + 0.01, p.H * 0.34, Math.max(0.02, p.L - p.corner - 0.02), p.H * 0.32, 0.01);
    },
    draw: (p) => {
      const r = p.H * 0.47;
      for (const f of [0.3, 0.74]) {
        const x = p.corner * f;
        p.bowl(circle(x, p.H / 2, r * 0.95), x, p.H / 2, r);
        p.ring(x, p.H / 2, r * 0.72, 0.012);
        if (f < 0.5) p.dark(circle(x, p.H / 2, r * 0.38), "#dcdcdc");
        else p.ledFill(circle(x, p.H / 2, r * 0.3));
      }
      p.ledFill((c) => roundRect(c, p.corner + 0.02, p.H * 0.42, Math.max(0.01, p.L - p.corner - 0.04), p.H * 0.16, 0.006));
    },
  },
  // Pointed strip with three hexagon LED rings.
  hex: {
    outline: (c, p) => roundPoly(c, [[0, p.H / 2], [0.05, p.H * 0.97], [p.L - 0.05, p.H * 0.97], [p.L, p.H / 2], [p.L - 0.05, p.H * 0.03], [0.05, p.H * 0.03]], 0.01),
    draw: (p) => {
      const r = p.H * 0.36;
      for (const f of [0.28, 0.6, 0.9]) {
        const x = p.corner * f;
        const hex: Pt[] = [];
        for (let k = 0; k <= 6; k++) hex.push([x + r * Math.cos((k * Math.PI) / 3), p.H / 2 + r * Math.sin((k * Math.PI) / 3)]);
        p.led(hex, 0.011);
      }
      p.led([[p.corner + 0.03, p.H / 2], [p.L - 0.06, p.H / 2]], 0.01);
    },
  },
  // Three staggered LED lines, like speed lines.
  lines: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.05, p.L, p.H * 0.9, 0.015),
    draw: (p) => {
      p.led([[0.04, p.H * 0.76], [p.L - 0.02, p.H * 0.76]], 0.012);
      p.led([[p.L * 0.22, p.H * 0.5], [p.L - 0.02, p.H * 0.5]], 0.01);
      p.led([[p.L * 0.42, p.H * 0.24], [p.L - 0.02, p.H * 0.24]], 0.01);
      p.dark((c) => roundRect(c, 0.02, p.H * 0.18, p.L * 0.14, p.H * 0.38, 0.006), "#d8d8d8");
    },
  },
  // Vertical LED slats across the whole lamp.
  slats: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.04, p.L, p.H * 0.92, 0.012),
    draw: (p) => {
      const step = 0.032;
      for (let x = 0.03; x < p.L - 0.02; x += step) p.ledFill((c) => c.rect(x - 0.007, p.H * 0.2, 0.014, p.H * 0.6));
      p.led([[0.02, p.H * 0.88], [p.L - 0.02, p.H * 0.88]], 0.006);
    },
  },
  // Electric: two rows of LED pixels.
  pixel: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.06, p.L, p.H * 0.88, 0.012),
    draw: (p) => {
      const s = 0.016;
      for (let x = 0.02; x < p.L - 0.015; x += s * 1.55) for (const fy of [0.3, 0.7]) p.ledFill((c) => c.rect(x, p.H * fy - s / 2, s, s));
    },
  },
  // Wedge with a top line and two diagonals down to the corner.
  wing: {
    outline: (c, p) => roundPoly(c, [[0, p.H * 0.96], [p.L, p.H * 0.96], [p.L, p.H * 0.5], [p.corner, p.H * 0.04], [p.corner * 0.25, p.H * 0.04]], 0.01),
    draw: (p) => {
      p.led([[0.04, p.H * 0.82], [p.L - 0.02, p.H * 0.82]], 0.012);
      p.led([[p.corner * 0.35, p.H * 0.82], [p.corner * 0.62, p.H * 0.22], [p.corner * 0.96, p.H * 0.22]], 0.01);
      p.led([[p.corner * 0.58, p.H * 0.82], [p.corner * 0.82, p.H * 0.42], [p.L - 0.04, p.H * 0.6]], 0.008);
    },
  },
  // One big round lamp on each side.
  bigRound: {
    outline: (c, p) => circle(p.corner * 0.52, p.H / 2, Math.min(p.H * 0.48, p.corner * 0.48))(c),
    draw: (p) => {
      const r = Math.min(p.H * 0.48, p.corner * 0.48);
      const [x, y] = [p.corner * 0.52, p.H / 2];
      p.bowl(circle(x, y, r * 0.95), x, y, r);
      p.ring(x, y, r * 0.78, 0.016);
      p.ring(x, y, r * 0.5, 0.01);
      p.dark(circle(x, y, r * 0.24), "#dcdcdc");
    },
  },
  // Two crosses.
  cross: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.04, p.L, p.H * 0.92, 0.02),
    draw: (p) => {
      const r = Math.min(p.H * 0.32, p.corner * 0.2);
      for (const f of [0.28, 0.74]) {
        const x = p.corner * f;
        for (const d of [1, -1]) p.led([[x - r, p.H / 2 - d * r], [x + r, p.H / 2 + d * r]], 0.018);
      }
    },
  },
  // Two hearts.
  heart: {
    outline: (c, p) => {
      for (const f of [0.27, 0.77]) heart(p.corner * f, p.H * 0.5, Math.min(p.H * 0.46, p.corner * 0.235))(c);
    },
    draw: (p) => {
      const r = Math.min(p.H * 0.46, p.corner * 0.235);
      for (const f of [0.27, 0.77]) p.ledFill(heart(p.corner * f, p.H * 0.5, r * 0.72));
    },
  },
  // Three claw marks.
  claw: {
    outline: (c, p) => {
      const w = p.corner * 0.24;
      for (const k of [0, 1, 2]) roundPoly(c, [[k * w * 1.25, p.H * 0.96], [k * w * 1.25 + w * 0.75, p.H * 0.9], [k * w * 1.25 + w * 1.5, p.H * 0.03], [k * w * 1.25 + w * 0.72, p.H * 0.42]], 0.006);
    },
    draw: (p) => {
      const w = p.corner * 0.24;
      for (const k of [0, 1, 2]) p.led([[k * w * 1.25 + w * 0.36, p.H * 0.84], [k * w * 1.25 + w * 0.8, p.H * 0.56], [k * w * 1.25 + w * 1.24, p.H * 0.22]], 0.017);
    },
  },
  // NEXUS R-1: two thin lines that run together at the corner, chevrons between them.
  pulse: {
    outline: (c, p) => roundPoly(c, [[0, p.H * 0.94], [p.corner, p.H * 0.94], [p.L, p.H * 0.62], [p.L, p.H * 0.4], [p.corner, p.H * 0.08], [p.corner * 0.2, p.H * 0.08]], 0.008),
    draw: (p) => {
      p.led([[0.02, p.H * 0.78], [p.corner, p.H * 0.78], [p.L - 0.02, p.H * 0.52]], 0.014);
      p.led([[p.corner * 0.25, p.H * 0.24], [p.corner, p.H * 0.24], [p.L - 0.02, p.H * 0.5]], 0.009);
      for (let k = 0; k < 5; k++) {
        const x = p.corner * (0.36 + k * 0.12);
        p.led([[x, p.H * 0.66], [x + p.H * 0.14, p.H * 0.51], [x, p.H * 0.36]], 0.007);
      }
    },
  },
  // Slim lamp, one strong LED line (joined across the car by the light bar).
  // Gold Car: a "Y" on its side: a thin LED bar out from the middle that
  // forks near the corner, one arm up and one down, in a smoked housing.
  arrow: {
    outline: (c, p) =>
      roundPoly(c, [[0, p.H * 0.7], [p.corner * 0.6, p.H * 0.97], [p.corner, p.H * 0.97], [p.L, p.H * 0.72], [p.L, p.H * 0.3], [p.corner, p.H * 0.04], [p.corner * 0.6, p.H * 0.04], [0, p.H * 0.34]], 0.012),
    draw: (p) => {
      const y = p.H * 0.52;
      const fork = p.corner * 0.74;
      p.led([[0.04, y], [fork, y]], 0.016);
      p.led([[fork, y], [p.corner * 0.95, p.H * 0.86]], 0.014);
      p.led([[fork, y], [p.corner * 0.95, p.H * 0.18]], 0.014);
      p.led([[p.corner * 0.95, p.H * 0.86], [p.L - 0.03, p.H * 0.66]], 0.01);
    },
  },
  bar: {
    outline: (c, p) => roundRect(c, 0, p.H * 0.1, p.L, p.H * 0.8, 0.01),
    draw: (p) => {
      p.led([[0, p.H * 0.6], [p.L - 0.02, p.H * 0.6]], 0.018);
      for (let x = p.L * 0.3; x < p.corner; x += 0.05) p.ledFill((c) => c.rect(x, p.H * 0.22, 0.03, p.H * 0.12));
    },
  },
};

function drawLamp(ctx: Ctx, W: number, Hpx: number, L: number, H: number, design: Design, kind: LampKind, lit: boolean, corner?: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (lit) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, Hpx);
  } else ctx.clearRect(0, 0, W, Hpx);
  // Metres, y up.
  ctx.setTransform(W / L, 0, 0, -Hpx / H, 0, Hpx);
  const p = new Pen(ctx, L, H, lit, kind, corner);
  ctx.beginPath();
  design.outline(ctx, p);
  // Housing: dark smoked glass (head: grey, tail: its colour); lit, the whole tail lens glows.
  if (lit) ctx.fillStyle = kind.housingLit;
  else {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, kind.housing[0]);
    g.addColorStop(kind.head ? 0.6 : 0.55, kind.housing[1]);
    g.addColorStop(1, kind.housing[2]);
    ctx.fillStyle = g;
  }
  ctx.fill();
  ctx.save();
  ctx.clip();
  design.draw(p);
  ctx.restore();
  // Dark bezel round the lens.
  if (!lit) {
    ctx.beginPath();
    design.outline(ctx, p);
    ctx.lineWidth = 0.006;
    ctx.strokeStyle = "#050506";
    ctx.stroke();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export interface LampTextures {
  /** Unlit look, transparent outside the lens (alpha-tested) */
  albedo: DynamicTexture;
  /** What glows */
  emissive: DynamicTexture;
}

const cache = new WeakMap<Scene, Map<string, LampTextures>>();

function lampTextures(scene: Scene, key: string, W: number, Hpx: number, L: number, H: number, design: Design, kind: LampKind, corner?: number, share = true): LampTextures {
  let map = cache.get(scene);
  if (!map) {
    cache.set(scene, (map = new Map()));
    scene.onDisposeObservable.addOnce(() => cache.delete(scene));
  }
  let t = share ? map.get(key) : undefined;
  if (!t) {
    const make = (lit: boolean) => {
      const tex = new DynamicTexture(`${key}_${lit ? "e" : "a"}`, { width: W, height: Hpx }, scene, true);
      drawLamp(tex.getContext() as unknown as Ctx, W, Hpx, L, H, design, kind, lit, corner);
      tex.update(true);
      tex.hasAlpha = !lit;
      tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
      tex.anisotropicFilteringLevel = 8;
      return tex;
    };
    t = { albedo: make(false), emissive: make(true) };
    if (share) map.set(key, t);
  }
  return t;
}

/**
 * Headlight textures for a lamp of L × H metres, shared by cars with the same
 * design and size. `share` false: the car's own (built cars come in endless
 * sizes), to be disposed with it.
 */
export function headlightTextures(scene: Scene, style: HeadStyle, L: number, H: number, share = true): LampTextures {
  const r = (v: number) => Math.round(v * 50) / 50;
  L = r(L);
  H = r(H);
  return lampTextures(scene, `head_${style}_${L}_${H}`, 512, 256, L, H, HEADS[style], HEAD, undefined, share);
}

/** Tail-light textures in `color`; `corner` is where the lamp turns round the corner (fraction of L). */
export function taillightTextures(scene: Scene, style: TailStyle, L: number, H: number, corner: number, color = LAMP_RED, share = true): LampTextures {
  const r = (v: number) => Math.round(v * 50) / 50;
  L = r(L);
  H = r(H);
  corner = Math.round(corner * 20) / 20;
  return lampTextures(scene, `tail_${style}_${L}_${H}_${corner}_${color}`, 1024, 192, L, H, TAILS[style], tailKind(color), corner * L, share);
}
