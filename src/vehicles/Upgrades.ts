import { getCar, type CarDef } from "./CarDefinitions";
import { lapIndex } from "./Performance";

export type UpgradeId = "engine" | "tires" | "brakes" | "suspension" | "weight" | "aero";
export type UpgradeLevels = Partial<Record<UpgradeId, number>>;

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  description: string;
  /** Effect per level, for the UI */
  effect: string;
}

export const MAX_UPGRADE_LEVEL = 3;

export const UPGRADES: UpgradeDef[] = [
  { id: "engine", name: "Engine", description: "Ported heads, cams and a free-flowing exhaust.", effect: "+6% torque per level" },
  { id: "tires", name: "Tires", description: "Softer, stickier compounds.", effect: "+2.5% grip per level" },
  { id: "brakes", name: "Brakes", description: "Bigger discs and race pads.", effect: "+10% brake torque per level" },
  { id: "suspension", name: "Suspension", description: "Stiffer springs, dampers and anti-roll bars.", effect: "Less body roll, sharper response" },
  { id: "weight", name: "Weight", description: "Carbon panels and a stripped interior.", effect: "−3% mass per level" },
  { id: "aero", name: "Aero", description: "Splitter, diffuser and wing tuning.", effect: "More downforce, slightly more drag" },
];

/** Every upgrade at its top level (the cars of an All cars room online) */
export const FULL_UPGRADES: UpgradeLevels = Object.fromEntries(UPGRADES.map((u) => [u.id, MAX_UPGRADE_LEVEL]));

/** Price of buying `level` (1..3) of an upgrade for a car. */
export function upgradeCost(def: CarDef, id: UpgradeId, level: number): number {
  const base = Math.max(2500, def.price * 0.07 + 2000);
  const weight: Record<UpgradeId, number> = { engine: 1.4, tires: 1, brakes: 0.8, suspension: 0.9, weight: 1.2, aero: 1 };
  return Math.round((base * weight[id] * level ** 1.35) / 50) * 50;
}

/** A copy of the car with the upgrades applied to its physics data. */
export function applyUpgrades(def: CarDef, levels: UpgradeLevels | undefined): CarDef {
  if (!levels || Object.values(levels).every((v) => !v)) return def;
  const L = (id: UpgradeId) => Math.max(0, Math.min(MAX_UPGRADE_LEVEL, levels[id] ?? 0));
  const d: CarDef = JSON.parse(JSON.stringify(def));
  const eng = 1 + 0.06 * L("engine");
  d.engine.torqueCurve = d.engine.torqueCurve.map(([r, t]) => [r, t * eng]);
  d.tires.mu *= 1 + 0.025 * L("tires");
  d.brakes.torque *= 1 + 0.1 * L("brakes");
  const s = L("suspension");
  d.suspension.springFront *= 1 + 0.08 * s;
  d.suspension.springRear *= 1 + 0.08 * s;
  d.suspension.damperBump *= 1 + 0.06 * s;
  d.suspension.damperRebound *= 1 + 0.06 * s;
  d.suspension.antiRollFront *= 1 + 0.1 * s;
  d.suspension.antiRollRear *= 1 + 0.1 * s;
  d.mass *= 1 - 0.03 * L("weight");
  d.aero.clA += 0.12 * L("aero") * (1 + d.aero.clA);
  d.aero.cdA += 0.015 * L("aero");
  // Rough effect on the published figures.
  d.stats.zeroTo100 = +(d.stats.zeroTo100 / (eng * (1 + 0.03 * L("weight")) * (1 + 0.02 * L("tires")))).toFixed(1);
  d.stats.topSpeedKmh = Math.round(d.stats.topSpeedKmh * Math.cbrt(eng) * (1 - 0.006 * L("aero")));
  return d;
}

/**
 * Performance index (100–999) for comparing cars: power-to-weight, grip and
 * downforce. Used to label cars and to cap career events. Cars built by the
 * player are rated by a worked-out lap instead: their parts can be far out of
 * balance (a V12 on thin tires), which this simple sum does not see.
 */
export function performanceIndex(def: CarDef): number {
  if (def.custom) return lapIndex(def);
  let peak = 0;
  for (const [rpm, t] of def.engine.torqueCurve) peak = Math.max(peak, (t * rpm * 2 * Math.PI) / 60000);
  const pw = peak / def.mass; // kW/kg
  const grip = def.tires.mu * (1 + def.aero.clA * 0.08);
  return Math.round(Math.max(100, Math.min(999, 120 + pw * 1250 + (grip - 1) * 900)));
}

/** Star rating (1–5 in half stars) from the performance index: upgrades raise it. */
function piStars(def: CarDef): number {
  const pi = performanceIndex(def);
  return Math.max(1, Math.min(5, Math.round(((pi - 350) / 150 + 1) * 2) / 2));
}

/**
 * Star rating shown in the Garage: from the performance index in half stars
 * (1–5), or a car's own fixed rating (e.g. 2⅓, 6 to 10 for the star cars,
 * 20 for AirTiger) plus what its upgrades add (up to 10).
 */
export const MAX_STARS = 10;
export function starRating(def: CarDef): number {
  if (def.stars === undefined) return piStars(def);
  return Math.max(1, Math.min(Math.max(MAX_STARS, def.stars), def.stars + Math.max(0, piStars(def) - piStars(getCar(def.id)))));
}
