import type { EngineSpec, GearboxSpec } from "../physics/Drivetrain";
import type { LightStyle } from "./CarLights";
import type { RimStyle } from "./Rims";

export type Drive = "FWD" | "RWD" | "AWD";
export type CarClass = "D" | "C" | "B" | "A" | "S";

/**
 * Shape of the procedural sports-car body. Stations t run from the rear
 * bumper (0) to the front bumper (1); heights are metres above the ground.
 */
export interface BodyShape {
  length: number;
  width: number;
  /** Ground clearance at the sills (m) */
  rideHeight: number;
  /** Height of the body top on the centre line: boot, deck, hood, nose ([t, h] keys) */
  top: [number, number][];
  /** Half-width factor in plan view ([t, k] keys), before the wheel-arch flares */
  plan: [number, number][];
  /** Extra width over the wheels (fraction of the half width) */
  flare: number;
  /** How far the front fender tops rise above the hood (m) */
  fenderRise: number;
  /** Rise of the rear fenders as a fraction of the front ones' (0.7 when not set) */
  fenderRear?: number;
  /** Inward lean of the upper sides (fraction of the half width) */
  tumblehome: number;
  /** Waist: how far the lower sides are pulled in between the wheels (fraction of the half width; none when not set) */
  tuck?: number;
  /** Glass house: where it starts/ends, where the flat roof starts/ends, roof height (m), width factor */
  cabin: {
    start: number; end: number; roofStart: number; roofEnd: number; roofHeight: number; width: number;
    /** No roof: a windshield, seats and a driver (roofHeight is then the top of the windshield and the hoops) */
    open?: OpenCabin;
  };
  wing: "none" | "ducktail" | "roof" | "gt" | "tower" | "double";
  hoodVents: boolean;
  exhausts: 0 | 2 | 4;
  livery: "stripes" | "slash" | "band" | "flames" | "none" | "twotone" | "checker" | "bolt" | "camo" | "tiger";
  /** Collision box override (heights above the ground): for cars whose wheels stick out */
  collision?: { bottom: number; width: number };
  /** Extra (look-only) rear axles of trucks: z of each axle in car coordinates */
  extraAxles?: number[];
}

/** Cars without a roof: a convertible, a speedster with a low screen, a buggy with a roll cage */
export type OpenCabin = "cabrio" | "speedster" | "cage";

/** Parts a player bolts onto a built car (drawn by KitParts.ts and OpenParts.ts) */
export interface CarKit {
  /** Open pickup bed behind the cabin, and what stands in it */
  bed?: "open" | "rollbar" | "spare";
  roof?: "scoop" | "lightbar" | "rack" | "luggage" | "taxi" | "siren";
  hood?: "scoop" | "twin" | "blower" | "turbines" | "cannon";
  front?: "lamps" | "bullbar" | "plow" | "shark";
  sides?: "sport" | "race" | "wide" | "offroad";
  fins?: "tail" | "dorsal" | "bat";
  jets?: "one" | "two";
  pipes?: "center" | "side" | "stacks";
  /** The engine is behind the driver: so is its blower */
  mid?: boolean;
}

export interface CarDef {
  id: string;
  name: string;
  tagline: string;
  carClass: CarClass;
  drive: Drive;
  /** Total mass with driver (kg) */
  mass: number;
  /** Fraction of the mass on the front axle */
  frontWeight: number;
  /** Center of gravity height above the ground (m) */
  cogHeight: number;
  wheelbase: number;
  track: number;
  wheelRadius: number;
  wheelWidth: number;
  /** Maximum steering angle of the front wheels (rad) */
  maxSteer: number;
  suspension: {
    restLength: number;
    /** Spring rate per wheel (N/m) */
    springFront: number;
    springRear: number;
    /** Damping (N·s/m) in bump and rebound */
    damperBump: number;
    damperRebound: number;
    /** Anti-roll bar rates (N/m of compression difference) */
    antiRollFront: number;
    antiRollRear: number;
  };
  tires: {
    /** Base friction coefficient of the tire compound */
    mu: number;
    /** Rear lateral grip relative to front (< 1 = more oversteer) */
    rearLateral: number;
    /** Off-road tires: how much of the grip that grass, sand, snow or ice take away they keep (0..1) */
    loose?: number;
    /** Chunky off-road tread */
    lugs?: boolean;
  };
  aero: { cdA: number; clA: number; frontBalance: number };
  /** Max brake torque per wheel (Nm), front bias 0..1 */
  brakes: { torque: number; frontBias: number; handbrakeTorque: number };
  engine: EngineSpec;
  gearbox: GearboxSpec;
  body: BodyShape;
  colors: { paint: string; accent: string; rim: string; caliper: string };
  /** For the UI */
  stats: { topSpeedKmh: number; zeroTo100: number };
  /** Engine cylinders for the sound (0 = electric motor) */
  cylinders: number;
  /** Garage price in credits (0 = owned from the start) and the level that gives it (free) */
  price: number;
  unlockLevel: number;
  /** Special bodies with their own extra parts */
  special?: "monster" | "shark" | "bat" | "sport" | "tractor" | "forklift" | "mixer" | "roller" | "firetruck" | "party" | "tank";
  /** Only the player can drive it: never on the AI grid, outside the class balance */
  playerOnly?: boolean;
  /** A mystery car: a black silhouette in the Garage until it is bought */
  secret?: boolean;
  /** Number on the doors and nose (7 when not set) */
  raceNumber?: number;
  /** Monster truck: cars it hits are thrown away (extra impulse, m/s per m/s of closing speed) */
  knockback?: number;
  /** A fixed factory star rating (may be a fraction, e.g. 2⅓) instead of the one from the PI */
  stars?: number;
  /** Small lettering on both doors, in place of the sponsor under the number */
  slogan?: string;
  /** Not given by a level: it must be bought with credits (Ocean) */
  buyOnly?: boolean;
  /** Gold Car: glowing jet turbines (hood, sides, tail), a gold wing and TURBOSPEED lettering on the doors */
  turbo?: boolean;
  /** Vampa: jet canopy, tail fins, aero blades and black side pods (BladeParts.ts, BladePaint.ts) */
  blade?: boolean;
  /** NEXUS R-1: neon strips, active wing, plasma exhausts (NexusParts.ts), and it can fly (Fly.ts) */
  nexus?: boolean;
  /** AirTiger: the bumper that rises with the speed, fangs, ears and a tail fin (TigerParts.ts) */
  tiger?: boolean;
  /** Finish of the factory paint when it is not a catalogue paint (Gold Car's light metallic gold) */
  paintFinish?: { metallic: number; roughness: number };
  /** Built by the player from parts (AssembleCar.ts) */
  custom?: boolean;
  /** Lights and rim design of a built car (the others are listed by id in CarLights.ts and Rims.ts) */
  lights?: LightStyle;
  rimStyle?: RimStyle;
  kit?: CarKit;
}

interface HypercarSpec {
  id: string;
  name: string;
  tagline: string;
  stars: number;
  unlockLevel: number;
  price: number;
  /** Peak torque (Nm): the curve has the shape of the Vulcano's */
  peakNm: number;
  /** Data card figures; the gearing is set from the top speed */
  topKmh: number;
  zeroTo100: number;
  /** Tire grip: more for more stars (quicker off the line, faster in the corners) */
  mu: number;
  mass: number;
  colors: CarDef["colors"];
  livery: BodyShape["livery"];
  raceNumber?: number;
  wing?: BodyShape["wing"];
}

/**
 * An all-wheel-drive hypercar of more than 5 stars, built on the Vulcano:
 * more torque, taller gearing, a little lighter. Player only.
 */
function hypercar(o: HypercarSpec): CarDef {
  const T = o.peakNm;
  // Top gear runs out of revs about 8 % above the top speed (redline 8800, wheel 0.36 m, top gear 0.82).
  const finalDrive = Math.round(((8800 * 2 * Math.PI) / 60 * 0.36 / (0.82 * 1.08 * (o.topKmh / 3.6))) * 100) / 100;
  return {
    id: o.id,
    name: o.name,
    tagline: o.tagline,
    carClass: "S",
    drive: "AWD",
    mass: o.mass,
    frontWeight: 0.44,
    cogHeight: 0.41,
    wheelbase: 2.74,
    track: 1.72,
    wheelRadius: 0.36,
    wheelWidth: 0.33,
    maxSteer: 0.55,
    suspension: { restLength: 0.26, springFront: 84000, springRear: 92000, damperBump: 4800, damperRebound: 6300, antiRollFront: 25000, antiRollRear: 17000 },
    tires: { mu: o.mu, rearLateral: 0.99 },
    aero: { cdA: 0.82, clA: 1.5, frontBalance: 0.42 },
    brakes: { torque: 2700 + T * 0.6, frontBias: 0.6, handbrakeTorque: 3400 },
    engine: {
      idleRpm: 1000,
      redlineRpm: 8800,
      torqueCurve: [[1000, T * 0.49], [3000, T * 0.83], [5000, T * 0.97], [7000, T], [8200, T * 0.9], [9000, T * 0.77]],
      engineBrakeNm: 120 + T * 0.04,
    },
    gearbox: { ratios: [3.1, 2.2, 1.7, 1.36, 1.13, 0.96, 0.82], reverse: 3.0, finalDrive, shiftTime: 0.05, efficiency: 0.9 },
    body: {
      length: 4.7,
      width: 1.96,
      rideHeight: 0.1,
      top: [[0, 0.62], [0.03, 0.9], [0.12, 0.95], [0.3, 0.95], [0.45, 0.9], [0.6, 0.78], [0.75, 0.66], [0.88, 0.56], [0.96, 0.47], [1, 0.38]],
      plan: [[0, 0.86], [0.05, 0.97], [0.2, 1], [0.45, 0.92], [0.7, 0.95], [0.9, 0.92], [0.97, 0.84], [1, 0.66]],
      flare: 0.07,
      fenderRise: 0.08,
      tumblehome: 0.13,
      cabin: { start: 0.32, end: 0.76, roofStart: 0.44, roofEnd: 0.56, roofHeight: 1.12, width: 0.74 },
      wing: o.wing ?? "gt",
      hoodVents: true,
      exhausts: 4,
      livery: o.livery,
    },
    colors: o.colors,
    stats: { topSpeedKmh: o.topKmh, zeroTo100: o.zeroTo100 },
    cylinders: 12,
    price: o.price,
    unlockLevel: o.unlockLevel,
    playerOnly: true,
    stars: o.stars,
    raceNumber: o.raceNumber,
  };
}

