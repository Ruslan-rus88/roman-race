import { getCar, type BodyShape, type Drive } from "./CarDefinitions";
import type { HeadStyle, TailStyle } from "./CarLights";
import type { RimStyle } from "./Rims";
import type { EngineSpec, GearboxSpec } from "../physics/Drivetrain";

/**
 * The parts a player can build a car from. Every part has a code (its id) that
 * is kept in the player's save, so an id must never change or be reused.
 *
 * Basic parts are free, others cost credits (`price`), rare ones come with a
 * level (`level`). A bought part may be used on every car the player builds.
 */
export interface PartBase {
  id: string;
  name: string;
  /** Credits (none: free, or given by a level) */
  price?: number;
  /** Level that gives the part */
  level?: number;
}

type Keys = [number, number][];

/** The middle of the car: its size and the line between nose and tail */
export interface BodyPart extends PartBase {
  length: number;
  width: number;
  wheelbase: number;
  rideHeight: number;
  /** Engine behind the driver */
  mid: boolean;
  /** Weight of the shell, kg per m² of ground it covers (73 steel; less: aluminium, carbon) */
  shell?: number;
  top: Keys;
  plan: Keys;
  flare: number;
  fenderRise: number;
  tumblehome: number;
  /** Where the glass house usually stands (stations t): cabins are placed relative to it */
  zone: { start: number; end: number };
}

/** Shape of one end of the car (front or rear bumper, hood or boot): only its own end of the lines is used */
export interface EndPart extends PartBase {
  top: Keys;
  plan: Keys;
  /** Change of drag area (m²) */
  cdA: number;
}

/** Glass house and roof. Places are fractions of the body's cabin zone (may reach outside it) */
export interface CabinPart extends PartBase {
  start: number;
  end: number;
  roofStart: number;
  roofEnd: number;
  /** Roof height above the body (m) */
  rise: number;
  width: number;
  /** The roof runs all the way to the tail (estate car) */
  toTail?: boolean;
}

export interface EnginePart extends PartBase {
  engine: EngineSpec;
  gearbox: GearboxSpec;
  cylinders: number;
  /** Engine, or motors and battery (kg) */
  kg: number;
}

export interface DrivePart extends PartBase {
  drive: Drive;
  kg: number;
  /** Share of the torque that reaches the wheels */
  efficiency: number;
}

export interface TirePart extends PartBase {
  mu: number;
  /** Sticky tires roll harder: extra drag area (m²) */
  cdA: number;
  /** Track setup: stiffer springs and dampers */
  race: boolean;
}

export interface WingPart extends PartBase {
  wing: BodyShape["wing"];
  clA: number;
  cdA: number;
  kg: number;
}

export interface StylePart<T> extends PartBase {
  style: T;
}

const bodyFrom = (car: string, id: string, name: string, more: Partial<BodyPart> = {}): BodyPart => {
  const c = getCar(car);
  const b = c.body;
  return {
    id, name, ...more,
    length: b.length, width: b.width, wheelbase: c.wheelbase, rideHeight: b.rideHeight, mid: c.frontWeight < 0.45,
    top: b.top, plan: b.plan, flare: b.flare, fenderRise: b.fenderRise, tumblehome: b.tumblehome,
    zone: { start: b.cabin.start, end: b.cabin.end },
  };
};

const endFrom = (car: string, id: string, name: string, cdA: number, more: Partial<PartBase> = {}): EndPart => {
  const b = getCar(car).body;
  return { id, name, ...more, top: b.top, plan: b.plan, cdA };
};

const cabinFrom = (car: string, id: string, name: string, more: Partial<PartBase> = {}): CabinPart => {
  const b = getCar(car).body;
  const c = b.cabin;
  const at = (t: number) => (t - c.start) / (c.end - c.start);
  return { id, name, ...more, start: 0, end: 1, roofStart: at(c.roofStart), roofEnd: at(c.roofEnd), rise: c.roofHeight - Math.max(...b.top.map((k) => k[1])), width: c.width };
};

