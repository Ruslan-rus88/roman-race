import type { CarClass, CarDef } from "../vehicles/CarDefinitions";
import type { DifficultyId } from "./Difficulty";
import type { TimeOfDay, Weather } from "../tracks/TrackDefinitions";
import type { RacingLine } from "../ai/RacingLine";
import { peakPowerKw } from "../physics/Drivetrain";

export type EventType = "race" | "elimination" | "timeattack" | "drift" | "duel";

export interface CareerEvent {
  id: string;
  tier: number;
  name: string;
  type: EventType;
  trackKey: string;
  laps: number;
  opponents: number;
  /** Fastest car class allowed (opponents drive this class) */
  maxClass: CarClass;
  difficulty: DifficultyId;
  weather: Weather;
  timeOfDay: TimeOfDay;
  /** Credits for a 3-star result (fewer stars pay less) */
  reward: number;
  /** Drift events: bronze, silver, gold scores */
  driftTargets?: [number, number, number];
}

export interface CareerTier {
  tier: number;
  name: string;
  subtitle: string;
  starsToUnlock: number;
  events: CareerEvent[];
}

export const EVENT_TYPE_NAMES: Record<EventType, string> = {
  race: "Race",
  elimination: "Elimination",
  timeattack: "Time Attack",
  drift: "Drift",
  duel: "Duel",
};

export const EVENT_TYPE_HELP: Record<EventType, string> = {
  race: "Finish on the podium: 1st = 3 stars, 2nd = 2, 3rd = 1.",
  elimination: "The last car is knocked out at the end of every lap. Survive to the end.",
  timeattack: "Alone on track: beat the target lap times. Your best lap counts.",
  drift: "Slide with style: angle × speed × combo. Don't hit anything or leave the road.",
  duel: "One rival, one winner. Beat them to the line for 3 stars.",
};

let order = 0;
function ev(tier: number, name: string, type: EventType, trackKey: string, laps: number, opponents: number, maxClass: CarClass, difficulty: DifficultyId, reward: number, extra: Partial<CareerEvent> = {}): CareerEvent {
  order++;
  return { id: `t${tier}-${order}`, tier, name, type, trackKey, laps, opponents, maxClass, difficulty, weather: "clear", timeOfDay: "noon", reward, ...extra };
}