/**
 * Gold Car, from the user's photos: gold with black stripes over the top,
 * gold rims and wing, and glowing jet turbines in the hood, the sides and
 * the tail. The strongest car, with the most grip and downforce: it goes
 * where it is pointed, even at full speed. Open from level 1 for testing;
 * it gets its own level later, when the user says.
 */
function goldCar(): CarDef {
  const base = hypercar({
    id: "gold", name: "Gold Car", stars: 10, unlockLevel: 1, price: 1500000,
    tagline: "Ten stars of pure gold with jet turbines in the hood, the sides and the tail. The most power and the best grip in Roman Race: it goes exactly where you point it.",
    peakNm: 1650, topKmh: 460, zeroTo100: 1.8, mu: 1.6, mass: 1330,
    colors: { paint: "#e8bf4a", accent: "#141414", rim: "#d4af37", caliper: "#141414" }, livery: "stripes", raceNumber: 1,
  });
  return {
    ...base,
    maxSteer: 0.58,
    // A touch more grip at the rear than the front: it never spins.
    tires: { mu: 1.6, rearLateral: 1.03 },
    aero: { cdA: 0.8, clA: 2.1, frontBalance: 0.45 },
    brakes: { torque: 4300, frontBias: 0.58, handbrakeTorque: 3400 },
    body: {
      ...base.body,
      // As in the photos: the front fenders arch high over the wheels (they
      // cover the tyres), with the hood low between them; a taller nose.
      // A low, flat rear deck right over the tail lights (the rear photo).
      top: [[0, 0.74], [0.025, 0.8], [0.1, 0.84], [0.25, 0.88], [0.36, 0.92], [0.45, 0.9], [0.6, 0.79], [0.75, 0.69], [0.88, 0.6], [0.96, 0.52], [1, 0.44]],
      fenderRise: 0.27,
      // Only the front fenders rise high: no humps over the rear wheels.
      fenderRear: 0.15,
      // Its own big wing (TurboParts), as in the photos.
      wing: "none",
      // No vent panels on the hood: only the stripes and the turbines.
      hoodVents: false,
    },
    // Metallic, but lighter than the catalogue Gold, so it stays gold in the shade too.
    paintFinish: { metallic: 0.75, roughness: 0.26 },
    turbo: true,
  };
}

/**
 * Vampa, from the user's photo: a low orange wedge with a fighter-jet canopy,
 * black fins sweeping up past the tail, a scoop on the roof, a pulled-in
 * waist with black side pods and an orange blade behind each front wheel.
 * Open from level 1 for now, as the user asked.
 */
function vampa(): CarDef {
  const base = hypercar({
    id: "vampa", name: "Vampa", stars: 6.5, unlockLevel: 1, price: 250000,
    tagline: "Six and a half stars: a blaze of orange with a fighter-jet canopy, black fins and blades that slice the air. Glued to the road in fast corners.",
    peakNm: 815, topKmh: 370, zeroTo100: 2.2, mu: 1.32, mass: 1390,
    colors: { paint: "#ff7a1c", accent: "#141414", rim: "#17181a", caliper: "#ff7a1c" }, livery: "none", raceNumber: 25,
  });
  return {
    ...base,
    aero: { cdA: 0.84, clA: 1.75, frontBalance: 0.43 },
    body: {
      ...base.body,
      length: 4.2,
      width: 2.04,
      rideHeight: 0.09,
      // Low nose between high front fenders; the deck runs out flat to the tail.
      top: [[0, 0.74], [0.03, 0.8], [0.12, 0.84], [0.25, 0.86], [0.42, 0.85], [0.6, 0.77], [0.72, 0.69], [0.85, 0.57], [0.94, 0.47], [1, 0.37]],
      plan: [[0, 0.84], [0.05, 0.94], [0.2, 1], [0.5, 0.96], [0.8, 0.99], [0.92, 0.94], [0.97, 0.85], [1, 0.68]],
      fenderRise: 0.22,
      fenderRear: 0.32,
      tumblehome: 0.07,
      tuck: 0.14,
      // The canopy's tail is the engine cover: it runs down to the rear deck.
      cabin: { start: 0.1, end: 0.765, roofStart: 0.47, roofEnd: 0.53, roofHeight: 1.13, width: 0.72 },
      // Its own fins, exhausts and blades (BladeParts).
      wing: "none",
      exhausts: 0,
    },
    paintFinish: { metallic: 0.35, roughness: 0.24 },
    blade: true,
  };
}

/**
 * NEXUS R-1, from the user's picture: a midnight black Le Mans hypercar with
 * high front fenders, a teardrop canopy, neon strips and a big active wing.
 * Electric, good for 480 km/h (only AirTiger is faster), and it can fly for a few
 * seconds. Both, and that it is open from level 1, as the user asked.
 */
function nexus(): CarDef {
  const base = hypercar({
    id: "nexus", name: "NEXUS R-1", stars: 6, unlockLevel: 1, price: 220000,
    tagline: "A hypercar from tomorrow: black as midnight, lit by neon, good for 480 km/h. And when the road is full, it flies.",
    peakNm: 1200, topKmh: 480, zeroTo100: 2.3, mu: 1.32, mass: 1400,
    colors: { paint: "#232c4d", accent: "#2f7dff", rim: "#15171c", caliper: "#7c4dff" }, livery: "none", raceNumber: 1,
  });
  return {
    ...base,
    wheelRadius: 0.37,
    gearbox: { ...base.gearbox, finalDrive: 3.05 },
    aero: { cdA: 0.5, clA: 1.7, frontBalance: 0.43 },
    // (Instant torque: flat from standstill.)
    engine: { ...base.engine, torqueCurve: [[1000, 960], [3000, 1140], [5000, 1200], [7000, 1185], [8200, 1065], [9000, 900]], electric: true },
    cylinders: 0,
    body: {
      ...base.body,
      length: 4.72,
      width: 2.04,
      rideHeight: 0.085,
      // A nose that dives low between the high front fenders; a flat deck under the wing.
      top: [[0, 0.68], [0.03, 0.74], [0.12, 0.78], [0.25, 0.81], [0.42, 0.81], [0.6, 0.73], [0.72, 0.64], [0.85, 0.51], [0.94, 0.41], [1, 0.31]],
      plan: [[0, 0.88], [0.05, 0.97], [0.2, 1], [0.5, 0.94], [0.8, 0.99], [0.92, 0.95], [0.97, 0.84], [1, 0.6]],
      flare: 0.08,
      fenderRise: 0.25,
      fenderRear: 0.5,
      tumblehome: 0.1,
      tuck: 0.17,
      // A teardrop: the canopy runs out long towards the tail.
      cabin: { start: 0.14, end: 0.775, roofStart: 0.48, roofEnd: 0.55, roofHeight: 1.08, width: 0.66 },
      // Its own active wing and plasma nozzles (NexusParts).
      wing: "none",
      exhausts: 0,
      hoodVents: false,
    },
    paintFinish: { metallic: 0.7, roughness: 0.22 },
    nexus: true,
  };
}

/**
 * AirTiger, as the user asked: 20 stars, the fastest car of all, long, with a
 * front bumper that rises and rises and rises (TigerParts), and its own
 * weapon, Sleep. Open from level 1 for testing; the user wants it at level 5
 * later (Aurelia GT's level now).
 */
function airTiger(): CarDef {
  const base = hypercar({
    id: "airtiger", name: "AirTiger", stars: 20, unlockLevel: 1, price: 2000000,
    tagline: "Twenty stars: a long tiger with the wind in its fur, the fastest car in Roman Race. The faster it runs, the higher its bumper rises. Its own weapon puts rivals to bed.",
    peakNm: 1900, topKmh: 560, zeroTo100: 1.7, mu: 1.72, mass: 1340,
    colors: { paint: "#f78f12", accent: "#131313", rim: "#17181a", caliper: "#f6f1e4" }, livery: "tiger", raceNumber: 20,
  });
  return {
    ...base,
    wheelbase: 3.3,
    maxSteer: 0.6,
    tires: { mu: 1.72, rearLateral: 1.04 },
    aero: { cdA: 0.5, clA: 2.1, frontBalance: 0.44 },
    brakes: { torque: 4900, frontBias: 0.58, handbrakeTorque: 3400 },
    body: {
      ...base.body,
      length: 5.9,
      width: 2.02,
      rideHeight: 0.09,
      // Long and low: a nose that runs far out, and a long tail.
      top: [[0, 0.6], [0.025, 0.76], [0.1, 0.82], [0.25, 0.87], [0.42, 0.86], [0.58, 0.77], [0.72, 0.67], [0.86, 0.55], [0.95, 0.45], [1, 0.36]],
      plan: [[0, 0.78], [0.05, 0.9], [0.2, 1], [0.48, 0.93], [0.75, 0.98], [0.9, 0.93], [0.97, 0.84], [1, 0.66]],
      fenderRise: 0.16,
      fenderRear: 0.5,
      tuck: 0.08,
      cabin: { start: 0.24, end: 0.7, roofStart: 0.42, roofEnd: 0.52, roofHeight: 1.12, width: 0.72 },
      hoodVents: false,
    },
    paintFinish: { metallic: 0.35, roughness: 0.25 },
    tiger: true,
    slogan: "AirTiger",
  };
}