const engineFrom = (car: string, id: string, name: string, kg: number, more: Partial<PartBase> = {}): EnginePart => {
  const c = getCar(car);
  return { id, name, ...more, engine: c.engine, gearbox: c.gearbox, cylinders: c.cylinders, kg };
};

const BODIES: BodyPart[] = [
  bodyFrom("gladius", "hatch", "Hatchback"),
  bodyFrom("fiora", "coupe", "Coupe"),
  bodyFrom("aurelia", "gt", "Grand Tourer", { price: 6000 }),
  bodyFrom("praetor", "rally", "Rally", { price: 8000 }),
  bodyFrom("centurion", "muscle", "Muscle", { price: 8000 }),
  bodyFrom("vesta", "saloon", "Saloon", { price: 7000 }),
  bodyFrom("lupa", "supercar", "Supercar", { price: 20000, shell: 58 }),
  bodyFrom("vulcano", "hyper", "Hypercar", { level: 15, shell: 47 }),
  {
    id: "truck", name: "Pickup truck", price: 9000, length: 5.1, width: 1.94, wheelbase: 3.05, rideHeight: 0.24, mid: false,
    top: [[0, 0.86], [0.02, 1.0], [0.08, 1.04], [0.35, 1.04], [0.6, 1.04], [0.85, 1.02], [0.95, 0.98], [1, 0.84]],
    plan: [[0, 0.92], [0.04, 0.98], [0.2, 1], [0.8, 1], [0.95, 0.97], [1, 0.9]],
    flare: 0.05, fenderRise: 0.04, tumblehome: 0.07, zone: { start: 0.3, end: 0.68 },
  },
  {
    id: "city", name: "City car", length: 3.35, width: 1.6, wheelbase: 2.1, rideHeight: 0.13, mid: false,
    top: [[0, 0.64], [0.03, 0.84], [0.1, 0.92], [0.4, 0.92], [0.65, 0.88], [0.82, 0.8], [0.94, 0.7], [1, 0.54]],
    plan: [[0, 0.84], [0.06, 0.95], [0.2, 1], [0.75, 0.99], [0.92, 0.92], [1, 0.74]],
    flare: 0.05, fenderRise: 0.04, tumblehome: 0.12, zone: { start: 0.06, end: 0.72 },
  },
  {
    id: "retro", name: "Retro", price: 7000, length: 4.15, width: 1.7, wheelbase: 2.5, rideHeight: 0.14, mid: false,
    top: [[0, 0.5], [0.04, 0.68], [0.15, 0.82], [0.35, 0.9], [0.6, 0.9], [0.8, 0.85], [0.93, 0.76], [1, 0.58]],
    plan: [[0, 0.62], [0.08, 0.84], [0.25, 0.98], [0.5, 1], [0.75, 0.98], [0.92, 0.84], [1, 0.62]],
    flare: 0.07, fenderRise: 0.09, tumblehome: 0.17, zone: { start: 0.18, end: 0.64 },
  },
  {
    id: "wedge", name: "Wedge", price: 15000, shell: 64, length: 4.4, width: 1.9, wheelbase: 2.6, rideHeight: 0.1, mid: true,
    top: [[0, 0.72], [0.03, 0.92], [0.15, 0.95], [0.35, 0.93], [0.5, 0.85], [0.7, 0.68], [0.88, 0.53], [1, 0.38]],
    plan: [[0, 0.9], [0.04, 0.98], [0.3, 1], [0.7, 0.97], [0.93, 0.92], [1, 0.8]],
    flare: 0.03, fenderRise: 0.05, tumblehome: 0.16, zone: { start: 0.28, end: 0.76 },
  },
  {
    id: "buggy", name: "Buggy", price: 9000, length: 3.75, width: 1.72, wheelbase: 2.4, rideHeight: 0.28, mid: true,
    top: [[0, 0.78], [0.05, 0.96], [0.2, 1.02], [0.45, 1.0], [0.65, 0.96], [0.85, 0.88], [0.95, 0.8], [1, 0.68]],
    plan: [[0, 0.7], [0.1, 0.84], [0.3, 0.96], [0.55, 1], [0.8, 0.88], [1, 0.66]],
    flare: 0.1, fenderRise: 0.08, tumblehome: 0.1, zone: { start: 0.26, end: 0.68 },
  },
  {
    id: "limo", name: "Limousine", level: 12, length: 6.0, width: 1.9, wheelbase: 3.85, rideHeight: 0.13, mid: false,
    top: [[0, 0.66], [0.02, 0.86], [0.08, 0.92], [0.3, 0.92], [0.6, 0.91], [0.8, 0.88], [0.93, 0.83], [0.98, 0.76], [1, 0.64]],
    plan: [[0, 0.88], [0.04, 0.97], [0.15, 1], [0.85, 0.99], [0.95, 0.95], [1, 0.84]],
    flare: 0.03, fenderRise: 0.03, tumblehome: 0.1, zone: { start: 0.14, end: 0.72 },
  },
];

