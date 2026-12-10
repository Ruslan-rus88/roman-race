/**
 * Underglow: neon tubes under the car and a pool of coloured light on the
 * ground. Bought per car in the Garage (like paints); one is switched on.
 */

/** neon: one colour · animated: colours that change while you drive */
export type GlowTier = "neon" | "animated";

export interface GlowDef {
  id: string;
  name: string;
  tier: GlowTier;
  /** One colour, or the colours an animated glow goes through (hex) */
  colors: string[];
  /** Seconds for one round of the colours (animated) */
  period?: number;
  /** Brightness breathes in and out (animated) */
  pulse?: boolean;
}

/** Credits to unlock one underglow for one car. */
export const GLOW_PRICES: Record<GlowTier, number> = { neon: 2500, animated: 5000 };

export const GLOWS: GlowDef[] = [
  { id: "ice", name: "Ice Blue", tier: "neon", colors: ["#1e9bff"] },
  { id: "cyan", name: "Cyan", tier: "neon", colors: ["#00f0ff"] },
  { id: "violet", name: "Violet", tier: "neon", colors: ["#9b30ff"] },
  { id: "pink", name: "Hot Pink", tier: "neon", colors: ["#ff2bd6"] },
  { id: "red", name: "Red", tier: "neon", colors: ["#ff1a1a"] },
  { id: "orange", name: "Orange", tier: "neon", colors: ["#ff7a00"] },
  { id: "gold", name: "Gold", tier: "neon", colors: ["#ffc400"] },
  { id: "lime", name: "Lime", tier: "neon", colors: ["#a8ff00"] },
  { id: "green", name: "Green", tier: "neon", colors: ["#14ff52"] },
  { id: "white", name: "White", tier: "neon", colors: ["#e6f2ff"] },
  { id: "rainbow", name: "Rainbow", tier: "animated", colors: ["#ff1a1a", "#ff9a00", "#ffe600", "#14ff52", "#00e5ff", "#2a5bff", "#b026ff"], period: 4.2 },
  { id: "aurora", name: "Aurora", tier: "animated", colors: ["#14ff8a", "#00e5ff", "#7a3cff", "#00e5ff"], period: 6 },
  { id: "inferno", name: "Inferno", tier: "animated", colors: ["#ff2a00", "#ff8a00", "#ff1a40"], period: 1.6, pulse: true },
];

export function findGlow(id: string | null | undefined): GlowDef | undefined {
  return id ? GLOWS.find((g) => g.id === id) : undefined;
}

export function glowPrice(id: string): number {
  return GLOW_PRICES[findGlow(id)?.tier ?? "neon"];
}

export function isGlowUnlocked(bought: string[] | undefined, id: string): boolean {
  return (bought ?? []).includes(id);
}

/** CSS background for a swatch of the glow. */
export function glowSwatch(g: GlowDef): string {
  return g.colors.length === 1 ? g.colors[0] : `conic-gradient(${[...g.colors, g.colors[0]].join(", ")})`;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/**
 * Colour (0..1 RGB) and brightness of a glow at time t (s): animated glows
 * blend smoothly from one colour to the next.
 */
export function glowColorAt(g: GlowDef, t: number): { r: number; g: number; b: number; k: number } {
  const n = g.colors.length;
  let c = rgb(g.colors[0]);
  if (n > 1) {
    const f = (((t / (g.period ?? 4)) % 1) + 1) % 1;
    const x = f * n;
    const i = Math.floor(x);
    const a = rgb(g.colors[i % n]);
    const b = rgb(g.colors[(i + 1) % n]);
    const s = x - i;
    const e = s * s * (3 - 2 * s);
    c = [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
  }
  const k = g.pulse ? 0.65 + 0.35 * Math.sin(t * 7.3) * Math.sin(t * 2.1 + 1) : 1;
  return { r: c[0], g: c[1], b: c[2], k };
}