export const CAREER: CareerTier[] = [
  {
    tier: 1,
    name: "Tirones",
    subtitle: "Recruits · Class C and below",
    starsToUnlock: 0,
    events: [
      ev(1, "First Blood", "race", "coastal_marina", 2, 3, "C", "rookie", 1800),
      ev(1, "Olive Grove Sprint", "timeattack", "hills_colli", 3, 0, "C", "rookie", 1600, { timeOfDay: "morning" }),
      ev(1, "Desert Duel", "duel", "desert_rosso", 2, 1, "C", "amateur", 2000),
      ev(1, "Sideways by the Sea", "drift", "coastal_marina", 1, 0, "C", "rookie", 1800, { driftTargets: [3000, 7000, 13000], timeOfDay: "sunset" }),
      ev(1, "Tuscan Trophy", "race", "hills_colli_rev", 3, 5, "C", "amateur", 2600, { weather: "cloudy" }),
    ],
  },
  {
    tier: 2,
    name: "Legionarii",
    subtitle: "Legionaries · Class B and below",
    starsToUnlock: 8,
    events: [
      ev(2, "Canyon Classic", "race", "desert_rosso", 3, 5, "B", "amateur", 3600),
      ev(2, "Last Legion Standing", "elimination", "coastal_marina_rev", 4, 4, "B", "amateur", 4000, { timeOfDay: "sunset" }),
      ev(2, "Eagle's Pass Attack", "timeattack", "alpine_aquila", 3, 0, "B", "amateur", 3400, { timeOfDay: "morning" }),
      ev(2, "Cypress Slide", "drift", "hills_colli", 1, 0, "B", "amateur", 3600, { driftTargets: [4000, 9000, 16000] }),
      ev(2, "Misty Mountain", "race", "alpine_aquila", 3, 5, "B", "amateur", 4400, { weather: "fog" }),
      ev(2, "Penguin Parade", "race", "antarctic_polo", 3, 5, "B", "amateur", 4600),
    ],
  },
  {
    tier: 3,
    name: "Centuriones",
    subtitle: "Centurions · Class A and below",
    starsToUnlock: 18,
    events: [
      ev(3, "Storm on the Coast", "race", "coastal_marina", 3, 6, "A", "pro", 6000, { weather: "rain" }),
      ev(3, "Downhill Duel", "duel", "alpine_aquila_rev", 2, 1, "A", "pro", 5600),
      ev(3, "Red Rock Elimination", "elimination", "desert_rosso_rev", 5, 5, "A", "pro", 6600, { timeOfDay: "sunset" }),
      ev(3, "Vineyard Time Attack", "timeattack", "hills_colli_rev", 3, 0, "A", "pro", 5400, { weather: "cloudy" }),
      ev(3, "Golden Hour GP", "race", "hills_colli", 4, 6, "A", "pro", 7200, { timeOfDay: "sunset" }),
      ev(3, "Polar Blizzard", "race", "antarctic_polo_rev", 3, 6, "A", "pro", 7400, { weather: "snow", timeOfDay: "morning" }),
    ],
  },
  {
    tier: 4,
    name: "Tribuni",
    subtitle: "Tribunes · Open class",
    starsToUnlock: 30,
    events: [
      ev(4, "Mesa 500", "race", "desert_rosso", 4, 7, "S", "pro", 9000),
      ev(4, "Snow Drift", "drift", "alpine_aquila", 1, 0, "S", "pro", 8400, { weather: "snow", driftTargets: [5000, 11000, 20000] }),
      ev(4, "Hill Elimination", "elimination", "hills_colli", 6, 6, "S", "pro", 9600),
      ev(4, "Wet Lap of Honour", "timeattack", "coastal_marina_rev", 3, 0, "S", "pro", 8400, { weather: "rain" }),
      ev(4, "Clouds over the Pass", "race", "alpine_aquila", 3, 7, "S", "legend", 10800, { weather: "fog" }),
    ],
  },
  {
    tier: 5,
    name: "Imperator",
    subtitle: "The emperor's crown · Legend",
    starsToUnlock: 45,
    events: [
      ev(5, "Duel of Champions", "duel", "coastal_marina", 3, 1, "S", "legend", 14000),
      ev(5, "Canyon Inferno", "race", "desert_rosso_rev", 5, 7, "S", "legend", 16000, { timeOfDay: "sunset" }),
      ev(5, "The Last Emperor", "elimination", "alpine_aquila_rev", 7, 7, "S", "legend", 18000, { weather: "snow" }),
      ev(5, "Triumph in the Rain", "race", "hills_colli_rev", 5, 7, "S", "legend", 20000, { weather: "rain" }),
    ],
  },
];

export const CAREER_EVENTS: CareerEvent[] = CAREER.flatMap((t) => t.events);

export function getCareerEvent(id: string): CareerEvent | undefined {
  return CAREER_EVENTS.find((e) => e.id === id);
}

/** Time-attack targets (gold, silver, bronze lap times) for a car on a line. */
export function lapTargets(line: RacingLine, car: CarDef, gripFactor = 1): [number, number, number] {
  // The AI at full pace laps about 13 % slower than the ideal estimate.
  const ref = line.estimateLapTime({ mass: car.mass, peakPowerKw: peakPowerKw(car.engine), mu: car.tires.mu * gripFactor, cdA: car.aero.cdA, clA: car.aero.clA }) * 1.13;
  return [ref * 1.01, ref * 1.05, ref * 1.11];
}