const NOSES: EndPart[] = [
  endFrom("gladius", "hatch", "Hatch", 0),
  endFrom("fiora", "coupe", "Coupe", -0.01),
  endFrom("aurelia", "gt", "Long GT", -0.01, { price: 2000 }),
  endFrom("praetor", "rally", "Rally", 0.01, { price: 2000 }),
  endFrom("centurion", "muscle", "Blunt", 0.03, { price: 2000 }),
  endFrom("vesta", "smooth", "Smooth", -0.02, { price: 2500 }),
  endFrom("lupa", "low", "Low supercar", -0.03, { price: 5000 }),
  endFrom("vulcano", "blade", "Blade", -0.04, { price: 8000 }),
  endFrom("squalo", "shark", "Shark", -0.06, { level: 18 }),
  { id: "truck", name: "Truck", price: 2000, cdA: 0.06, top: [[0, 1], [0.6, 1.04], [0.85, 1.03], [0.96, 1.0], [1, 0.88]], plan: [[0, 1], [0.7, 1], [0.95, 0.98], [1, 0.92]] },
  { id: "round", name: "Round retro", price: 2500, cdA: 0, top: [[0, 0.9], [0.6, 0.9], [0.8, 0.86], [0.93, 0.77], [1, 0.58]], plan: [[0, 1], [0.7, 0.98], [0.86, 0.88], [0.95, 0.74], [1, 0.54]] },
  { id: "needle", name: "Needle", level: 24, cdA: -0.05, top: [[0, 0.9], [0.6, 0.76], [0.8, 0.6], [0.93, 0.48], [1, 0.36]], plan: [[0, 1], [0.68, 0.96], [0.85, 0.78], [0.95, 0.54], [1, 0.34]] },
];

const TAILS: EndPart[] = [
  endFrom("gladius", "hatch", "Hatch", 0),
  endFrom("fiora", "coupe", "Coupe", 0),
  endFrom("aurelia", "gt", "Sloping GT", -0.01, { price: 2000 }),
  endFrom("praetor", "rally", "Rally", 0.01, { price: 2000 }),
  endFrom("centurion", "muscle", "Square", 0.02, { price: 2000 }),
  endFrom("lupa", "wide", "Wide supercar", 0.01, { price: 5000 }),
  endFrom("vulcano", "high", "High hypercar", 0, { price: 8000 }),
  endFrom("squalo", "shark", "Shark", -0.05, { level: 19 }),
  { id: "truck", name: "Truck", price: 2000, cdA: 0.05, top: [[0, 0.9], [0.02, 1.02], [0.1, 1.04], [1, 1.04]], plan: [[0, 0.94], [0.03, 0.99], [0.2, 1], [1, 1]] },
  { id: "boat", name: "Boat tail", price: 3500, cdA: -0.04, top: [[0, 0.46], [0.05, 0.62], [0.14, 0.76], [0.28, 0.88], [1, 0.9]], plan: [[0, 0.44], [0.07, 0.68], [0.18, 0.9], [0.3, 0.99], [1, 1]] },
  { id: "kamm", name: "Cut-off", price: 3500, cdA: -0.03, top: [[0, 0.84], [0.01, 0.94], [0.08, 0.96], [0.3, 0.94], [1, 0.9]], plan: [[0, 0.93], [0.02, 0.98], [0.2, 1], [1, 1]] },
];

