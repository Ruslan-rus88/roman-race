import { describe, expect, it } from "vitest";
import { CAREER, CAREER_EVENTS, CHAMPIONSHIPS, starsFor } from "../src/game/Career";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { CARS, classIndex, getCar } from "../src/vehicles/CarDefinitions";
import { MAX_UPGRADE_LEVEL, UPGRADES, applyUpgrades, performanceIndex, upgradeCost } from "../src/vehicles/Upgrades";
import { SaveManager, type KeyValueStore } from "../src/save/SaveManager";

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
}

const trackKeys = new Set(TRACKS.map((t) => t.key));

describe("career data", () => {
  it("has unique ids and valid tracks, weathers and classes", () => {
    const ids = new Set(CAREER_EVENTS.map((e) => e.id));
    expect(ids.size).toBe(CAREER_EVENTS.length);
    for (const e of CAREER_EVENTS) {
      expect(trackKeys.has(e.trackKey), e.id).toBe(true);
      const env = TRACKS.find((t) => t.key === e.trackKey)!.environment;
      expect(env.weathers, `${e.id} weather`).toContain(e.weather);
      expect(classIndex(e.maxClass)).toBeGreaterThanOrEqual(0);
      if (e.type === "drift") expect(e.driftTargets).toBeDefined();
      if (e.type === "duel") expect(e.opponents).toBe(1);
    }
  });

  it("tiers need more stars than the tiers before can give", () => {
    let available = 0;
    for (const t of CAREER) {
      expect(t.starsToUnlock).toBeLessThanOrEqual(available);
      available += t.events.length * 3;
    }
  });

  it("every first-tier event can be entered with a starter car", () => {
    const starters = new SaveManager(new MemoryStore()).data.garage.owned.map(getCar);
    for (const e of CAREER[0].events) expect(starters.some((c) => classIndex(c.carClass) <= classIndex(e.maxClass))).toBe(true);
  });

  it("championship rounds use existing tracks and allowed weather", () => {
    for (const c of CHAMPIONSHIPS)
      for (const r of c.rounds) {
        expect(trackKeys.has(r.trackKey)).toBe(true);
        expect(TRACKS.find((t) => t.key === r.trackKey)!.environment.weathers).toContain(r.weather);
      }
  });

  it("awards stars by position, lap time and score", () => {
    const race = CAREER_EVENTS.find((e) => e.type === "race")!;
    expect([1, 2, 3, 4].map((p) => starsFor(race, p))).toEqual([3, 2, 1, 0]);
    const duel = CAREER_EVENTS.find((e) => e.type === "duel")!;
    expect([starsFor(duel, 1), starsFor(duel, 2)]).toEqual([3, 0]);
    const ta = CAREER_EVENTS.find((e) => e.type === "timeattack")!;
    const targets: [number, number, number] = [60, 63, 66];
    expect([59, 62, 65, 70, 0].map((t) => starsFor(ta, t, targets))).toEqual([3, 2, 1, 0, 0]);
    const drift = CAREER_EVENTS.find((e) => e.type === "drift")!;
    const [b, s, g] = drift.driftTargets!;
    expect([b - 1, b, s, g].map((v) => starsFor(drift, v))).toEqual([0, 1, 2, 3]);
  });
});

describe("upgrades", () => {
  it("costs rise with level and the car data is not mutated", () => {
    const car = getCar("aurelia");
    const before = JSON.stringify(car);
    for (const u of UPGRADES) {
      for (let l = 1; l < MAX_UPGRADE_LEVEL; l++) expect(upgradeCost(car, u.id, l + 1)).toBeGreaterThan(upgradeCost(car, u.id, l));
    }
    const up = applyUpgrades(car, { engine: 3, tires: 3, weight: 3, aero: 3 });
    expect(JSON.stringify(car)).toBe(before);
    expect(up.mass).toBeLessThan(car.mass);
    expect(up.tires.mu).toBeGreaterThan(car.tires.mu);
    expect(performanceIndex(up)).toBeGreaterThan(performanceIndex(car));
  });

  it("performance index orders the classes", () => {
    const byClass = new Map<number, number[]>();
    for (const c of CARS.filter((car) => !car.playerOnly)) byClass.set(classIndex(c.carClass), [...(byClass.get(classIndex(c.carClass)) ?? []), performanceIndex(c)]);
    const keys = [...byClass.keys()].sort((a, b) => a - b);
    for (let i = 1; i < keys.length; i++) expect(Math.min(...byClass.get(keys[i])!)).toBeGreaterThan(Math.max(...byClass.get(keys[i - 1])!) - 40);
  });
});

describe("career save", () => {
  it("keeps the best result and counts stars", () => {
    const save = new SaveManager(new MemoryStore());
    expect(save.recordEvent("t1-1", 1, 3, true)).toBe(1);
    expect(save.recordEvent("t1-1", 3, 1, true)).toBe(2);
    expect(save.recordEvent("t1-1", 2, 2, true)).toBe(0);
    expect(save.data.progress.career["t1-1"]).toEqual({ stars: 3, best: 1 });
    save.recordEvent("t1-4", 2, 9000, false);
    save.recordEvent("t1-4", 1, 5000, false);
    expect(save.data.progress.career["t1-4"]).toEqual({ stars: 2, best: 9000 });
    expect(save.totalStars).toBe(5);
  });

  it("spends only what the player has", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 1000;
    expect(save.spend(1500)).toBe(false);
    expect(save.spend(600)).toBe(true);
    expect(save.data.profile.credits).toBe(400);
  });
});
