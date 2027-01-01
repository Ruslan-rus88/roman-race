import { describe, expect, it } from "vitest";
import { PARTS, PART_SLOTS, SIZES, SIZE_IDS, type PartBase, type PartSlot, type SizeId } from "../src/vehicles/CarParts";
import { cleanBuild, isPartOpen, lockedParts, newBuild, partKey, type CarBuild } from "../src/vehicles/CarBuild";
import { assembleCar } from "../src/vehicles/AssembleCar";
import { BodyFrame } from "../src/vehicles/CarBody";
import { CARS, getCar, type CarDef } from "../src/vehicles/CarDefinitions";
import { applyUpgrades, performanceIndex, starRating } from "../src/vehicles/Upgrades";
import { referenceLap, straightRun } from "../src/vehicles/Performance";
import { randomBuilds } from "./builds";

const build = (parts: Partial<Record<PartSlot, string>> = {}, sizes: Partial<Record<SizeId, number>> = {}): CarBuild => {
  const b = newBuild();
  Object.assign(b.parts, parts);
  Object.assign(b.sizes, sizes);
  return b;
};
const car = (parts?: Partial<Record<PartSlot, string>>, sizes?: Partial<Record<SizeId, number>>) => assembleCar(build(parts, sizes), "test");
const numbers = (v: unknown): number[] => (typeof v === "number" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(numbers) : []);

describe("car parts", () => {
  it("have their own code in each place, and the first one is free", () => {
    for (const slot of PART_SLOTS) {
      const ids = PARTS[slot].map((p) => p.id);
      expect(new Set(ids).size, slot).toBe(ids.length);
      expect(isPartOpen(slot, PARTS[slot][0], [], 1), slot).toBe(true);
      // Either bought or given by a level, not both.
      for (const p of PARTS[slot] as PartBase[]) expect(p.price !== undefined && p.level !== undefined, `${slot}:${p.id}`).toBe(false);
    }
  });

  it("open by being bought once for all cars, or by the level", () => {
    const b = build({ engine: "v8", nose: "shark" });
    expect(lockedParts(b, [], 1).map((l) => l.part.id).sort()).toEqual(["shark", "v8"]);
    expect(lockedParts(b, [partKey("engine", "v8")], 18)).toEqual([]);
    // A rare part cannot be had before its level, even if the save says it was bought.
    expect(lockedParts(b, [partKey("engine", "v8"), partKey("nose", "shark")], 17).map((l) => l.part.id)).toEqual(["shark"]);
  });
});