const CABINS: CabinPart[] = [
  cabinFrom("gladius", "hatch", "Hatch"),
  cabinFrom("fiora", "coupe", "Coupe"),
  cabinFrom("aurelia", "fastback", "Fastback", { price: 2500 }),
  cabinFrom("centurion", "muscle", "Hardtop", { price: 2500 }),
  cabinFrom("vesta", "saloon", "Saloon", { price: 2500 }),
  cabinFrom("lupa", "cockpit", "Cockpit", { price: 6000 }),
  cabinFrom("vulcano", "canopy", "Canopy", { price: 8000 }),
  { id: "pickup", name: "Pickup cab", price: 3000, start: 0.48, end: 1.08, roofStart: 0.53, roofEnd: 0.84, rise: 0.58, width: 0.88 },
  { id: "estate", name: "Estate", price: 3000, start: 0, end: 1, roofStart: 0.1, roofEnd: 0.72, rise: 0.47, width: 0.86, toTail: true },
  { id: "bubble", name: "Bubble", price: 4000, start: 0.12, end: 1, roofStart: 0.5, roofEnd: 0.62, rise: 0.5, width: 0.8 },
  { id: "long", name: "Limousine", level: 12, start: 0, end: 1, roofStart: 0.13, roofEnd: 0.84, rise: 0.46, width: 0.86 },
  { id: "slit", name: "Low roof", level: 22, start: 0.05, end: 0.95, roofStart: 0.32, roofEnd: 0.62, rise: 0.2, width: 0.76 },
];

const ENGINES: EnginePart[] = [
  engineFrom("fiora", "i4", "4-cylinder 2.0", 130),
  engineFrom("gladius", "i4t", "4-cylinder turbo", 150, { price: 5000 }),
  engineFrom("praetor", "i5t", "5-cylinder rally turbo", 165, { price: 11000 }),
  engineFrom("aurelia", "v6", "V6", 180, { price: 12000 }),
  engineFrom("centurion", "v8", "V8 big block", 240, { price: 16000 }),
  engineFrom("vesta", "ev", "Electric", 480, { price: 18000 }),
  engineFrom("lupa", "v8r", "V8 racing", 210, { price: 40000 }),
  engineFrom("squalo", "evr", "Electric racing", 420, { price: 60000 }),
  engineFrom("vulcano", "v12", "V12", 260, { price: 75000 }),
  engineFrom("cometa", "v12t", "V12 twin turbo", 310, { level: 45 }),
];

const DRIVES: DrivePart[] = [
  { id: "fwd", name: "Front-wheel drive", drive: "FWD", kg: 70, efficiency: 1 },
  { id: "rwd", name: "Rear-wheel drive", drive: "RWD", kg: 80, efficiency: 0.99 },
  { id: "awd", name: "All-wheel drive", price: 15000, drive: "AWD", kg: 150, efficiency: 0.95 },
];

const TIRES: TirePart[] = [
  { id: "street", name: "Street", mu: 1.12, cdA: 0, race: false },
  { id: "eco", name: "Eco", mu: 1.07, cdA: -0.03, race: false },
  { id: "sport", name: "Sport", price: 6000, mu: 1.17, cdA: 0.02, race: false },
  { id: "semi", name: "Semi-slick", price: 22000, mu: 1.24, cdA: 0.05, race: true },
  { id: "slick", name: "Slick", level: 35, mu: 1.32, cdA: 0.08, race: true },
];

const WINGS: WingPart[] = [
  { id: "none", name: "No wing", wing: "none", clA: 0, cdA: 0, kg: 0 },
  { id: "ducktail", name: "Ducktail", wing: "ducktail", clA: 0.15, cdA: 0.02, kg: 4 },
  { id: "roof", name: "Roof spoiler", price: 2500, wing: "roof", clA: 0.18, cdA: 0.025, kg: 5 },
  { id: "gt", name: "GT wing", price: 9000, wing: "gt", clA: 0.8, cdA: 0.1, kg: 14 },
];

