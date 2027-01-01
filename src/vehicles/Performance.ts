import type { CarClass, CarDef } from "./CarDefinitions";
import { AIR_DENSITY, GRAVITY } from "../physics/Aero";
import { Drivetrain, torqueAt } from "../physics/Drivetrain";
import { CORNER_GRIP } from "../physics/Tire";
import { smoothCurve } from "../core/MathUtil";

/**
 * What a car can do, worked out from its physics data (no figures written by
 * hand): a run in a straight line and a lap of a made-up track. Used to rate
 * the cars players build.
 */

const ROLLING = 0.013;
const q = (v: number) => 0.5 * AIR_DENSITY * v * v;

/** Most forward push the driven tires take at speed v while accelerating at a (N). */
function traction(def: CarDef, v: number, a: number): number {
  const w = def.mass * GRAVITY;
  const down = q(v) * def.aero.clA;
  const shift = (def.mass * a * def.cogHeight) / def.wheelbase;
  const front = w * def.frontWeight - shift + down * def.aero.frontBalance;
  const rear = w * (1 - def.frontWeight) + shift + down * (1 - def.aero.frontBalance);
  return def.tires.mu * 0.95 * Math.max(0, def.drive === "AWD" ? front + rear : def.drive === "FWD" ? front : rear);
}

const resistance = (def: CarDef, v: number) => q(v) * def.aero.cdA + ROLLING * (def.mass * GRAVITY + q(v) * def.aero.clA);

/** Full throttle from standstill, with the game's own engine and gearbox. */
export function straightRun(def: CarDef): { zeroTo100: number; topSpeedKmh: number } {
  const d = new Drivetrain(def.engine, def.gearbox);
  const dt = 1 / 60;
  let v = 0;
  let a = 0;
  let zeroTo100 = 99;
  let top = 0;
  for (let t = 0, best = 0; t < 120; t += dt) {
    const push = Math.min(d.update(dt, v / def.wheelRadius, 1, 0) / def.wheelRadius, traction(def, v, a));
    a = (push - resistance(def, v)) / def.mass;
    v = Math.max(0, v + a * dt);
    if (zeroTo100 === 99 && v * 3.6 >= 100) zeroTo100 = t + dt;
    if (v > top + 0.05) {
      top = v;
      best = t;
    } else if (t - best > 3) break; // no faster for 3 s: that is the top speed
  }
  return { zeroTo100: Math.round(zeroTo100 * 10) / 10, topSpeedKmh: Math.round(top * 3.6) };
}

/** The made-up track: corner radius (m, 0 = straight) and length (m). Shaped like the game's own tracks. */
const LAP: [number, number][] = [[0, 380], [45, 70], [0, 160], [85, 110], [0, 220], [28, 45], [0, 300], [130, 150], [0, 120], [55, 80], [0, 200], [200, 160], [35, 55], [0, 260], [70, 110]];
const STEP = 4;
/** Share of the traction two driven wheels really put down out of the corners (from laps in the driving simulation) */
const EXIT_TRACTION = 0.8;

/** Class of a built car from its lap: set so that it meets ready-made cars it can race */
export function classOfLap(lap: number): CarClass {
  return lap < 64 ? "S" : lap < 66.5 ? "A" : lap < 67.5 ? "B" : lap < 68.8 ? "C" : "D";
}

/** [lap, index]: the performance index of the ready-made cars with that lap */
const INDEX = smoothCurve([[57.5, 999], [61.4, 850], [64, 660], [66.5, 545], [67.5, 490], [68.8, 430], [72, 350], [80, 240], [95, 100]]);

/** Performance index (100–999) from the reference lap. */
export const lapIndex = (def: CarDef): number => Math.round(INDEX(referenceLap(def)));

/** Time (s) for the made-up track: corners by grip and downforce, straights by power and traction. */
export function referenceLap(def: CarDef): number {
  const m = def.mass;
  const caps: number[] = [];
  const side = def.tires.mu * CORNER_GRIP * 0.88 * Math.min(1, def.tires.rearLateral + 0.02);
  for (const [r, len] of LAP) {
    // v²/r = grip · (g + downforce / m)
    const k = r ? 1 / r - (side * 0.5 * AIR_DENSITY * def.aero.clA) / m : 0;
    const cap = r && k > 0 ? Math.sqrt((side * GRAVITY) / k) : 130;
    for (let s = 0; s < len; s += STEP) caps.push(Math.min(130, cap));
  }
  const n = caps.length;
  const ratios = def.gearbox.ratios.map((g) => g * def.gearbox.finalDrive);
  const push = (v: number) => {
    let best = 0;
    for (const g of ratios) {
      const rpm = ((v / def.wheelRadius) * g * 60) / (2 * Math.PI);
      if (rpm <= def.engine.redlineRpm) best = Math.max(best, torqueAt(def.engine, Math.max(rpm, def.engine.idleRpm)) * g);
    }
    return (best * def.gearbox.efficiency) / def.wheelRadius;
  };
  const brakeForce = (def.brakes.torque * 2) / def.wheelRadius;
  for (let k = 2 * n - 1; k >= 0; k--) {
    const next = caps[(k + 1) % n];
    const slow = (Math.min(brakeForce, def.tires.mu * 0.95 * (m * GRAVITY + q(next) * def.aero.clA)) + resistance(def, next)) / m;
    caps[k % n] = Math.min(caps[k % n], Math.sqrt(next * next + 2 * slow * STEP));
  }
  // Two driven tires also have to hold the car in the bend while they pull it out.
  const exit = def.drive === "AWD" ? 1 : EXIT_TRACTION;
  let v = caps[0];
  let time = 0;
  let a = 0;
  for (let k = 0; k < 2 * n; k++) {
    if (k === n) time = 0; // the second lap is a flying one
    a = (Math.min(push(v), traction(def, v, a) * exit) - resistance(def, v)) / m;
    const next = Math.min(caps[(k + 1) % n], Math.sqrt(Math.max(1, v * v + 2 * a * STEP)));
    time += STEP / ((v + next) / 2);
    a = (next * next - v * v) / (2 * STEP);
    v = next;
  }
  return time;
}