describe("car builds", () => {
  it("survive being saved", () => {
    for (const b of randomBuilds(30)) expect(cleanBuild(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });

  it("are put right when they come in broken", () => {
    for (const bad of [null, 5, "x", [], {}, { parts: null, sizes: 3, look: "red" }]) expect(() => assembleCar(cleanBuild(bad), "x")).not.toThrow();
    const b = cleanBuild({ name: "  " + "x".repeat(50), parts: { body: "nope", engine: "v8", nose: "__proto__" }, sizes: { wheel: 9999, glass: NaN, ride: -50, width: 3.4 }, look: { paint: "url(evil)", glow: "nope", number: 1e9 } });
    expect(b.name.length).toBe(16);
    expect(b.parts).toMatchObject({ body: "hatch", engine: "v8", nose: "hatch" });
    expect(b.sizes).toMatchObject({ wheel: SIZES.wheel.max, glass: 100, ride: SIZES.ride.min, width: 3 });
    expect(b.look).toMatchObject({ paint: newBuild().look.paint, glow: null, number: 99 });
  });
});

describe("assembling a car", () => {
  const every: [string, CarDef][] = [
    ...PART_SLOTS.flatMap((slot) => PARTS[slot].map((p): [string, CarDef] => [`${slot}:${p.id}`, car({ [slot]: p.id })])),
    ...SIZE_IDS.flatMap((id) => [SIZES[id].min, SIZES[id].max].map((v): [string, CarDef] => [`${id}=${v}`, car({}, { [id]: v })])),
    ...randomBuilds(400).map((b, i): [string, CarDef] => [`random ${i} ${JSON.stringify([b.parts, b.sizes])}`, assembleCar(b, "r")]),
  ];

  it("gives sound data for every part, size and mix", () => {
    for (const [what, c] of every) {
      expect(numbers(c).every(Number.isFinite), what).toBe(true);
      expect(c.mass, what).toBeGreaterThan(750);
      expect(c.mass, what).toBeLessThan(2900);
      expect(c.cogHeight, what).toBeGreaterThan(0.3);
      // Half the track is well over the height of the weight: it does not tip over.
      expect(c.track / 2 / c.cogHeight, what).toBeGreaterThan(0.75);
      expect(c.tires.mu, what).toBeGreaterThan(0.8);
      expect(c.tires.mu, what).toBeLessThan(1.5);
      expect(c.aero.cdA, what).toBeGreaterThan(0.35);
      expect(c.stats.zeroTo100, what).toBeLessThan(15);
      expect(c.stats.topSpeedKmh, what).toBeGreaterThan(130);
    }
  });

  it("fits the wheels and the cabin into the body", () => {
    for (const [what, c] of every) {
      const f = new BodyFrame(c);
      for (const t of [f.tFront, f.tRear]) {
        // The tire's top is under the fender, and the wheel is inside the car's length.
        expect(f.topAt(t, 1), what).toBeGreaterThan(2 * c.wheelRadius + 0.05);
        expect(t - f.archR / f.length, what).toBeGreaterThan(0);
        expect(t + f.archR / f.length, what).toBeLessThan(1);
      }
      for (let t = 0; t <= 1; t += 0.02) expect(f.top(t) - f.bottom(t), what).toBeGreaterThan(0.1);
      // Room for the tail lights between the bumper and the edge of the boot (see CarVisual).
      expect(f.topAt(0, 1) - 0.07 - (f.bottom(0) + 0.12), what).toBeGreaterThan(0.09);
      const k = c.body.cabin;
      expect(k.start < k.roofStart && k.roofStart < k.roofEnd && k.roofEnd < k.end, what).toBe(true);
      expect(k.roofHeight, what).toBeGreaterThan(Math.max(...c.body.top.map((x) => x[1])) + 0.1);
    }
  });

  it("makes every choice a trade: what each part and size does", () => {
    const base = car();
    const tall = car({}, { ride: 25 });
    expect(tall.cogHeight).toBeGreaterThan(base.cogHeight + 0.15);
    expect(tall.tires.mu).toBeLessThan(base.tires.mu);
    expect(tall.stats.topSpeedKmh).toBeLessThan(base.stats.topSpeedKmh);
    // Taller windows: higher, heavier, more drag.
    const glass = car({}, { glass: 150 });
    expect(glass.cogHeight).toBeGreaterThan(base.cogHeight);
    expect(glass.mass).toBeGreaterThan(base.mass);
    expect(glass.aero.cdA).toBeGreaterThan(base.aero.cdA);
    // Wide tires: more grip, more weight and drag.
    const wide = car({}, { tireWidth: 36 });
    expect(wide.tires.mu).toBeGreaterThan(base.tires.mu);
    expect(wide.mass).toBeGreaterThan(base.mass);
    expect(wide.aero.cdA).toBeGreaterThan(base.aero.cdA);
    // A long car is calmer and turns in less.
    const long = car({}, { length: 60 });
    expect(long.maxSteer).toBeLessThan(base.maxSteer);
    expect(long.tires.rearLateral).toBeGreaterThan(base.tires.rearLateral);
    // A strong engine weighs more; a wing holds the car down and slows it.
    const v8 = car({ engine: "v8" });
    expect(v8.mass).toBeGreaterThan(base.mass);
    expect(v8.stats.zeroTo100).toBeLessThan(base.stats.zeroTo100);
    const wing = car({ wing: "gt" });
    expect(wing.aero.clA).toBeGreaterThan(base.aero.clA);
    expect(wing.stats.topSpeedKmh).toBeLessThanOrEqual(base.stats.topSpeedKmh);
  });

  it("puts the weight where the engine and the driven wheels are", () => {
    expect(car({ body: "gt", drive: "fwd" }).frontWeight).toBeGreaterThan(car({ body: "gt", drive: "rwd" }).frontWeight);
    expect(car({ body: "supercar", drive: "rwd" }).frontWeight).toBeLessThan(0.46);
  });

  it("starts as a slow class D car and can become a class S one", () => {
    expect(car().carClass).toBe("D");
    const best = car({ body: "hyper", nose: "blade", tail: "high", cabin: "canopy", engine: "v12", drive: "awd", tires: "semi", wing: "gt" }, { wheel: 72, tireWidth: 33 });
    expect(best.carClass).toBe("S");
    expect(performanceIndex(best)).toBeGreaterThan(performanceIndex(car()) + 300);
    // The best parts of all stay behind the ready-made 10-star cars.
    const top = car({ body: "hyper", nose: "needle", tail: "shark", cabin: "slit", engine: "v12t", drive: "awd", tires: "slick", wing: "gt" }, { wheel: 72, tireWidth: 40, ride: -3, glass: 75 });
    expect(referenceLap(top)).toBeGreaterThan(referenceLap(getCar("mercurio")));
  });

  it("takes upgrades and shows them in its rating", () => {
    const c = car({ engine: "v6" });
    const up = applyUpgrades(c, { engine: 3, tires: 3, weight: 3 });
    expect(performanceIndex(up)).toBeGreaterThan(performanceIndex(c));
    expect(starRating(up)).toBeGreaterThan(starRating(c));
  });
});

describe("performance figures", () => {
  it("match the ready-made cars' data cards", () => {
    for (const c of CARS) {
      const run = straightRun(c);
      expect(Math.abs(run.zeroTo100 - c.stats.zeroTo100), c.id).toBeLessThan(0.9);
      expect(Math.abs(run.topSpeedKmh / c.stats.topSpeedKmh - 1), c.id).toBeLessThan(0.08);
    }
  });
});
