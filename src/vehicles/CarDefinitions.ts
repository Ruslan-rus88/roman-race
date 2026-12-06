import type { EngineSpec, GearboxSpec } from "../physics/Drivetrain";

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
  /** Inward lean of the upper sides (fraction of the half width) */
  tumblehome: number;
  /** Glass house: where it starts/ends, where the flat roof starts/ends, roof height (m), width factor */
  cabin: { start: number; end: number; roofStart: number; roofEnd: number; roofHeight: number; width: number };
  wing: "none" | "ducktail" | "roof" | "gt";
  hoodVents: boolean;
  exhausts: 0 | 2 | 4;
  livery: "stripes" | "slash" | "band" | "flames";
  /** Collision box override (heights above the ground): for cars whose wheels stick out */
  collision?: { bottom: number; width: number };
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
  /** Garage price in credits (0 = owned from the start) and the level that unlocks it */
  price: number;
  unlockLevel: number;
  /** Special bodies with their own extra parts */
  special?: "monster" | "shark" | "bat" | "sport";
  /** Only the player can drive it: never on the AI grid, outside the class balance */
  playerOnly?: boolean;
  /** A mystery car: a black silhouette in the Garage until it is bought */
  secret?: boolean;
  /** Monster truck: cars it hits are thrown away (extra impulse, m/s per m/s of closing speed) */
  knockback?: number;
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
    unlockLevel: 2,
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
    unlockLevel: 4,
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
    unlockLevel: 3,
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
    unlockLevel: 5,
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
    unlockLevel: 7,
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
    unlockLevel: 9,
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
    tagline: "A shark on wheels with an electric jet heart: half as fast again as anything else.",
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
    tires: { mu: 1.4, rearLateral: 1.0 },
    aero: { cdA: 0.55, clA: 1.6, frontBalance: 0.45 },
    brakes: { torque: 3000, frontBias: 0.6, handbrakeTorque: 3200 },
    engine: {
      idleRpm: 600,
      redlineRpm: 16500,
      torqueCurve: [[600, 1050], [9000, 1050], [12500, 780], [16800, 560]],
      engineBrakeNm: 120,
      electric: true,
    },
    gearbox: { ratios: [2.6, 1.75, 1.3, 1.02], reverse: 2.6, finalDrive: 4.4, shiftTime: 0.05, efficiency: 0.93 },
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
    stats: { topSpeedKmh: 480, zeroTo100: 2.1 },
    cylinders: 0,
    price: 0,
    unlockLevel: 1,
    special: "shark",
    playerOnly: true,
  },
  {
    id: "pipistrello",
    name: "Pipistrello",
    tagline: "Matte-black night hunter with bat-wing fins and a turbine heart: the fastest, strongest, sharpest car in Rome.",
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
    tires: { mu: 1.5, rearLateral: 1.0 },
    aero: { cdA: 0.5, clA: 2.0, frontBalance: 0.45 },
    brakes: { torque: 3400, frontBias: 0.6, handbrakeTorque: 3400 },
    engine: {
      idleRpm: 600,
      redlineRpm: 16500,
      torqueCurve: [[600, 1300], [9000, 1300], [12500, 1000], [16800, 740]],
      engineBrakeNm: 130,
      electric: true,
    },
    gearbox: { ratios: [2.5, 1.7, 1.28, 1.02], reverse: 2.5, finalDrive: 4.05, shiftTime: 0.04, efficiency: 0.94 },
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
    stats: { topSpeedKmh: 540, zeroTo100: 1.9 },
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
    tagline: "Boxy flame-painted bruiser with a sport cannon on the hood. Fast: max%.",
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
    tires: { mu: 1.42, rearLateral: 1.0 },
    aero: { cdA: 0.78, clA: 1.5, frontBalance: 0.45 },
    brakes: { torque: 3200, frontBias: 0.6, handbrakeTorque: 3400 },
    engine: {
      idleRpm: 900,
      redlineRpm: 8400,
      torqueCurve: [[900, 520], [3000, 820], [5500, 900], [7500, 860], [8600, 740]],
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
    stats: { topSpeedKmh: 380, zeroTo100: 2.1 },
    cylinders: 8,
    price: 3559,
    unlockLevel: 4,
    special: "sport",
    playerOnly: true,
    secret: true,
  },
];

const CLASS_ORDER: CarClass[] = ["D", "C", "B", "A", "S"];
/** Cars sorted by class (D → S), then price. */
export const CARS_BY_CLASS = (): CarDef[] => [...CARS].sort((a, b) => CLASS_ORDER.indexOf(a.carClass) - CLASS_ORDER.indexOf(b.carClass) || a.price - b.price);
export const classIndex = (c: CarClass) => CLASS_ORDER.indexOf(c);

export function getCar(id: string): CarDef {
  return CARS.find((c) => c.id === id) ?? CARS[0];
}
