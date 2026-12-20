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
