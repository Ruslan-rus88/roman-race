/** Online weapon targets: Fire goes to the leader, Dabcha to everyone ahead. */
import { describe, expect, it } from "vitest";
import { Weapons } from "../src/game/Weapons";
import type { RaceCar } from "../src/game/RaceSession";

/** A car that has driven `progress` m of the race. */
const car = (id: string, progress: number, more: Partial<RaceCar> = {}): RaceCar => ({ id, eliminated: false, finished: false, state: { progress }, ...more }) as unknown as RaceCar;

describe("online weapon targets", () => {
  // pl1 leads, pl4 is last.
  const pl1 = car("pl1", 900);
  const pl2 = car("pl2", 700);
  const pl3 = car("pl3", 500);
  const pl4 = car("pl4", 300);
  const cars = [pl3, pl1, pl4, pl2];

  it("sends Fire to the leader, not the car just ahead, however far it is", () => {
    expect(Weapons.leaderAhead(pl3, cars)).toBe(pl1);
    expect(Weapons.leaderAhead(pl4, cars)).toBe(pl1);
    expect(Weapons.leaderAhead(pl2, cars)).toBe(pl1);
    // The leader has nobody to hit.
    expect(Weapons.leaderAhead(pl1, cars)).toBeNull();
  });

  it("skips a leader that has finished or left: the first one still racing gets it", () => {
    const done = car("done", 2000, { finished: true });
    const gone = car("gone", 1500, { eliminated: true });
    expect(Weapons.leaderAhead(pl3, [...cars, done, gone])).toBe(pl1);
  });

  it("makes only the cars ahead dance", () => {
    expect(Weapons.carsAhead(pl3, cars)).toEqual([pl1, pl2]);
    expect(Weapons.carsAhead(pl1, cars)).toEqual([]);
    expect(Weapons.carsAhead(pl4, cars)).toEqual([pl3, pl1, pl2]);
  });
});

describe("Turn Ice Cream", () => {
  it("is the Ice Cream car's own weapon", async () => {
    const { weaponsFor, weaponFor } = await import("../src/game/WeaponDefs");
    expect(weaponsFor("icecream").some((w) => w.id === "icecream")).toBe(true);
    expect(weaponsFor("gladius").some((w) => w.id === "icecream")).toBe(false);
    expect(weaponFor("icecream", "gladius")).toBe("fire");
  });

  it("lasts 10 s a place of the thrower, and 60 s when the thrower is last", async () => {
    const { iceCreamTime } = await import("../src/game/WeaponDefs");
    expect(iceCreamTime(1, 6)).toBe(10);
    expect(iceCreamTime(2, 6)).toBe(20);
    expect(iceCreamTime(3, 6)).toBe(30);
    expect(iceCreamTime(5, 6)).toBe(50);
    expect(iceCreamTime(6, 6)).toBe(60);
    // Two cars: second is last
    expect(iceCreamTime(2, 2)).toBe(60);
    // A field of 8: the places before the last stop at 50 s, the last gets the most.
    expect(iceCreamTime(7, 8)).toBe(50);
    expect(iceCreamTime(8, 8)).toBe(60);
  });
});
