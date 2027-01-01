import type { BodyShape, CarDef } from "./CarDefinitions";
import type { CarBuild } from "./CarBuild";
import { PART_SLOTS, findPart, type PartBase, type PartOf, type PartSlot } from "./CarParts";
import { classOfLap, referenceLap, straightRun } from "./Performance";
import { smoothCurve } from "../core/MathUtil";
import { GRAVITY } from "../physics/Aero";

/**
 * Turns a build (part codes, sizes, colours) into a CarDef, the same data
 * every other car is made of: the rest of the game does not know the
 * difference.
 *
 * The parts decide what the car is: its weight and where it sits, its grip,
 * drag, downforce and power. Springs, brakes and gearing are then set up to
 * suit, so every combination drives.
 */

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Stations of the blended body lines */
const STATIONS = [0, 0.01, 0.025, 0.05, 0.09, 0.14, 0.2, 0.28, 0.36, 0.45, 0.55, 0.64, 0.72, 0.8, 0.87, 0.92, 0.96, 0.985, 1];
/** Where the tail turns into the body, and the body into the nose */
const TAIL_BLEND = [0.06, 0.3] as const;
const NOSE_BLEND = [0.66, 0.9] as const;
/** The lowest the front and the rear bumper may get (m): the rear one must have room for the tail lights */
const MIN_NOSE = 0.24;
const MIN_TAIL = 0.32;
/** How far a fender may rise above the hood to clear the wheel (m) */
const MAX_BULGE = 0.17;

/** A part of the car for the scales: kg, height above the ground (m), place (0 rear axle .. 1 front axle) */
type Weight = [kg: number, height: number, place: number];

