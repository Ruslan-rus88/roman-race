import type { CarDef } from "./CarDefinitions";

/** basic: plain colors · custom: special finishes (gold, chrome, candy…) */
export type PaintTier = "basic" | "custom";

export interface PaintDef {
  hex: string;
  name: string;
  tier: PaintTier;
  /** Material of the finish: plain paint when omitted */
  metallic?: number;
  roughness?: number;
}

/** Credits to unlock one color for one car. */
export const PAINT_PRICES: Record<PaintTier, number> = { basic: 2000, custom: 3000 };

export const PAINTS: PaintDef[] = [
  { hex: "#c0392b", name: "Roman Red", tier: "basic" },
  { hex: "#d4a017", name: "Saffron", tier: "basic" },
  { hex: "#1f5fae", name: "Imperial Blue", tier: "basic" },
  { hex: "#1b1b1b", name: "Black", tier: "basic" },
  { hex: "#f2f2f2", name: "White", tier: "basic" },
  { hex: "#2e7d32", name: "Green", tier: "basic" },
  { hex: "#6a1b9a", name: "Purple", tier: "basic" },
  { hex: "#ef6c00", name: "Orange", tier: "basic" },
  { hex: "#8d99a6", name: "Silver Grey", tier: "basic" },
  { hex: "#7b1e1e", name: "Wine", tier: "basic" },
  { hex: "#2f6d5a", name: "Racing Green", tier: "basic" },
  { hex: "#00838f", name: "Teal", tier: "basic" },
  { hex: "#d4af37", name: "Gold", tier: "custom", metallic: 0.95, roughness: 0.22 },
  { hex: "#c9ced6", name: "Chrome", tier: "custom", metallic: 1, roughness: 0.08 },
  { hex: "#b76e79", name: "Rose Gold", tier: "custom", metallic: 0.9, roughness: 0.24 },
  { hex: "#9b0f1e", name: "Candy Red", tier: "custom", metallic: 0.7, roughness: 0.12 },
  { hex: "#123a6b", name: "Midnight Pearl", tier: "custom", metallic: 0.75, roughness: 0.16 },
  { hex: "#0b7a4b", name: "Emerald", tier: "custom", metallic: 0.8, roughness: 0.14 },
];

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function findPaint(hex: string): PaintDef | undefined {
  return PAINTS.find((p) => same(p.hex, hex));
}

export function paintPrice(hex: string): number {
  return PAINT_PRICES[findPaint(hex)?.tier ?? "basic"];
}

/** The paint is unlocked for the car: its factory color, or bought for it. */
export function isPaintUnlocked(car: CarDef, unlocked: string[] | undefined, hex: string): boolean {
  return same(car.colors.paint, hex) || (unlocked ?? []).some((h) => same(h, hex));
}

/** Colors offered for a car: its factory color first, then the catalog. */
export function paintsFor(car: CarDef): PaintDef[] {
  const factory: PaintDef = findPaint(car.colors.paint) ?? { hex: car.colors.paint, name: "Factory", tier: "basic" };
  return [factory, ...PAINTS.filter((p) => !same(p.hex, car.colors.paint))];
}
