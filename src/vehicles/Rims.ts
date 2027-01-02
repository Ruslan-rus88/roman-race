import type { CarDef } from "./CarDefinitions";

/**
 * Wheel rim colours. Each car has its factory rims for free; the others are
 * bought per car in the Garage. Every colour has its own finish (chrome is a
 * mirror, matte black is not shiny at all).
 */
export interface RimDef {
  id: string;
  name: string;
  hex: string;
  metallic: number;
  roughness: number;
}

/** Credits to unlock one rim colour for one car. */
export const RIM_PRICE = 1200;

/** The id of a car's own rims (colour from its definition). */
export const FACTORY_RIM = "factory";

export const RIMS: RimDef[] = [
  { id: "silver", name: "Silver", hex: "#c9cdd2", metallic: 0.95, roughness: 0.22 },
  { id: "chrome", name: "Chrome", hex: "#eef1f5", metallic: 1, roughness: 0.05 },
  { id: "gunmetal", name: "Gunmetal", hex: "#4a4f57", metallic: 0.9, roughness: 0.3 },
  { id: "gloss-black", name: "Gloss Black", hex: "#1c1d20", metallic: 0.6, roughness: 0.18 },
  { id: "matte-black", name: "Matte Black", hex: "#161719", metallic: 0.2, roughness: 0.8 },
  { id: "white", name: "White", hex: "#eef0f2", metallic: 0.2, roughness: 0.3 },
  { id: "gold", name: "Gold", hex: "#d4af37", metallic: 1, roughness: 0.2 },
  { id: "bronze", name: "Bronze", hex: "#8c6239", metallic: 0.9, roughness: 0.3 },
  { id: "copper", name: "Copper", hex: "#b87333", metallic: 0.95, roughness: 0.25 },
  { id: "red", name: "Red", hex: "#c0392b", metallic: 0.5, roughness: 0.3 },
  { id: "blue", name: "Blue", hex: "#1f5fae", metallic: 0.5, roughness: 0.3 },
  { id: "orange", name: "Orange", hex: "#ef6c00", metallic: 0.5, roughness: 0.3 },
  { id: "neon-green", name: "Neon Green", hex: "#7cff1a", metallic: 0.3, roughness: 0.35 },
  { id: "pink", name: "Pink", hex: "#ff4fa3", metallic: 0.5, roughness: 0.3 },
];

/** A car's factory rims as a catalogue entry. */
export function factoryRim(car: CarDef): RimDef {
  return { id: FACTORY_RIM, name: "Factory", hex: car.colors.rim, metallic: 0.95, roughness: 0.22 };
}

/** The rim with this id for a car (its factory rims for an unknown id). */
export function rimFor(car: CarDef, id: string | null | undefined): RimDef {
  return RIMS.find((r) => r.id === id) ?? factoryRim(car);
}

export function isRimKnown(id: string): boolean {
  return id === FACTORY_RIM || RIMS.some((r) => r.id === id);
}

export function isRimUnlocked(bought: string[] | undefined, id: string): boolean {
  return id === FACTORY_RIM || (bought ?? []).includes(id);
}

/** Rims offered for a car: its factory rims first. */
export function rimsFor(car: CarDef): RimDef[] {
  return [factoryRim(car), ...RIMS];
}

/** CSS background for a swatch: a little shine for metallic finishes. */
export function rimSwatch(r: RimDef): string {
  const shine = r.metallic > 0.7 ? `linear-gradient(135deg, rgba(255,255,255,${0.75 - r.roughness}), rgba(255,255,255,0) 45%, rgba(0,0,0,0.35)), ` : "";
  return `${shine}${r.hex}`;
}

/** Rim designs (drawn by wheelSpokes in CarVisual). */
export type RimStyle = "split" | "mesh" | "five" | "turbine" | "blade" | "cross" | "star" | "wire" | "aero" | "steel" | "flake" | "saw" | "web";
const RIM_STYLES: Record<string, RimStyle> = {
  gladius: "split",
  aurelia: "mesh",
  praetor: "five",
  fiora: "turbine",
  centurion: "five",
  vesta: "mesh",
  lupa: "split",
  vulcano: "blade",
  titan: "five",
  squalo: "turbine",
  pipistrello: "blade",
  grsport: "five",
  trattore: "five",
  muletto: "turbine",
  betoniera: "turbine",
  rullo: "five",
  pompiere: "blade",
  erbro: "cross",
  tank: "five",
  gold: "split",
  vampa: "web",
  nexus: "turbine",
  airtiger: "saw",
};

/** The rim design of a car: a built car's own, else the one listed for it. */
export function rimStyleOf(car: CarDef): RimStyle {
  return car.rimStyle ?? RIM_STYLES[car.id] ?? "split";
}