/** Stars for a finished event. `value` = position, best lap (s) or drift score. */
export function starsFor(e: CareerEvent, value: number, targets?: [number, number, number]): number {
  switch (e.type) {
    case "race":
    case "elimination":
      return value === 1 ? 3 : value === 2 ? 2 : value === 3 ? 1 : 0;
    case "duel":
      return value === 1 ? 3 : 0;
    case "timeattack":
      if (!targets || !value) return 0;
      return value <= targets[0] ? 3 : value <= targets[1] ? 2 : value <= targets[2] ? 1 : 0;
    case "drift": {
      const t = e.driftTargets ?? [5000, 10000, 20000];
      return value >= t[2] ? 3 : value >= t[1] ? 2 : value >= t[0] ? 1 : 0;
    }
  }
}

// ------------------------------------------------------------------ Championships
export interface ChampionshipDef {
  id: string;
  name: string;
  description: string;
  maxClass: CarClass;
  difficulty: DifficultyId;
  rounds: { trackKey: string; laps: number; weather: Weather; timeOfDay: TimeOfDay }[];
  opponents: number;
  unlockLevel: number;
  /** Prize for 1st/2nd/3rd overall */
  prizes: [number, number, number];
}

export const CHAMPIONSHIP_POINTS = [10, 8, 6, 5, 4, 3, 2, 1];

/** Fixed rival names so standings carry across rounds. */
export const CHAMPIONSHIP_RIVALS = ["M. Valerius", "L. Cornelia", "T. Flavius", "A. Julia", "G. Aemilius", "S. Octavia", "Q. Fabius"];

export const CHAMPIONSHIPS: ChampionshipDef[] = [
  {
    id: "coppa",
    name: "Coppa Italica",
    description: "Four rounds, four landscapes. Class C and below.",
    maxClass: "C",
    difficulty: "amateur",
    opponents: 5,
    unlockLevel: 1,
    prizes: [12000, 7000, 4000],
    rounds: [
      { trackKey: "coastal_marina", laps: 3, weather: "clear", timeOfDay: "noon" },
      { trackKey: "hills_colli", laps: 3, weather: "cloudy", timeOfDay: "morning" },
      { trackKey: "desert_rosso", laps: 3, weather: "clear", timeOfDay: "sunset" },
      { trackKey: "alpine_aquila", laps: 3, weather: "clear", timeOfDay: "noon" },
    ],
  },
  {
    id: "gran-turismo",
    name: "Gran Premio dell'Impero",
    description: "The empire's grand prize for A-class machinery. Weather changes every round.",
    maxClass: "A",
    difficulty: "pro",
    opponents: 6,
    unlockLevel: 4,
    prizes: [30000, 18000, 10000],
    rounds: [
      { trackKey: "desert_rosso_rev", laps: 3, weather: "clear", timeOfDay: "noon" },
      { trackKey: "coastal_marina", laps: 3, weather: "rain", timeOfDay: "noon" },
      { trackKey: "alpine_aquila_rev", laps: 3, weather: "fog", timeOfDay: "morning" },
      { trackKey: "hills_colli", laps: 3, weather: "clear", timeOfDay: "sunset" },
      { trackKey: "coastal_marina_rev", laps: 3, weather: "cloudy", timeOfDay: "sunset" },
    ],
  },
  {
    id: "imperium",
    name: "Imperium Masters",
    description: "Open class, Legend opponents, six rounds. Only one can be Caesar.",
    maxClass: "S",
    difficulty: "legend",
    opponents: 7,
    unlockLevel: 7,
    prizes: [70000, 40000, 22000],
    rounds: [
      { trackKey: "coastal_marina", laps: 4, weather: "clear", timeOfDay: "sunset" },
      { trackKey: "alpine_aquila", laps: 3, weather: "snow", timeOfDay: "noon" },
      { trackKey: "desert_rosso", laps: 4, weather: "clear", timeOfDay: "noon" },
      { trackKey: "hills_colli_rev", laps: 4, weather: "rain", timeOfDay: "morning" },
      { trackKey: "alpine_aquila_rev", laps: 3, weather: "clear", timeOfDay: "morning" },
      { trackKey: "desert_rosso_rev", laps: 4, weather: "clear", timeOfDay: "sunset" },
    ],
  },
];

export function getChampionship(id: string): ChampionshipDef | undefined {
  return CHAMPIONSHIPS.find((c) => c.id === id);
}