const style = <T extends string>(list: [T, string, Partial<PartBase>?][]): StylePart<T>[] => list.map(([s, name, more]) => ({ id: s, name, ...more, style: s }));

const RIM_DESIGNS = style<RimStyle>([["five", "Five-spoke"], ["split", "Split spoke"], ["cross", "Cross", { price: 1500 }], ["mesh", "Mesh", { price: 2000 }], ["turbine", "Turbine", { price: 2000 }], ["blade", "Blade", { price: 3000 }]]);

const HEADLIGHTS = style<HeadStyle>([
  ["oval", "Oval"], ["blade", "Blade"], ["twinRound", "Twin round", { price: 1500 }], ["square", "Square", { price: 1500 }], ["almond", "Almond", { price: 1500 }], ["hex", "Hexagon", { price: 2000 }],
  ["chevron", "Chevron", { price: 2000 }], ["arrow", "Arrow", { price: 2000 }], ["quad", "Quad", { price: 3000 }], ["pixel", "Pixel", { price: 3000 }], ["fang", "Fang", { level: 21 }],
]);

const TAILLIGHTS = style<TailStyle>([
  ["round", "Round"], ["cShape", "C-shape"], ["slats", "Slats", { price: 1500 }], ["lines", "Lines", { price: 1500 }], ["hex", "Hexagon", { price: 2000 }], ["bar", "Light bar", { price: 3000 }], ["pixel", "Pixel", { price: 3000 }], ["wing", "Wing", { price: 3000 }],
]);

const LIVERIES = style<BodyShape["livery"]>([["stripes", "Stripes"], ["band", "Band"], ["slash", "Slash", { price: 1500 }], ["flames", "Flames", { price: 4000 }]]);

const HOODS: (PartBase & { vents: boolean })[] = [
  { id: "plain", name: "Plain", vents: false },
  { id: "vents", name: "Vents", price: 1000, vents: true },
];

const EXHAUSTS: (PartBase & { pipes: BodyShape["exhausts"] })[] = [
  { id: "hidden", name: "Hidden", pipes: 0 },
  { id: "two", name: "Two pipes", pipes: 2 },
  { id: "four", name: "Four pipes", price: 2000, pipes: 4 },
];

/** Every part, by the place it goes on the car. The first of each list is free: a build starts with it. */
export const PARTS = {
  body: BODIES,
  nose: NOSES,
  tail: TAILS,
  cabin: CABINS,
  engine: ENGINES,
  drive: DRIVES,
  tires: TIRES,
  rims: RIM_DESIGNS,
  wing: WINGS,
  headlights: HEADLIGHTS,
  taillights: TAILLIGHTS,
  exhausts: EXHAUSTS,
  hood: HOODS,
  livery: LIVERIES,
};

export type PartSlot = keyof typeof PARTS;
export type PartOf<S extends PartSlot> = (typeof PARTS)[S][number];
export const PART_SLOTS = Object.keys(PARTS) as PartSlot[];

export function findPart<S extends PartSlot>(slot: S, id: unknown): PartOf<S> | undefined {
  return (PARTS[slot] as PartBase[]).find((p) => p.id === id) as PartOf<S> | undefined;
}

/** Sizes the player sets with a slider: whole numbers (cm, or % of the glass height) */
export const SIZES = {
  wheel: { name: "Wheel diameter", unit: "cm", min: 56, max: 96, start: 64 },
  tireWidth: { name: "Tire width", unit: "cm", min: 18, max: 40, start: 22 },
  glass: { name: "Window height", unit: "%", min: 75, max: 150, start: 100 },
  length: { name: "Length", unit: "cm", min: -20, max: 60, start: 0 },
  width: { name: "Width", unit: "cm", min: -8, max: 14, start: 0 },
  ride: { name: "Ground clearance", unit: "cm", min: -3, max: 30, start: 0 },
} as const;

export type SizeId = keyof typeof SIZES;
export const SIZE_IDS = Object.keys(SIZES) as SizeId[];