/** The car a build makes. `id` tells it apart from other cars. */
export function assembleCar(build: CarBuild, id: string): CarDef {
  const part = <S extends PartSlot>(slot: S): PartOf<S> => {
    const p = findPart(slot, build.parts[slot]);
    if (!p) throw new Error(`Unknown ${slot}: ${build.parts[slot]}`); // cleanBuild keeps these out
    return p;
  };
  const body = part("body");
  const nose = part("nose");
  const tail = part("tail");
  const cabin = part("cabin");
  const eng = part("engine");
  const drive = part("drive");
  const tires = part("tires");
  const wing = part("wing");
  const z = build.sizes;
  const r = z.wheel / 200;
  const tireW = z.tireWidth / 100;
  const stretch = z.length / 100;

  // ---- Shape: the nose and the tail flow into the body, so nothing has to fit
  const length = body.length + stretch;
  const wheelbase = body.wheelbase + stretch * 0.8;
  const width = body.width + z.width / 100;
  const blend = (line: "top" | "plan"): [number, number][] => {
    const [b, n, t] = [body, nose, tail].map((p) => smoothCurve(p[line]));
    return STATIONS.map((x) => [x, b(x) + smooth(...NOSE_BLEND, x) * (n(x) - b(x)) + (1 - smooth(...TAIL_BLEND, x)) * (t(x) - b(x))]);
  };
  const plan = blend("plan");
  const lineTop = blend("top").map(([x, h]): [number, number] => [x, Math.max(h, body.rideHeight + 0.1 + (x < 0.5 ? MIN_TAIL : MIN_NOSE))]);
  // Over a tall wheel the fender bulges out of a low body; when that is not
  // enough, the body is lifted until the wheel fits.
  const line = smoothCurve(lineTop);
  const axle = wheelbase / 2 / length;
  const [deckF, deckR] = [line(0.5 + axle), line(0.5 - axle)];
  const need = 2 * r + 0.19 - Math.max(0, z.ride / 100);
  const bulge = (usual: number, deck: number) => Math.max(usual, Math.min(MAX_BULGE, need - deck));
  const fenderRise = bulge(body.fenderRise, deckF);
  const rearRise = bulge(body.fenderRise * 0.7, deckR);
  const lift = Math.max(z.ride / 100, 2 * r + 0.19 - Math.min(deckF + fenderRise, deckR + rearRise));
  const top = lineTop.map(([x, h]): [number, number] => [x, h + lift]);
  const deck = Math.max(...top.map((k) => k[1]));
  const rise = cabin.rise * (z.glass / 100);
  const roofHeight = deck + rise;
  const at = (f: number) => lerp(body.zone.start, body.zone.end, f);
  const end = clamp(at(cabin.end), 0.4, 0.8);
  const start = cabin.toTail ? 0.015 : clamp(at(cabin.start), 0.015, end - 0.2);
  const inCabin = (f: number) => lerp(start, end, (f - cabin.start) / (cabin.end - cabin.start));
  const shape: BodyShape = {
    length, width, top, plan,
    rideHeight: body.rideHeight + lift,
    flare: body.flare, fenderRise, fenderRear: rearRise / fenderRise, tumblehome: body.tumblehome,
    cabin: { start, end, roofStart: inCabin(cabin.roofStart), roofEnd: inCabin(cabin.roofEnd), roofHeight, width: cabin.width },
    wing: wing.wing,
    hoodVents: part("hood").vents,
    exhausts: eng.engine.electric ? 0 : part("exhausts").pipes,
    livery: part("livery").style,
  };

  // ---- Weight: what every part weighs and where it sits
  const electric = !!eng.engine.electric;
  const up = lift + body.rideHeight - 0.13; // how much higher than an ordinary car it all sits
  const weights: Weight[] = [
    [(body.shell ?? 73) * length * width, 0.5 + up, 0.5], // shell, doors, floor
    [190, 0.42 + up, 0.45], // seats, tank, wiring
    [60 + 130 * rise, deck + rise * 0.6, lerp(0.5, 0.35, body.mid ? 0 : 1)], // glass and roof
    [80, 0.5 + up, 0.5], // driver
    [eng.kg + (electric ? 0 : 60), (electric ? 0.3 : 0.38) + up * 0.7, electric ? 0.5 : body.mid ? 0.16 : 0.9],
    [drive.kg, 0.3 + up * 0.3, drive.drive === "FWD" ? 0.95 : drive.drive === "RWD" ? 0.2 : 0.5],
    [4 * (6 + 900 * r * r * tireW), r, 0.5], // wheels
    [wing.kg, deck + 0.25, -0.25],
  ];
  const mass = Math.round(weights.reduce((a, w) => a + w[0], 0));
  const cogHeight = weights.reduce((a, w) => a + w[0] * w[1], 0) / mass;
  const frontWeight = clamp(weights.reduce((a, w) => a + w[0] * w[2], 0) / mass, 0.38, 0.64);
  const track = width * (1 + 0.6 * body.flare) - tireW;

  // ---- Grip. The physics engine alone hardly feels a tall or a heavy car, so
  // the parts that make one cost grip here.
  const heavy = (1350 / mass) ** 0.14; // tires carry less per kilo under a heavy car
  const wide = (tireW / 0.24) ** 0.11;
  const tall = (r / 0.32) ** 0.12; // a bigger wheel has a longer contact patch (and lifts the car once it is too tall)
  const stance = clamp(1 + 0.16 * (track / (2 * cogHeight) / 1.7 - 1), 0.88, 1.04); // low and wide: flat through the corners
  const mu = tires.mu * heavy * wide * tall * stance;
  // Short cars turn in quickly and get loose; long ones are calm and lazy.
  const long = (wheelbase - 2.65) / 2.65;
  const maxSteer = clamp(0.58 * (1 - 0.45 * long), 0.46, 0.68);
  const rearLateral = clamp((drive.drive === "RWD" ? 0.97 : 0.99) + 0.12 * long, 0.94, 1.03);

  // ---- Air
  const cdA = 0.295 * width * (roofHeight - 0.1) + nose.cdA + tail.cdA + wing.cdA + tires.cdA + 0.3 * (tireW - 0.2) + 0.25 * Math.max(0, up);
  const clA = Math.max(0, 0.1 + wing.clA + (body.mid ? 0.25 : 0) - 1.2 * Math.max(0, up));

  // ---- Set-up that follows from the above
  const hz = tires.race ? 2.45 : 1.7;
  const damping = tires.race ? 0.54 : 0.45;
  const rate = (kg: number) => kg * (2 * Math.PI * hz) ** 2;
  const mf = (mass * frontWeight) / 2;
  const mr = (mass * (1 - frontWeight)) / 2;
  const damper = 2 * damping * Math.sqrt(rate(mass / 4) * (mass / 4));
  const bar = mass * (tires.race ? 17 : 10) * clamp(cogHeight / 0.46, 0.9, 2);
  const [barF, barR] = drive.drive === "FWD" ? [0.75, 1.2] : [1.15, 0.75];

  // Top gear runs out of revs a little above the speed the air allows.
  const gears = eng.gearbox.ratios;
  const efficiency = eng.gearbox.efficiency * drive.efficiency;
  const watts = Math.max(...eng.engine.torqueCurve.map(([rpm, nm]) => (rpm * nm * 2 * Math.PI) / 60));
  const airLimit = Math.cbrt((watts * efficiency) / (0.5 * 1.225 * cdA));
  const vMax = gears.length === 1 ? Math.min(airLimit, 64) : airLimit; // one gear: pull away well rather than reach 300
  const finalDrive = ((eng.engine.redlineRpm * 2 * Math.PI) / 60) * (r / (gears[gears.length - 1] * 1.06 * vMax));

  const look = build.look;
  const def: CarDef = {
    id,
    name: build.name,
    tagline: `${body.name} · ${eng.name}`,
    carClass: "D",
    custom: true,
    playerOnly: true,
    drive: drive.drive,
    mass, frontWeight, cogHeight, wheelbase, track,
    wheelRadius: r,
    wheelWidth: tireW,
    maxSteer,
    suspension: {
      restLength: tires.race ? 0.26 : 0.31,
      springFront: rate(mf), springRear: rate(mr) * 1.05,
      damperBump: damper * 0.84, damperRebound: damper * 1.16,
      antiRollFront: bar * barF, antiRollRear: bar * barR,
    },
    tires: { mu, rearLateral },
    aero: { cdA, clA, frontBalance: wing.id === "gt" ? 0.42 : 0.48 },
    brakes: { torque: (mass * r * GRAVITY * (tires.race ? 1.1 : 0.9)) / 2, frontBias: 0.49 + frontWeight * 0.23, handbrakeTorque: Math.max(2200, mass * 2) },
    engine: eng.engine,
    gearbox: { ...eng.gearbox, finalDrive, efficiency },
    body: shape,
    colors: { paint: look.paint, accent: look.accent, rim: look.accent, caliper: look.caliper },
    lights: { head: part("headlights").style, tail: part("taillights").style, tailColor: look.tailColor },
    rimStyle: part("rims").style,
    raceNumber: look.number,
    stats: { topSpeedKmh: 0, zeroTo100: 0 },
    cylinders: eng.cylinders,
    price: PART_SLOTS.reduce((a, s) => a + ((part(s) as PartBase).price ?? 0), 0), // what its parts cost
    unlockLevel: 1,
  };
  def.stats = straightRun(def);
  def.carClass = classOfLap(referenceLap(def));
  return def;
}