export const CARS: CarDef[] = [
  {
    id: "gladius",
    name: "Gladius HS",
    tagline: "Turbo front-drive hot hatch. Punchy, planted and forgiving.",
    carClass: "C",
    drive: "FWD",
    mass: 1150,
    frontWeight: 0.61,
    cogHeight: 0.5,
    wheelbase: 2.55,
    track: 1.52,
    wheelRadius: 0.31,
    wheelWidth: 0.21,
    maxSteer: 0.64,
    suspension: { restLength: 0.32, springFront: 36000, springRear: 30000, damperBump: 2600, damperRebound: 3600, antiRollFront: 9000, antiRollRear: 14000 },
    tires: { mu: 1.15, rearLateral: 1.0 },
    aero: { cdA: 0.68, clA: 0.12, frontBalance: 0.5 },
    brakes: { torque: 1700, frontBias: 0.66, handbrakeTorque: 2400 },
    engine: {
      idleRpm: 900,
      redlineRpm: 7000,
      torqueCurve: [[900, 180], [2000, 310], [3000, 385], [4500, 390], [6000, 345], [7200, 280]],
      engineBrakeNm: 70,
    },
    gearbox: { ratios: [3.3, 2.1, 1.5, 1.15, 0.92, 0.78], reverse: 3.2, finalDrive: 4.0, shiftTime: 0.12, efficiency: 0.88 },
    body: {
      length: 4.15,
      width: 1.75,
      rideHeight: 0.12,
      top: [[0, 0.6], [0.025, 0.8], [0.07, 0.88], [0.2, 0.9], [0.4, 0.88], [0.62, 0.84], [0.76, 0.78], [0.88, 0.71], [0.96, 0.61], [1, 0.5]],
      plan: [[0, 0.84], [0.04, 0.95], [0.18, 1], [0.5, 0.96], [0.75, 0.98], [0.9, 0.95], [0.97, 0.88], [1, 0.74]],
      flare: 0.04,
      fenderRise: 0.04,
      tumblehome: 0.12,
      cabin: { start: 0.07, end: 0.65, roofStart: 0.24, roofEnd: 0.47, roofHeight: 1.25, width: 0.82 },
      wing: "roof",
      hoodVents: false,
      exhausts: 2,
      livery: "slash",
    },
    colors: { paint: "#c0392b", accent: "#151515", rim: "#2b2d30", caliper: "#d63a2f" },
    stats: { topSpeedKmh: 262, zeroTo100: 4.9 },
    cylinders: 4,
    price: 0,
    unlockLevel: 1,
  },
  {
    id: "aurelia",
    name: "Aurelia GT",
    tagline: "Front-engine rear-drive grand tourer. Balanced and rewarding.",
    carClass: "B",
    drive: "RWD",
    mass: 1420,
    frontWeight: 0.52,
    cogHeight: 0.46,
    wheelbase: 2.65,
    track: 1.6,
    wheelRadius: 0.34,
    wheelWidth: 0.25,
    maxSteer: 0.58,
    suspension: { restLength: 0.3, springFront: 44000, springRear: 42000, damperBump: 3000, damperRebound: 4200, antiRollFront: 16000, antiRollRear: 10000 },
    tires: { mu: 1.15, rearLateral: 0.96 },
    aero: { cdA: 0.72, clA: 0.35, frontBalance: 0.45 },
    brakes: { torque: 1900, frontBias: 0.62, handbrakeTorque: 2600 },
    engine: {
      idleRpm: 850,
      redlineRpm: 7500,
      torqueCurve: [[850, 260], [2000, 380], [3500, 470], [5000, 500], [6500, 460], [7700, 380]],
      engineBrakeNm: 90,
    },
    gearbox: { ratios: [3.1, 2.15, 1.6, 1.25, 1.0, 0.82], reverse: 3.0, finalDrive: 3.55, shiftTime: 0.1, efficiency: 0.9 },
    body: {
      length: 4.55,
      width: 1.87,
      rideHeight: 0.12,
      top: [[0, 0.56], [0.025, 0.76], [0.07, 0.84], [0.16, 0.87], [0.3, 0.85], [0.45, 0.82], [0.6, 0.78], [0.78, 0.73], [0.9, 0.66], [0.97, 0.56], [1, 0.46]],
      plan: [[0, 0.82], [0.04, 0.93], [0.14, 0.99], [0.32, 0.96], [0.52, 0.94], [0.72, 0.97], [0.9, 0.95], [0.97, 0.86], [1, 0.7]],
      flare: 0.04,
      fenderRise: 0.06,
      tumblehome: 0.1,
      cabin: { start: 0.12, end: 0.64, roofStart: 0.34, roofEnd: 0.48, roofHeight: 1.24, width: 0.8 },
      wing: "ducktail",
      hoodVents: true,
      exhausts: 4,
      livery: "stripes",
    },
    colors: { paint: "#d4a017", accent: "#161616", rim: "#c9cdd2", caliper: "#e8c22e" },
    stats: { topSpeedKmh: 304, zeroTo100: 4.9 },
    cylinders: 6,
    price: 18000,
    unlockLevel: 5,
  },
  {
    id: "praetor",
    name: "Praetor R4",
    tagline: "All-wheel-drive rally-bred coupe. Huge traction, stable on any surface.",
    carClass: "A",
    drive: "AWD",
    mass: 1360,
    frontWeight: 0.56,
    cogHeight: 0.5,
    wheelbase: 2.6,
    track: 1.58,
    wheelRadius: 0.33,
    wheelWidth: 0.24,
    maxSteer: 0.6,
    suspension: { restLength: 0.34, springFront: 40000, springRear: 38000, damperBump: 2900, damperRebound: 4000, antiRollFront: 13000, antiRollRear: 13000 },
    tires: { mu: 1.13, rearLateral: 0.98 },
    aero: { cdA: 0.76, clA: 0.45, frontBalance: 0.45 },
    brakes: { torque: 1800, frontBias: 0.6, handbrakeTorque: 2800 },
    engine: {
      idleRpm: 950,
      redlineRpm: 7200,
      torqueCurve: [[950, 200], [2500, 380], [3500, 465], [5000, 470], [6500, 405], [7400, 340]],
      engineBrakeNm: 85,
    },
    gearbox: { ratios: [3.2, 2.2, 1.65, 1.3, 1.05, 0.86], reverse: 3.1, finalDrive: 3.7, shiftTime: 0.09, efficiency: 0.86 },
    body: {
      length: 4.3,
      width: 1.8,
      rideHeight: 0.15,
      top: [[0, 0.6], [0.025, 0.82], [0.08, 0.9], [0.22, 0.91], [0.42, 0.89], [0.62, 0.86], [0.78, 0.81], [0.9, 0.74], [0.97, 0.63], [1, 0.52]],
      plan: [[0, 0.86], [0.04, 0.95], [0.18, 0.99], [0.5, 0.93], [0.75, 0.98], [0.9, 0.96], [0.97, 0.88], [1, 0.76]],
      flare: 0.065,
      fenderRise: 0.05,
      tumblehome: 0.1,
      cabin: { start: 0.1, end: 0.65, roofStart: 0.27, roofEnd: 0.48, roofHeight: 1.33, width: 0.82 },
      wing: "gt",
      hoodVents: true,
      exhausts: 2,
      livery: "band",
    },
    colors: { paint: "#1f5fae", accent: "#f0f0f0", rim: "#d9d9d9", caliper: "#f2b705" },
    stats: { topSpeedKmh: 279, zeroTo100: 3.3 },
    cylinders: 5,
    price: 36000,
    unlockLevel: 11,
  },
  {
    id: "fiora",
    name: "Fiora S",
    tagline: "Light turbo rear-drive coupe. Agile, playful and easy to catch.",
    carClass: "D",
    drive: "RWD",
    mass: 1080,
    frontWeight: 0.52,
    cogHeight: 0.46,
    wheelbase: 2.45,
    track: 1.52,
    wheelRadius: 0.31,
    wheelWidth: 0.21,
    maxSteer: 0.64,
    suspension: { restLength: 0.3, springFront: 30000, springRear: 28000, damperBump: 2300, damperRebound: 3200, antiRollFront: 11000, antiRollRear: 7000 },
    tires: { mu: 1.12, rearLateral: 1.02 },
    aero: { cdA: 0.64, clA: 0.15, frontBalance: 0.48 },
    brakes: { torque: 1500, frontBias: 0.64, handbrakeTorque: 2200 },
    engine: {
      idleRpm: 850,
      redlineRpm: 7200,
      torqueCurve: [[850, 150], [2000, 240], [3000, 290], [4500, 295], [6000, 265], [7400, 215]],
      engineBrakeNm: 55,
    },
    gearbox: { ratios: [3.4, 2.15, 1.55, 1.2, 0.97, 0.8], reverse: 3.3, finalDrive: 3.9, shiftTime: 0.13, efficiency: 0.89 },
    body: {
      length: 4.2,
      width: 1.76,
      rideHeight: 0.12,
      top: [[0, 0.62], [0.03, 0.8], [0.1, 0.86], [0.25, 0.87], [0.5, 0.85], [0.7, 0.8], [0.85, 0.74], [0.95, 0.64], [1, 0.52]],
      plan: [[0, 0.86], [0.05, 0.96], [0.2, 1], [0.5, 0.97], [0.8, 0.98], [0.95, 0.9], [1, 0.76]],
      flare: 0.06,
      fenderRise: 0.05,
      tumblehome: 0.14,
      cabin: { start: 0.15, end: 0.6, roofStart: 0.27, roofEnd: 0.45, roofHeight: 1.24, width: 0.8 },
      wing: "ducktail",
      hoodVents: true,
      exhausts: 2,
      livery: "stripes",
    },
    colors: { paint: "#2f6d5a", accent: "#f1ead8", rim: "#3a3d42", caliper: "#e0b03a" },
    stats: { topSpeedKmh: 255, zeroTo100: 5.3 },
    cylinders: 4,
    price: 0,
    unlockLevel: 1,
  },
  {
    id: "centurion",
    name: "Centurion V8",
    tagline: "Big-block muscle coupe. Huge torque, a loose rear and a glorious roar.",
    carClass: "B",
    drive: "RWD",
    mass: 1650,
    frontWeight: 0.54,
    cogHeight: 0.52,
    wheelbase: 2.8,
    track: 1.6,
    wheelRadius: 0.35,
    wheelWidth: 0.27,
    maxSteer: 0.55,
    suspension: { restLength: 0.32, springFront: 48000, springRear: 44000, damperBump: 3300, damperRebound: 4600, antiRollFront: 18000, antiRollRear: 9000 },
    tires: { mu: 1.12, rearLateral: 0.95 },
    aero: { cdA: 0.82, clA: 0.15, frontBalance: 0.5 },
    brakes: { torque: 2000, frontBias: 0.62, handbrakeTorque: 2800 },
    engine: {
      idleRpm: 750,
      redlineRpm: 6800,
      torqueCurve: [[750, 380], [2000, 520], [3500, 600], [4800, 610], [6000, 550], [7000, 450]],
      engineBrakeNm: 110,
    },
    gearbox: { ratios: [2.9, 1.95, 1.45, 1.12, 0.9, 0.74], reverse: 2.9, finalDrive: 3.4, shiftTime: 0.12, efficiency: 0.88 },
    body: {
      length: 4.75,
      width: 1.86,
      rideHeight: 0.13,
      top: [[0, 0.66], [0.02, 0.86], [0.08, 0.92], [0.2, 0.93], [0.3, 0.92], [0.45, 0.9], [0.6, 0.88], [0.8, 0.86], [0.93, 0.83], [0.98, 0.76], [1, 0.64]],
      plan: [[0, 0.9], [0.05, 0.97], [0.2, 1], [0.5, 0.97], [0.8, 0.98], [0.95, 0.96], [1, 0.86]],
      flare: 0.035,
      fenderRise: 0.03,
      tumblehome: 0.1,
      cabin: { start: 0.1, end: 0.55, roofStart: 0.25, roofEnd: 0.44, roofHeight: 1.33, width: 0.8 },
      wing: "ducktail",
      hoodVents: true,
      exhausts: 2,
      livery: "stripes",
    },
    colors: { paint: "#ef6c00", accent: "#151515", rim: "#2a2a2c", caliper: "#d32f2f" },
    stats: { topSpeedKmh: 292, zeroTo100: 5.2 },
    cylinders: 8,
    price: 24000,
    unlockLevel: 7,
  },
  {
    id: "vesta",
    name: "Vesta E",
    tagline: "Silent all-wheel-drive electric coupe. Instant torque, heavy but planted.",
    carClass: "A",
    drive: "AWD",
    mass: 1850,
    frontWeight: 0.5,
    cogHeight: 0.45,
    wheelbase: 2.85,
    track: 1.64,
    wheelRadius: 0.35,
    wheelWidth: 0.26,
    maxSteer: 0.56,
    suspension: { restLength: 0.3, springFront: 52000, springRear: 52000, damperBump: 3600, damperRebound: 4800, antiRollFront: 17000, antiRollRear: 14000 },
    tires: { mu: 1.14, rearLateral: 0.98 },
    aero: { cdA: 0.62, clA: 0.2, frontBalance: 0.48 },
    brakes: { torque: 2100, frontBias: 0.6, handbrakeTorque: 2800 },
    engine: {
      idleRpm: 500,
      redlineRpm: 15000,
      torqueCurve: [[500, 640], [5000, 640], [8000, 480], [12000, 300], [15000, 220]],
      engineBrakeNm: 140,
      electric: true,
    },
    gearbox: { ratios: [1.0], reverse: 1.0, finalDrive: 9.0, shiftTime: 0.05, efficiency: 0.95 },
    body: {
      length: 4.6,
      width: 1.88,
      rideHeight: 0.13,
      top: [[0, 0.62], [0.025, 0.82], [0.08, 0.86], [0.2, 0.86], [0.45, 0.84], [0.62, 0.8], [0.8, 0.74], [0.92, 0.67], [0.98, 0.58], [1, 0.5]],
      plan: [[0, 0.84], [0.04, 0.95], [0.18, 1], [0.5, 0.96], [0.75, 0.98], [0.9, 0.95], [0.97, 0.87], [1, 0.72]],
      flare: 0.04,
      fenderRise: 0.04,
      tumblehome: 0.11,
      cabin: { start: 0.08, end: 0.7, roofStart: 0.28, roofEnd: 0.55, roofHeight: 1.3, width: 0.84 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "slash",
    },
    colors: { paint: "#e8eaed", accent: "#1e88e5", rim: "#3a3d42", caliper: "#1e88e5" },
    stats: { topSpeedKmh: 225, zeroTo100: 3.4 },
    cylinders: 0,
    price: 42000,
    unlockLevel: 13,
  },
  {
    id: "lupa",
    name: "Lupa GTR",
    tagline: "Mid-engine rear-drive supercar. Razor sharp, big downforce, no mercy.",
    carClass: "S",
    drive: "RWD",
    mass: 1380,
    frontWeight: 0.42,
    cogHeight: 0.44,
    wheelbase: 2.65,
    track: 1.66,
    wheelRadius: 0.35,
    wheelWidth: 0.3,
    maxSteer: 0.55,
    suspension: { restLength: 0.26, springFront: 70000, springRear: 80000, damperBump: 4200, damperRebound: 5600, antiRollFront: 22000, antiRollRear: 14000 },
    tires: { mu: 1.24, rearLateral: 0.98 },
    aero: { cdA: 0.78, clA: 1.0, frontBalance: 0.4 },
    brakes: { torque: 2400, frontBias: 0.6, handbrakeTorque: 3000 },
    engine: {
      idleRpm: 1000,
      redlineRpm: 8500,
      torqueCurve: [[1000, 300], [3000, 520], [5000, 600], [6500, 620], [8000, 560], [8700, 480]],
      engineBrakeNm: 110,
    },
    gearbox: { ratios: [3.0, 2.15, 1.65, 1.32, 1.1, 0.93, 0.8], reverse: 3.0, finalDrive: 3.5, shiftTime: 0.07, efficiency: 0.9 },
    body: {
      length: 4.5,
      width: 1.9,
      rideHeight: 0.11,
      top: [[0, 0.6], [0.03, 0.85], [0.1, 0.92], [0.25, 0.93], [0.4, 0.9], [0.55, 0.82], [0.7, 0.72], [0.85, 0.64], [0.95, 0.55], [1, 0.44]],
      plan: [[0, 0.86], [0.05, 0.97], [0.2, 1], [0.45, 0.93], [0.7, 0.95], [0.9, 0.92], [0.97, 0.84], [1, 0.68]],
      flare: 0.06,
      fenderRise: 0.07,
      tumblehome: 0.12,
      cabin: { start: 0.3, end: 0.74, roofStart: 0.42, roofEnd: 0.56, roofHeight: 1.17, width: 0.78 },
      wing: "gt",
      hoodVents: true,
      exhausts: 2,
      livery: "stripes",
    },
    colors: { paint: "#7b1e1e", accent: "#f2f2f2", rim: "#1c1c1e", caliper: "#f2b705" },
    stats: { topSpeedKmh: 325, zeroTo100: 3.7 },
    cylinders: 8,
    price: 85000,
    unlockLevel: 14,
  },
  {
    id: "vulcano",
    name: "Vulcano Hyper",
    tagline: "All-wheel-drive hypercar with a V12 and a wing like a cathedral roof.",
    carClass: "S",
    drive: "AWD",
    mass: 1450,
    frontWeight: 0.43,
    cogHeight: 0.42,
    wheelbase: 2.72,
    track: 1.7,
    wheelRadius: 0.36,
    wheelWidth: 0.32,
    maxSteer: 0.55,
    suspension: { restLength: 0.26, springFront: 80000, springRear: 88000, damperBump: 4600, damperRebound: 6000, antiRollFront: 24000, antiRollRear: 16000 },
    tires: { mu: 1.28, rearLateral: 0.99 },
    aero: { cdA: 0.85, clA: 1.5, frontBalance: 0.42 },
    brakes: { torque: 2700, frontBias: 0.6, handbrakeTorque: 3200 },
    engine: {
      idleRpm: 1000,
      redlineRpm: 8800,
      torqueCurve: [[1000, 380], [3000, 650], [5000, 760], [7000, 780], [8200, 700], [9000, 600]],
      engineBrakeNm: 120,
    },
    gearbox: { ratios: [3.1, 2.2, 1.7, 1.36, 1.13, 0.96, 0.82], reverse: 3.0, finalDrive: 3.4, shiftTime: 0.06, efficiency: 0.88 },
    body: {
      length: 4.65,
      width: 1.94,
      rideHeight: 0.1,
      top: [[0, 0.62], [0.03, 0.9], [0.12, 0.95], [0.3, 0.95], [0.45, 0.9], [0.6, 0.78], [0.75, 0.66], [0.88, 0.56], [0.96, 0.47], [1, 0.38]],
      plan: [[0, 0.86], [0.05, 0.97], [0.2, 1], [0.45, 0.92], [0.7, 0.95], [0.9, 0.92], [0.97, 0.84], [1, 0.66]],
      flare: 0.07,
      fenderRise: 0.08,
      tumblehome: 0.13,
      cabin: { start: 0.32, end: 0.76, roofStart: 0.44, roofEnd: 0.56, roofHeight: 1.13, width: 0.74 },
      wing: "gt",
      hoodVents: true,
      exhausts: 4,
      livery: "band",
    },
    colors: { paint: "#1b1b1b", accent: "#e53935", rim: "#9a9ea3", caliper: "#e53935" },
    stats: { topSpeedKmh: 345, zeroTo100: 2.3 },
    cylinders: 12,
    price: 130000,
    unlockLevel: 15,
  },
  {
    id: "titan",
    name: "Titan Monster",
    tagline: "Monster truck on giant tires. Heavy as a war elephant: whatever it hits goes flying.",
    carClass: "A",
    drive: "AWD",
    mass: 4400,
    frontWeight: 0.5,
    cogHeight: 1.15,
    wheelbase: 3.4,
    track: 2.75,
    wheelRadius: 0.85,
    wheelWidth: 0.82,
    maxSteer: 0.6,
    suspension: { restLength: 0.45, springFront: 70000, springRear: 70000, damperBump: 7000, damperRebound: 10000, antiRollFront: 50000, antiRollRear: 46000 },
    tires: { mu: 1.05, rearLateral: 1.0 },
    aero: { cdA: 3.2, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 9000, frontBias: 0.6, handbrakeTorque: 9000 },
    engine: {
      idleRpm: 900,
      redlineRpm: 6000,
      torqueCurve: [[900, 900], [2500, 1500], [4000, 1650], [5000, 1550], [6200, 1300]],
      engineBrakeNm: 250,
    },
    gearbox: { ratios: [4.2, 3.0, 2.3, 1.83], reverse: 4.0, finalDrive: 5.0, shiftTime: 0.2, efficiency: 0.85 },
    body: {
      length: 5.4,
      width: 2.5,
      rideHeight: 1.15,
      top: [[0, 1.86], [0.04, 1.98], [0.3, 2.0], [0.38, 2.01], [0.62, 2.03], [0.8, 1.99], [0.95, 1.9], [1, 1.76]],
      plan: [[0, 0.9], [0.04, 0.97], [0.2, 1], [0.5, 0.98], [0.8, 0.99], [0.95, 0.95], [1, 0.86]],
      flare: 0.06,
      fenderRise: 0.06,
      tumblehome: 0.06,
      cabin: { start: 0.37, end: 0.67, roofStart: 0.43, roofEnd: 0.6, roofHeight: 2.75, width: 0.86 },
      wing: "none",
      hoodVents: true,
      exhausts: 0,
      livery: "band",
      collision: { bottom: 0.5, width: 3.4 },
    },
    colors: { paint: "#2e7d32", accent: "#ffca28", rim: "#c9ccd1", caliper: "#ffca28" },
    stats: { topSpeedKmh: 210, zeroTo100: 4.3 },
    cylinders: 8,
    price: 0,
    unlockLevel: 1,
    special: "monster",
    playerOnly: true,
    knockback: 0.55,
  },
  {
    id: "squalo",
    name: "Squalo Jet",
    tagline: "A shark on wheels with an electric jet heart: silent, slippery and quick off the line.",
    carClass: "S",
    drive: "AWD",
    mass: 1300,
    frontWeight: 0.45,
    cogHeight: 0.42,
    wheelbase: 2.8,
    track: 1.68,
    wheelRadius: 0.35,
    wheelWidth: 0.3,
    maxSteer: 0.55,
    suspension: { restLength: 0.26, springFront: 80000, springRear: 86000, damperBump: 4600, damperRebound: 6000, antiRollFront: 24000, antiRollRear: 17000 },
    tires: { mu: 1.22, rearLateral: 1.0 },
    aero: { cdA: 0.55, clA: 1.1, frontBalance: 0.45 },
    brakes: { torque: 3000, frontBias: 0.6, handbrakeTorque: 3200 },
    engine: {
      idleRpm: 600,
      redlineRpm: 16500,
      torqueCurve: [[600, 410], [9000, 410], [12500, 305], [16800, 218]],
      engineBrakeNm: 120,
      electric: true,
    },
    gearbox: { ratios: [2.6, 1.75, 1.3, 1.02], reverse: 2.6, finalDrive: 5.6, shiftTime: 0.05, efficiency: 0.93 },
    body: {
      length: 4.9,
      width: 1.9,
      rideHeight: 0.1,
      top: [[0, 0.5], [0.05, 0.66], [0.2, 0.84], [0.4, 0.95], [0.6, 0.92], [0.8, 0.78], [0.93, 0.6], [1, 0.4]],
      plan: [[0, 0.42], [0.06, 0.66], [0.2, 0.92], [0.45, 1], [0.7, 0.97], [0.88, 0.82], [0.96, 0.6], [1, 0.32]],
      flare: 0.05,
      fenderRise: 0.03,
      tumblehome: 0.16,
      cabin: { start: 0.45, end: 0.72, roofStart: 0.52, roofEnd: 0.62, roofHeight: 1.18, width: 0.6 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "band",
    },
    colors: { paint: "#5d7a8c", accent: "#eef3f6", rim: "#d6dade", caliper: "#29b6f6" },
    stats: { topSpeedKmh: 364, zeroTo100: 2.4 },
    cylinders: 0,
    price: 0,
    unlockLevel: 1,
    special: "shark",
    playerOnly: true,
  },
  {
    id: "pipistrello",
    name: "Pipistrello",
    tagline: "Matte-black night hunter with bat-wing fins and a turbine heart. Sharp, quick and quiet.",
    carClass: "S",
    drive: "AWD",
    mass: 1250,
    frontWeight: 0.46,
    cogHeight: 0.38,
    wheelbase: 2.9,
    track: 1.74,
    wheelRadius: 0.36,
    wheelWidth: 0.33,
    maxSteer: 0.6,
    suspension: { restLength: 0.26, springFront: 90000, springRear: 96000, damperBump: 5000, damperRebound: 6600, antiRollFront: 26000, antiRollRear: 19000 },
    tires: { mu: 1.25, rearLateral: 1.0 },
    aero: { cdA: 0.5, clA: 1.2, frontBalance: 0.45 },
    brakes: { torque: 3400, frontBias: 0.6, handbrakeTorque: 3400 },
    engine: {
      idleRpm: 600,
      redlineRpm: 16500,
      torqueCurve: [[600, 425], [9000, 425], [12500, 326], [16800, 241]],
      engineBrakeNm: 130,
      electric: true,
    },
    gearbox: { ratios: [2.5, 1.7, 1.28, 1.02], reverse: 2.5, finalDrive: 5.4, shiftTime: 0.04, efficiency: 0.94 },
    body: {
      length: 5.0,
      width: 2.0,
      rideHeight: 0.1,
      top: [[0, 0.62], [0.04, 0.8], [0.15, 0.86], [0.3, 0.88], [0.45, 0.84], [0.6, 0.7], [0.75, 0.6], [0.9, 0.52], [0.97, 0.44], [1, 0.36]],
      plan: [[0, 0.8], [0.05, 0.95], [0.2, 1], [0.45, 0.94], [0.7, 0.92], [0.88, 0.82], [0.96, 0.62], [1, 0.4]],
      flare: 0.08,
      fenderRise: 0.09,
      tumblehome: 0.18,
      cabin: { start: 0.36, end: 0.6, roofStart: 0.44, roofEnd: 0.52, roofHeight: 1.08, width: 0.62 },
      wing: "none",
      hoodVents: true,
      exhausts: 0,
      livery: "slash",
    },
    colors: { paint: "#141518", accent: "#2b2e34", rim: "#151517", caliper: "#ff8f00" },
    stats: { topSpeedKmh: 389, zeroTo100: 2.4 },
    cylinders: 0,
    price: 0,
    unlockLevel: 1,
    special: "bat",
    playerOnly: true,
  },
  {
    // From a kid's garage drawing: a boxy hot rod with flames, a coin badge,
    // a blue glass house at the back and a "SPORT" cannon on the hood.
    id: "grsport",
    name: "gRSport JSJ",
    tagline: "Boxy flame-painted bruiser with a sport cannon on the hood. Fast: max%. Nothing on the road is faster or stronger.",
    carClass: "S",
    drive: "AWD",
    mass: 1420,
    frontWeight: 0.47,
    cogHeight: 0.46,
    wheelbase: 2.8,
    track: 1.78,
    wheelRadius: 0.43,
    wheelWidth: 0.36,
    maxSteer: 0.58,
    suspension: { restLength: 0.28, springFront: 86000, springRear: 92000, damperBump: 5000, damperRebound: 6500, antiRollFront: 26000, antiRollRear: 18000 },
    tires: { mu: 1.48, rearLateral: 1.0 },
    aero: { cdA: 0.7, clA: 1.6, frontBalance: 0.45 },
    brakes: { torque: 3200, frontBias: 0.6, handbrakeTorque: 3400 },
    engine: {
      idleRpm: 900,
      redlineRpm: 8400,
      torqueCurve: [[900, 690], [3000, 1090], [5500, 1200], [7500, 1145], [8600, 985]],
      engineBrakeNm: 140,
    },
    gearbox: { ratios: [3.0, 2.15, 1.66, 1.34, 1.12, 0.95, 0.82], reverse: 3.0, finalDrive: 3.5, shiftTime: 0.05, efficiency: 0.9 },
    body: {
      length: 4.6,
      width: 2.0,
      rideHeight: 0.16,
      top: [[0, 0.9], [0.025, 1.0], [0.1, 1.02], [0.5, 1.02], [0.9, 1.0], [0.97, 0.96], [1, 0.84]],
      plan: [[0, 0.9], [0.03, 0.98], [0.15, 1], [0.85, 1], [0.97, 0.97], [1, 0.9]],
      flare: 0.05,
      fenderRise: 0.03,
      tumblehome: 0.06,
      cabin: { start: 0.06, end: 0.5, roofStart: 0.1, roofEnd: 0.36, roofHeight: 1.52, width: 0.8 },
      wing: "none",
      hoodVents: false,
      exhausts: 2,
      livery: "flames",
    },
    colors: { paint: "#f1eee6", accent: "#ff6d00", rim: "#161616", caliper: "#ffc107" },
    stats: { topSpeedKmh: 441, zeroTo100: 1.9 },
    cylinders: 8,
    price: 3559,
    unlockLevel: 8,
    special: "sport",
    playerOnly: true,
    secret: true,
  },
  {
    // Working machines: heavy, slow-ish and great fun to push other cars around with.
    id: "trattore",
    name: "Trattore Bruno",
    tagline: "Farm tractor with giant rear tyres and a diesel that never gives up. Ploughs through anything.",
    carClass: "D",
    drive: "RWD",
    mass: 2600,
    frontWeight: 0.42,
    cogHeight: 0.9,
    wheelbase: 2.4,
    track: 2.1,
    wheelRadius: 0.5,
    wheelWidth: 0.4,
    maxSteer: 0.62,
    suspension: { restLength: 0.32, springFront: 60000, springRear: 64000, damperBump: 5200, damperRebound: 7000, antiRollFront: 36000, antiRollRear: 32000 },
    tires: { mu: 1.08, rearLateral: 1.0 },
    aero: { cdA: 1.6, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 5200, frontBias: 0.55, handbrakeTorque: 6000 },
    engine: {
      idleRpm: 750,
      redlineRpm: 2700,
      torqueCurve: [[750, 620], [1400, 900], [2000, 960], [2500, 860], [2900, 700]],
      engineBrakeNm: 260,
    },
    gearbox: { ratios: [4.0, 2.7, 1.9, 1.4, 1.08, 0.85], reverse: 4.0, finalDrive: 4.4, shiftTime: 0.25, efficiency: 0.86 },
    body: {
      length: 3.9,
      width: 1.3,
      rideHeight: 0.55,
      top: [[0, 1.42], [0.04, 1.5], [0.3, 1.52], [0.5, 1.5], [0.9, 1.44], [0.97, 1.36], [1, 1.2]],
      plan: [[0, 0.96], [0.05, 1], [0.4, 1], [0.5, 0.74], [0.9, 0.7], [0.98, 0.66], [1, 0.58]],
      flare: 0,
      fenderRise: 0,
      tumblehome: 0.03,
      cabin: { start: 0.06, end: 0.46, roofStart: 0.1, roofEnd: 0.42, roofHeight: 2.85, width: 0.98 },
      wing: "none",
      hoodVents: true,
      exhausts: 0,
      livery: "band",
      collision: { bottom: 0.45, width: 2.6 },
    },
    colors: { paint: "#2e8b3a", accent: "#f2c230", rim: "#f2c230", caliper: "#333333" },
    stats: { topSpeedKmh: 136, zeroTo100: 7.8 },
    cylinders: 6,
    price: 6000,
    unlockLevel: 4,
    special: "tractor",
    playerOnly: true,
    knockback: 0.35,
  },
  {
    id: "muletto",
    name: "Muletto Ercole",
    tagline: "Electric forklift with a lifting mast and steel forks. Lifts two tonnes, shoves anything in its way.",
    carClass: "D",
    drive: "RWD",
    mass: 2400,
    frontWeight: 0.45,
    cogHeight: 0.6,
    wheelbase: 1.65,
    track: 1.12,
    wheelRadius: 0.31,
    wheelWidth: 0.24,
    maxSteer: 0.7,
    suspension: { restLength: 0.18, springFront: 90000, springRear: 90000, damperBump: 6000, damperRebound: 8000, antiRollFront: 40000, antiRollRear: 40000 },
    tires: { mu: 1.05, rearLateral: 0.98 },
    aero: { cdA: 1.4, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 2600, frontBias: 0.55, handbrakeTorque: 3200 },
    engine: {
      idleRpm: 500,
      redlineRpm: 9000,
      torqueCurve: [[500, 360], [4000, 360], [6500, 270], [9000, 190]],
      engineBrakeNm: 120,
      electric: true,
    },
    gearbox: { ratios: [1.0], reverse: 1.0, finalDrive: 8.4, shiftTime: 0.05, efficiency: 0.92 },
    body: {
      length: 2.7,
      width: 1.16,
      rideHeight: 0.1,
      top: [[0, 0.95], [0.04, 1.08], [0.2, 1.12], [0.3, 1.04], [0.75, 0.98], [0.95, 0.96], [1, 0.86]],
      plan: [[0, 0.92], [0.06, 1], [0.94, 1], [1, 0.94]],
      flare: 0,
      fenderRise: 0,
      tumblehome: 0.02,
      cabin: { start: 0.28, end: 0.78, roofStart: 0.32, roofEnd: 0.74, roofHeight: 2.15, width: 0.92 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "band",
    },
    colors: { paint: "#f4a300", accent: "#1b1b1b", rim: "#d8d8d8", caliper: "#333333" },
    stats: { topSpeedKmh: 125, zeroTo100: 8.7 },
    cylinders: 0,
    price: 5000,
    unlockLevel: 2,
    special: "forklift",
    playerOnly: true,
    knockback: 0.3,
  },
  {
    id: "betoniera",
    name: "Betoniera Turbo",
    tagline: "Cement mixer truck with a spinning drum on its back. Six tonnes of momentum: do not stand in front of it.",
    carClass: "C",
    drive: "RWD",
    mass: 6000,
    frontWeight: 0.42,
    cogHeight: 1.15,
    wheelbase: 4.2,
    track: 2.05,
    wheelRadius: 0.54,
    wheelWidth: 0.36,
    maxSteer: 0.55,
    suspension: { restLength: 0.32, springFront: 140000, springRear: 160000, damperBump: 11000, damperRebound: 15000, antiRollFront: 90000, antiRollRear: 90000 },
    tires: { mu: 1.05, rearLateral: 1.0 },
    aero: { cdA: 3.4, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 11000, frontBias: 0.55, handbrakeTorque: 12000 },
    engine: {
      idleRpm: 650,
      redlineRpm: 2500,
      torqueCurve: [[650, 1500], [1200, 2600], [1700, 2800], [2200, 2500], [2600, 2100]],
      engineBrakeNm: 600,
    },
    gearbox: { ratios: [5.0, 3.4, 2.4, 1.75, 1.3, 1.0, 0.8], reverse: 5.0, finalDrive: 3.6, shiftTime: 0.3, efficiency: 0.85 },
    body: {
      length: 7.4,
      width: 2.45,
      rideHeight: 0.62,
      top: [[0, 1.28], [0.05, 1.32], [0.7, 1.32], [0.72, 1.7], [0.95, 1.72], [0.98, 1.6], [1, 1.38]],
      plan: [[0, 0.9], [0.04, 0.96], [0.68, 0.96], [0.72, 1], [0.97, 1], [1, 0.94]],
      flare: 0.02,
      fenderRise: 0,
      tumblehome: 0.02,
      cabin: { start: 0.72, end: 0.96, roofStart: 0.74, roofEnd: 0.9, roofHeight: 3.05, width: 0.96 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "band",
      collision: { bottom: 0.5, width: 2.45 },
      extraAxles: [-0.42],
    },
    colors: { paint: "#f5f5f2", accent: "#e65100", rim: "#c9ccd1", caliper: "#333333" },
    stats: { topSpeedKmh: 177, zeroTo100: 7.5 },
    cylinders: 6,
    price: 14000,
    unlockLevel: 9,
    special: "mixer",
    playerOnly: true,
    knockback: 0.5,
  },
  {
    id: "rullo",
    name: "Rullo Schiacciasassi",
    tagline: "Road roller with a giant steel drum up front. Whatever it runs over comes out flat.",
    carClass: "D",
    drive: "RWD",
    mass: 5200,
    frontWeight: 0.5,
    cogHeight: 1.0,
    wheelbase: 3.0,
    track: 1.9,
    wheelRadius: 0.7,
    wheelWidth: 0.42,
    maxSteer: 0.55,
    suspension: { restLength: 0.22, springFront: 160000, springRear: 160000, damperBump: 12000, damperRebound: 16000, antiRollFront: 90000, antiRollRear: 90000 },
    tires: { mu: 1.06, rearLateral: 1.0 },
    aero: { cdA: 3.0, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 10000, frontBias: 0.55, handbrakeTorque: 11000 },
    engine: {
      idleRpm: 700,
      redlineRpm: 2600,
      torqueCurve: [[700, 1400], [1300, 2200], [1800, 2300], [2300, 2000], [2700, 1700]],
      engineBrakeNm: 500,
    },
    gearbox: { ratios: [4.6, 3.0, 2.1, 1.5, 1.12, 0.9], reverse: 4.6, finalDrive: 5.8, shiftTime: 0.3, efficiency: 0.85 },
    body: {
      length: 3.6,
      width: 1.9,
      rideHeight: 0.6,
      top: [[0, 1.55], [0.06, 1.65], [0.5, 1.68], [0.58, 1.86], [0.95, 1.86], [1, 1.76]],
      plan: [[0, 0.92], [0.05, 1], [0.5, 1], [0.6, 0.5], [1, 0.48]],
      flare: 0,
      fenderRise: 0,
      tumblehome: 0.03,
      cabin: { start: 0.1, end: 0.5, roofStart: 0.14, roofEnd: 0.46, roofHeight: 3.0, width: 0.9 },
      wing: "none",
      hoodVents: true,
      exhausts: 0,
      livery: "stripes",
      collision: { bottom: 0.4, width: 2.4 },
    },
    colors: { paint: "#ffc107", accent: "#212121", rim: "#3a3d42", caliper: "#333333" },
    stats: { topSpeedKmh: 131, zeroTo100: 8.2 },
    cylinders: 4,
    price: 9000,
    unlockLevel: 6,
    special: "roller",
    playerOnly: true,
    knockback: 0.6,
  },
  {
    id: "pompiere",
    name: "Pompiere Vesuvio",
    tagline: "Fire engine with a turntable ladder and flashing beacons. Clear the road: it is on its way.",
    carClass: "C",
    drive: "RWD",
    mass: 4800,
    frontWeight: 0.45,
    cogHeight: 1.05,
    wheelbase: 4.0,
    track: 2.0,
    wheelRadius: 0.52,
    wheelWidth: 0.34,
    maxSteer: 0.55,
    suspension: { restLength: 0.3, springFront: 120000, springRear: 130000, damperBump: 9500, damperRebound: 13000, antiRollFront: 80000, antiRollRear: 76000 },
    tires: { mu: 1.08, rearLateral: 1.0 },
    aero: { cdA: 3.0, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 9500, frontBias: 0.58, handbrakeTorque: 10000 },
    engine: {
      idleRpm: 650,
      redlineRpm: 2800,
      torqueCurve: [[650, 1500], [1200, 2500], [1800, 2700], [2400, 2400], [2900, 2000]],
      engineBrakeNm: 520,
    },
    gearbox: { ratios: [4.6, 3.1, 2.2, 1.6, 1.22, 0.98, 0.8], reverse: 4.6, finalDrive: 3.3, shiftTime: 0.25, efficiency: 0.86 },
    body: {
      length: 7.6,
      width: 2.45,
      rideHeight: 0.5,
      top: [[0, 2.1], [0.03, 2.25], [0.7, 2.25], [0.73, 1.75], [0.93, 1.75], [0.98, 1.6], [1, 1.35]],
      plan: [[0, 0.94], [0.03, 1], [0.97, 1], [1, 0.95]],
      flare: 0.01,
      fenderRise: 0,
      tumblehome: 0.02,
      cabin: { start: 0.73, end: 0.96, roofStart: 0.75, roofEnd: 0.9, roofHeight: 2.95, width: 0.96 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "band",
      collision: { bottom: 0.45, width: 2.45 },
    },
    colors: { paint: "#c8102e", accent: "#f5f5f5", rim: "#d6dade", caliper: "#333333" },
    stats: { topSpeedKmh: 208, zeroTo100: 6.3 },
    cylinders: 6,
    price: 20000,
    unlockLevel: 12,
    special: "firetruck",
    playerOnly: true,
    knockback: 0.45,
  },
  {
    // From a drawing: a big teal car with a party going on on its roof.
    id: "erbro",
    name: "ERBRO",
    tagline: "Big teal party car with a dance floor on the roof, a DJ and a crowd that never stops dancing. Medium speed, maximum fun.",
    carClass: "C",
    drive: "RWD",
    mass: 1850,
    frontWeight: 0.5,
    cogHeight: 0.72,
    wheelbase: 3.05,
    track: 1.7,
    wheelRadius: 0.35,
    wheelWidth: 0.25,
    maxSteer: 0.6,
    suspension: { restLength: 0.3, springFront: 52000, springRear: 56000, damperBump: 3800, damperRebound: 5200, antiRollFront: 22000, antiRollRear: 18000 },
    tires: { mu: 1.12, rearLateral: 1.0 },
    aero: { cdA: 1.3, clA: 0.1, frontBalance: 0.5 },
    brakes: { torque: 2400, frontBias: 0.62, handbrakeTorque: 2800 },
    engine: {
      idleRpm: 800,
      redlineRpm: 6400,
      torqueCurve: [[800, 300], [2000, 470], [3500, 520], [5000, 500], [6000, 450], [6600, 390]],
      engineBrakeNm: 90,
    },
    gearbox: { ratios: [3.2, 2.1, 1.52, 1.18, 0.95, 0.78], reverse: 3.1, finalDrive: 3.7, shiftTime: 0.14, efficiency: 0.88 },
    body: {
      length: 5.1,
      width: 1.95,
      rideHeight: 0.16,
      top: [[0, 0.92], [0.03, 1.04], [0.12, 1.08], [0.6, 1.08], [0.8, 1.02], [0.92, 0.92], [1, 0.72]],
      plan: [[0, 0.9], [0.04, 0.98], [0.15, 1], [0.85, 1], [0.95, 0.95], [1, 0.84]],
      flare: 0.03,
      fenderRise: 0.02,
      tumblehome: 0.06,
      cabin: { start: 0.05, end: 0.78, roofStart: 0.09, roofEnd: 0.7, roofHeight: 1.82, width: 0.94 },
      wing: "none",
      hoodVents: false,
      exhausts: 2,
      livery: "band",
    },
    colors: { paint: "#17a5ab", accent: "#4b2a8c", rim: "#e53935", caliper: "#e53935" },
    stats: { topSpeedKmh: 233, zeroTo100: 5.2 },
    cylinders: 8,
    price: 7500,
    unlockLevel: 3,
    special: "party",
    playerOnly: true,
    raceNumber: 1,
  },
  {
    // A battle tank on treads: heavy, slow to stop and very hard to push
    // around. Its cannon fires the Rocket (its own weapon).
    id: "tank",
    name: "Tank",
    tagline: "Armoured tank on steel treads with a turret and a long cannon. Medium speed, but nothing pushes it around, and its rocket wrecks the car ahead.",
    carClass: "C",
    drive: "AWD",
    mass: 7000,
    frontWeight: 0.5,
    cogHeight: 0.85,
    wheelbase: 3.7,
    track: 2.5,
    wheelRadius: 0.45,
    wheelWidth: 0.5,
    maxSteer: 0.55,
    suspension: { restLength: 0.25, springFront: 190000, springRear: 190000, damperBump: 15000, damperRebound: 20000, antiRollFront: 120000, antiRollRear: 120000 },
    tires: { mu: 1.12, rearLateral: 1.0 },
    aero: { cdA: 3.1, clA: 0, frontBalance: 0.5 },
    brakes: { torque: 14000, frontBias: 0.5, handbrakeTorque: 14000 },
    engine: {
      idleRpm: 650,
      redlineRpm: 2900,
      torqueCurve: [[650, 2300], [1200, 3700], [1800, 4000], [2400, 3600], [3000, 3000]],
      engineBrakeNm: 800,
    },
    gearbox: { ratios: [4.4, 3.0, 2.15, 1.6, 1.22, 0.98, 0.8], reverse: 4.4, finalDrive: 2.95, shiftTime: 0.25, efficiency: 0.86 },
    body: {
      length: 6.3,
      width: 2.2,
      rideHeight: 0.45,
      top: [[0, 1.2], [0.03, 1.38], [0.78, 1.42], [0.96, 1.05], [1, 0.9]],
      plan: [[0, 0.94], [0.03, 1], [0.96, 1], [1, 0.9]],
      flare: 0,
      fenderRise: 0,
      tumblehome: 0.04,
      cabin: { start: 0.38, end: 0.68, roofStart: 0.42, roofEnd: 0.64, roofHeight: 1.72, width: 0.55 },
      wing: "none",
      hoodVents: false,
      exhausts: 0,
      livery: "band",
      collision: { bottom: 0.4, width: 3.1 },
    },
    colors: { paint: "#5b6b2e", accent: "#2f3a1c", rim: "#3a3d42", caliper: "#333333" },
    stats: { topSpeedKmh: 212, zeroTo100: 5.4 },
    cylinders: 12,
    price: 16000,
    unlockLevel: 10,
    special: "tank",
    playerOnly: true,
    knockback: 0.8,
  },
  {
    // Ocean: a deep-blue car with "You are in the ocean" on its doors.
    // Its look and its Ocean mode come later (the user will show them).
    // Later, on the user's word: level 20 and hidden as "coming soon".
    id: "ocean",
    name: "Ocean",
    tagline: "Deep-blue car from the sea. It says it on its doors: you are in the ocean.",
    carClass: "C",
    drive: "FWD",
    mass: 1150,
    frontWeight: 0.6,
    cogHeight: 0.5,
    wheelbase: 2.55,
    track: 1.52,
    wheelRadius: 0.31,
    wheelWidth: 0.21,
    maxSteer: 0.64,
    suspension: { restLength: 0.32, springFront: 36000, springRear: 30000, damperBump: 2600, damperRebound: 3600, antiRollFront: 9000, antiRollRear: 14000 },
    tires: { mu: 1.15, rearLateral: 1.0 },
    aero: { cdA: 0.68, clA: 0.12, frontBalance: 0.5 },
    brakes: { torque: 1700, frontBias: 0.66, handbrakeTorque: 2400 },
    engine: {
      idleRpm: 900,
      redlineRpm: 7000,
      torqueCurve: [[900, 215], [2000, 370], [3000, 460], [4500, 470], [6000, 415], [7200, 335]],
      engineBrakeNm: 70,
    },
    gearbox: { ratios: [3.3, 2.1, 1.5, 1.15, 0.92, 0.78], reverse: 3.2, finalDrive: 4.0, shiftTime: 0.12, efficiency: 0.88 },
    body: {
      length: 4.2,
      width: 1.78,
      rideHeight: 0.12,
      top: [[0, 0.6], [0.025, 0.8], [0.07, 0.88], [0.2, 0.9], [0.4, 0.88], [0.62, 0.84], [0.76, 0.78], [0.88, 0.71], [0.96, 0.61], [1, 0.5]],
      plan: [[0, 0.84], [0.04, 0.95], [0.18, 1], [0.5, 0.96], [0.75, 0.98], [0.9, 0.95], [0.97, 0.88], [1, 0.74]],
      flare: 0.04,
      fenderRise: 0.04,
      tumblehome: 0.12,
      cabin: { start: 0.07, end: 0.65, roofStart: 0.24, roofEnd: 0.47, roofHeight: 1.25, width: 0.82 },
      wing: "roof",
      hoodVents: false,
      exhausts: 2,
      livery: "band",
    },
    // Blue, just a touch (2 %) darker
    colors: { paint: "#2073dc", accent: "#0e3566", rim: "#2b2d30", caliper: "#3fa9f5" },
    stats: { topSpeedKmh: 255, zeroTo100: 5.0 },
    cylinders: 4,
    // 150 ¢, bought (not given by a level). Not locked by level yet: level 20 comes later, when the user says so.
    price: 150,
    unlockLevel: 1,
    buyOnly: true,
    playerOnly: true,
    stars: 7 / 3,
    slogan: "You are in the ocean",
  },
  {
    // Ice Cream: a strawberry-pink car that is not fast, but only it has
    // Turn Ice Cream, the weapon that turns the car ahead into an ice cream.
    id: "icecream",
    name: "Ice Cream",
    tagline: "Strawberry pink with vanilla stripes. Not fast, but only this car has Turn Ice Cream: the car ahead becomes a giant melting ice cream.",
    carClass: "C",
    drive: "FWD",
    mass: 1150,
    frontWeight: 0.6,
    cogHeight: 0.5,
    wheelbase: 2.55,
    track: 1.52,
    wheelRadius: 0.31,
    wheelWidth: 0.21,
    maxSteer: 0.64,
    suspension: { restLength: 0.32, springFront: 36000, springRear: 30000, damperBump: 2600, damperRebound: 3600, antiRollFront: 9000, antiRollRear: 14000 },
    tires: { mu: 1.15, rearLateral: 1.0 },
    aero: { cdA: 0.68, clA: 0.12, frontBalance: 0.5 },
    brakes: { torque: 1700, frontBias: 0.66, handbrakeTorque: 2400 },
    engine: {
      idleRpm: 900,
      redlineRpm: 7000,
      torqueCurve: [[900, 190], [2000, 330], [3000, 410], [4500, 420], [6000, 370], [7200, 300]],
      engineBrakeNm: 70,
    },
    gearbox: { ratios: [3.3, 2.1, 1.5, 1.15, 0.92, 0.78], reverse: 3.2, finalDrive: 4.0, shiftTime: 0.12, efficiency: 0.88 },
    body: {
      length: 4.2,
      width: 1.78,
      rideHeight: 0.12,
      top: [[0, 0.6], [0.025, 0.8], [0.07, 0.88], [0.2, 0.9], [0.4, 0.88], [0.62, 0.84], [0.76, 0.78], [0.88, 0.71], [0.96, 0.61], [1, 0.5]],
      plan: [[0, 0.84], [0.04, 0.95], [0.18, 1], [0.5, 0.96], [0.75, 0.98], [0.9, 0.95], [0.97, 0.88], [1, 0.74]],
      flare: 0.04,
      fenderRise: 0.04,
      tumblehome: 0.12,
      cabin: { start: 0.07, end: 0.65, roofStart: 0.24, roofEnd: 0.47, roofHeight: 1.25, width: 0.82 },
      wing: "roof",
      hoodVents: false,
      exhausts: 2,
      livery: "stripes",
    },
    colors: { paint: "#f59ac0", accent: "#fff3d6", rim: "#fff3d6", caliper: "#7a4a2a" },
    stats: { topSpeedKmh: 245, zeroTo100: 5.5 },
    cylinders: 4,
    price: 17000,
    unlockLevel: 17,
    playerOnly: true,
    stars: 2.5,
    raceNumber: 17,
    slogan: "Ice cream for everyone!",
  },
  // Gold Car, from the user's photos: gold with black stripes over the top,
  // gold rims and wing, and glowing jet turbines in the hood, the sides and
  // the tail. The strongest car, with the most grip and downforce: it goes
  // where it is pointed, even at full speed. Open from level 1 for testing;
  // it gets its own level later, when the user says.
  goldCar(),
  // ---- Star cars above 5 stars: each opens at a high level. The 10-star
  // cars are the fastest in Roman Race, and Giove is the fastest of them (only NEXUS R-1 and AirTiger are faster).
  hypercar({
    id: "freccia", name: "Freccia", stars: 5.5, unlockLevel: 16, price: 160000,
    tagline: "Five and a half stars: a green arrow, light and low, with a ducktail instead of a big wing.",
    peakNm: 690, topKmh: 350, zeroTo100: 2.3, mu: 1.28, mass: 1360, wing: "ducktail",
    colors: { paint: "#1b8a4b", accent: "#f2f2f2", rim: "#1c1c1e", caliper: "#f2f2f2" }, livery: "stripes", raceNumber: 16,
  }),
  hypercar({
    id: "fulmen", name: "Fulmen", stars: 6, unlockLevel: 20, price: 200000,
    tagline: "Six stars of lightning: an all-wheel-drive hypercar that strikes before you hear it.",
    peakNm: 750, topKmh: 360, zeroTo100: 2.3, mu: 1.3, mass: 1420,
    colors: { paint: "#f5c400", accent: "#141414", rim: "#1c1c1e", caliper: "#141414" }, livery: "slash",
  }),
  vampa(),
  nexus(),
  airTiger(),
  hypercar({
    id: "tempesta", name: "Tempesta", stars: 7, unlockLevel: 30, price: 300000,
    tagline: "Seven stars: a storm on wheels, grey as thunderclouds with ice-blue lightning.",
    peakNm: 880, topKmh: 380, zeroTo100: 2.2, mu: 1.34, mass: 1400,
    colors: { paint: "#4a5d73", accent: "#9be7ff", rim: "#9a9ea3", caliper: "#9be7ff" }, livery: "stripes",
  }),
  hypercar({
    id: "cometa", name: "Cometa", stars: 8, unlockLevel: 40, price: 450000,
    tagline: "Eight stars: white as a comet, with a blue tail of fire behind it.",
    peakNm: 1020, topKmh: 400, zeroTo100: 2.1, mu: 1.38, mass: 1390,
    colors: { paint: "#eef1f5", accent: "#1e88e5", rim: "#1c1c1e", caliper: "#1e88e5" }, livery: "band",
  }),
  hypercar({
    id: "fenice", name: "Fenice", stars: 9, unlockLevel: 60, price: 650000,
    tagline: "Nine stars: the phoenix, wrapped in flames, rising from the ashes of everyone behind it.",
    peakNm: 1190, topKmh: 420, zeroTo100: 2.0, mu: 1.42, mass: 1380,
    colors: { paint: "#d84315", accent: "#ffc107", rim: "#ffc107", caliper: "#ffc107" }, livery: "flames",
  }),
  hypercar({
    id: "mercurio", name: "Mercurio", stars: 10, unlockLevel: 80, price: 900000,
    tagline: "Ten stars: named for the winged messenger of the gods. The most powerful speed in Roman Race.",
    peakNm: 1370, topKmh: 440, zeroTo100: 2.0, mu: 1.46, mass: 1360,
    colors: { paint: "#c0c6cc", accent: "#1565c0", rim: "#1c1c1e", caliper: "#1565c0" }, livery: "stripes",
  }),
  hypercar({
    id: "giove", name: "Giove", stars: 10, unlockLevel: 90, price: 1200000,
    tagline: "Ten stars and the king of the gods: royal purple and gold, and as quick as his own lightning.",
    peakNm: 1565, topKmh: 460, zeroTo100: 1.9, mu: 1.5, mass: 1350,
    colors: { paint: "#4a148c", accent: "#ffd54f", rim: "#ffd54f", caliper: "#ffd54f" }, livery: "band", raceNumber: 1,
  }),
];

const CLASS_ORDER: CarClass[] = ["D", "C", "B", "A", "S"];
/** Cars in the order their levels give them (the cars of one level in list order). */
export const CARS_BY_LEVEL = (): CarDef[] => [...CARS].sort((a, b) => a.unlockLevel - b.unlockLevel);
export const classIndex = (c: CarClass) => CLASS_ORDER.indexOf(c);

/** Finds the cars the player has built (the save manager knows them) */
let builtCar: (id: string) => CarDef | undefined = () => undefined;
export function useBuiltCars(find: typeof builtCar): void {
  builtCar = find;
}

/** The car with this id, one of the game's or one the player built; undefined if there is none (any more). */
export function findCar(id: string): CarDef | undefined {
  return CARS.find((c) => c.id === id) ?? builtCar(id);
}

export function getCar(id: string): CarDef {
  return findCar(id) ?? CARS[0];
}
