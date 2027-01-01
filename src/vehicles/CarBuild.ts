import { PARTS, PART_SLOTS, SIZES, SIZE_IDS, findPart, type PartBase, type PartSlot, type SizeId } from "./CarParts";
import { FACTORY_RIM, isRimKnown } from "./Rims";
import { findGlass } from "./Glass";
import { findGlow } from "./Underglow";

/**
 * A car the player has built: the code of the part in every place, the sizes
 * and the colours. This is all that is saved (and sent to other players);
 * assembleCar turns it into the same CarDef every other car is made of.
 */
export interface CarBuild {
  v: 1;
  name: string;
  parts: Record<PartSlot, string>;
  sizes: Record<SizeId, number>;
  look: {
    paint: string;
    accent: string;
    caliper: string;
    /** Rim colour (Rims.ts; "factory": the accent colour) */
    rim: string;
    /** Window tint (Glass.ts) */
    glass: string;
    /** Underglow (Underglow.ts), or none */
    glow: string | null;
    /** Colour of the tail lights */
    tailColor: string;
    number: number;
  };
}

export const MAX_BUILD_NAME = 16;

const fromEach = <K extends string, V>(keys: readonly K[], f: (k: K) => V) => Object.fromEntries(keys.map((k) => [k, f(k)])) as Record<K, V>;

/** The car a player starts from: free parts only. */
export function newBuild(name = "My car"): CarBuild {
  return {
    v: 1,
    name,
    parts: fromEach(PART_SLOTS, (s) => PARTS[s][0].id),
    sizes: fromEach(SIZE_IDS, (s) => SIZES[s].start),
    look: { paint: "#c0392b", accent: "#151515", caliper: "#d63a2f", rim: "silver", glass: "smoke", glow: null, tailColor: "#ff2a14", number: 7 },
  };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const hex = (v: unknown, or: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : or);
const whole = (v: unknown, min: number, max: number, or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(min, Math.min(max, v))) + 0 : or);

/** A build from a save or another player with everything unknown or out of range put right: it can always be assembled. */
export function cleanBuild(raw: unknown): CarBuild {
  const d = newBuild();
  const r = obj(raw);
  const parts = obj(r.parts);
  const sizes = obj(r.sizes);
  const look = obj(r.look);
  const name = typeof r.name === "string" ? r.name.trim().slice(0, MAX_BUILD_NAME) : "";
  return {
    v: 1,
    name: name || d.name,
    parts: fromEach(PART_SLOTS, (s) => findPart(s, parts[s])?.id ?? d.parts[s]),
    sizes: fromEach(SIZE_IDS, (s) => whole(sizes[s], SIZES[s].min, SIZES[s].max, d.sizes[s])),
    look: {
      paint: hex(look.paint, d.look.paint),
      accent: hex(look.accent, d.look.accent),
      caliper: hex(look.caliper, d.look.caliper),
      rim: typeof look.rim === "string" && isRimKnown(look.rim) ? look.rim : FACTORY_RIM,
      glass: findGlass(look.glass as string)?.id ?? d.look.glass,
      glow: findGlow(look.glow as string)?.id ?? null,
      tailColor: hex(look.tailColor, d.look.tailColor),
      number: whole(look.number, 0, 99, d.look.number),
    },
  };
}

/** How a part is kept in the list of bought parts */
export const partKey = (slot: PartSlot, id: string) => `${slot}:${id}`;

/** The player may use the part: it is free, their level gives it, or they bought it (for all their cars). */
export function isPartOpen(slot: PartSlot, part: PartBase, bought: readonly string[], level: number): boolean {
  if (part.level !== undefined) return level >= part.level;
  return !part.price || bought.includes(partKey(slot, part.id));
}

/** The parts of a build the player may not use yet (trying them on is free, driving them is not). */
export function lockedParts(build: CarBuild, bought: readonly string[], level: number): { slot: PartSlot; part: PartBase }[] {
  return PART_SLOTS.map((slot) => ({ slot, part: findPart(slot, build.parts[slot]) as PartBase })).filter(({ slot, part }) => !isPartOpen(slot, part, bought, level));
}
