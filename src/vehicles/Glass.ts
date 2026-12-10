import type { CarDef } from "./CarDefinitions";

/**
 * Window tints: the colour of the windshield, side and rear glass. Each car
 * has its factory tint for free; the others are bought per car in the Garage.
 */
export interface GlassDef {
  id: string;
  name: string;
  /** Colour at the edges and in the middle of a window (a soft reflection) */
  edge: string;
  mid: string;
}

/** Credits to unlock one tint for one car. */
export const GLASS_PRICE = 1500;

export const GLASSES: GlassDef[] = [
  { id: "smoke", name: "Dark Smoke", edge: "#0b1016", mid: "#141c25" },
  { id: "limo", name: "Limo Black", edge: "#020203", mid: "#07080a" },
  { id: "clear", name: "Clear", edge: "#26323c", mid: "#55646f" },
  { id: "blue", name: "Sky Blue", edge: "#0d47a1", mid: "#2f7fe0" },
  { id: "teal", name: "Teal", edge: "#04363a", mid: "#0f7177" },
  { id: "emerald", name: "Emerald", edge: "#05301a", mid: "#11683a" },
  { id: "amethyst", name: "Amethyst", edge: "#25093f", mid: "#5c219a" },
  { id: "ruby", name: "Ruby", edge: "#3d0508", mid: "#8e1119" },
  { id: "bronze", name: "Bronze", edge: "#3a2008", mid: "#7c4b18" },
  { id: "gold", name: "Gold Mirror", edge: "#7a5a10", mid: "#e3bb4c" },
  { id: "silver", name: "Silver Mirror", edge: "#5f6a76", mid: "#d6dde6" },
];

/** The tint a car comes with (the sport car's glass is bright blue, like the drawing it came from). */
export function factoryGlass(car: CarDef): string {
  return car.special === "sport" ? "blue" : "smoke";
}

export function findGlass(id: string | null | undefined): GlassDef | undefined {
  return id ? GLASSES.find((g) => g.id === id) : undefined;
}

export function isGlassUnlocked(car: CarDef, bought: string[] | undefined, id: string): boolean {
  return id === factoryGlass(car) || (bought ?? []).includes(id);
}

/** Tints offered for a car: its factory tint first. */
export function glassesFor(car: CarDef): GlassDef[] {
  const f = factoryGlass(car);
  return [...GLASSES.filter((g) => g.id === f), ...GLASSES.filter((g) => g.id !== f)];
}

/** CSS background for a swatch of the tint. */
export function glassSwatch(g: GlassDef): string {
  return `linear-gradient(135deg, ${g.edge}, ${g.mid} 55%, ${g.edge})`;
}
