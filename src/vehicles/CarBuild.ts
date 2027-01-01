import { PARTS, PART_SLOTS, SIZES, SIZE_IDS, findPart, type PartBase, type PartSlot, type SizeId } from "./CarParts";
import { FACTORY_RIM, RIMS, RIM_PRICE, isRimKnown } from "./Rims";
import { GLASSES, GLASS_PRICE, findGlass } from "./Glass";
import { GLOWS, findGlow, glowPrice } from "./Underglow";
import { PAINTS, findPaint, paintPrice } from "./Paints";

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

/** Ids of built cars start with this: no car of the game does */
const BUILT = "my_";
export const isBuiltId = (id: string): boolean => id.startsWith(BUILT);
export const newBuildId = (): string => `${BUILT}${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;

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

/** Something the player can put on a built car: a part, or a special colour. Opened once for all their cars. */
export interface ShopItem {
  key: string;
  name: string;
  price?: number;
  level?: number;
}

export type LookKind = "paint" | "glass" | "rim" | "glow";

/** What a colour costs on built cars: plain paints, smoked glass and silver rims are free. */
export function lookItem(kind: LookKind, id: string | null): ShopItem {
  const item = (name: string, price?: number): ShopItem => ({ key: `${kind}:${id}`, name, price });
  if (kind === "paint") {
    const p = findPaint(id ?? "");
    return item(p ? `${p.name} paint` : "Paint", p?.tier === "custom" ? paintPrice(p.hex) : undefined);
  }
  if (kind === "glass") return item(`${findGlass(id)?.name ?? "Smoke"} windows`, id === newBuild().look.glass ? undefined : GLASS_PRICE);
  if (kind === "rim") return item(`${RIMS.find((r) => r.id === id)?.name ?? "Plain"} rims`, id === FACTORY_RIM || id === newBuild().look.rim ? undefined : RIM_PRICE);
  return item(`${findGlow(id)?.name ?? "No"} underglow`, id ? glowPrice(id) : undefined);
}

export const isItemOpen = (i: ShopItem, bought: readonly string[], level: number): boolean => (i.level !== undefined ? level >= i.level : !i.price || bought.includes(i.key));

/** What a build still needs before it can be driven: parts and colours to buy, or to reach a level for. */
export function missingItems(build: CarBuild, bought: readonly string[], level: number): ShopItem[] {
  return [
    ...PART_SLOTS.map((slot): ShopItem => {
      const { id, name, price, level } = findPart(slot, build.parts[slot]) as PartBase;
      return { key: partKey(slot, id), name, price, level };
    }),
    ...(["paint", "glass", "rim", "glow"] as LookKind[]).map((k) => lookItem(k, build.look[k])),
  ].filter((i) => !isItemOpen(i, bought, level));
}

/** A surprise: random parts, sizes and colours out of what the player has, so it can be driven right away. */
export function randomBuild(name: string, bought: readonly string[], level: number, rnd: () => number = Math.random): CarBuild {
  const b = newBuild(name);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const look = <T extends string | null>(kind: LookKind, ids: readonly T[]): T => pick(ids.filter((id) => isItemOpen(lookItem(kind, id), bought, level)));
  for (const slot of PART_SLOTS) {
    const open = (PARTS[slot] as PartBase[]).filter((p) => isPartOpen(slot, p, bought, level));
    // Bolt-on parts: every other time none, or the car disappears under them.
    b.parts[slot] = (open[0].id === "none" && rnd() < 0.5 ? open[0] : pick(open)).id;
  }
  for (const id of SIZE_IDS) {
    // Around the usual size: the far ends of every slider at once make a wreck.
    const { min, max, start } = SIZES[id];
    const r = rnd() * 2 - 1;
    b.sizes[id] = Math.round(start + (r < 0 ? start - min : (max - start) * 0.6) * r) + 0;
  }
  b.look.paint = look("paint", PAINTS.map((p) => p.hex));
  b.look.accent = pick(ACCENTS);
  b.look.caliper = pick(CALIPERS);
  b.look.rim = look("rim", [FACTORY_RIM, ...RIMS.map((r) => r.id)]);
  b.look.glass = look("glass", GLASSES.map((g) => g.id));
  b.look.glow = look("glow", [null, ...GLOWS.map((g) => g.id)]);
  b.look.number = Math.floor(rnd() * 100);
  return b;
}

/** Free colours for the second colour (stripes, plain rims), the brakes and the tail lights */
export const ACCENTS = ["#151515", "#f2f2f2", "#8d99a6", "#c0392b", "#ffc400", "#1f5fae", "#ef6c00", "#2e7d32", "#ff4fa3", "#00c2d1"] as const;
export const CALIPERS = ["#d63a2f", "#ffc400", "#1f5fae", "#2e7d32", "#ef6c00", "#f2f2f2", "#151515", "#ff4fa3"] as const;
export const TAIL_COLORS = ["#ff2a14", "#ff0048", "#ff6a00", "#c81eff", "#ff3aa0"] as const;
