import { describe, expect, it } from "vitest";
import { SAVE_KEY, SaveManager, checksum, newSave, type KeyValueStore } from "../src/save/SaveManager";
import { CARS, getCar } from "../src/vehicles/CarDefinitions";
import { PAINTS, PAINT_PRICES, isPaintUnlocked, paintPrice, paintsFor } from "../src/vehicles/Paints";
import { applyUpgrades, starRating } from "../src/vehicles/Upgrades";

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

const gold = PAINTS.find((p) => p.name === "Gold")!.hex;
const blue = PAINTS.find((p) => p.name === "Imperial Blue")!.hex;

describe("garage paints", () => {
  it("prices basic colors at 2000 and custom colors at 3000", () => {
    expect(PAINT_PRICES).toEqual({ basic: 2000, custom: 3000 });
    expect(paintPrice(blue)).toBe(2000);
    expect(paintPrice(gold)).toBe(3000);
  });

  it("gives every car only its factory color at first", () => {
    const save = new SaveManager(new MemoryStore());
    for (const car of CARS) {
      const open = paintsFor(car).filter((p) => isPaintUnlocked(car, save.data.garage.colors[car.id], p.hex));
      expect(open.map((p) => p.hex)).toEqual([car.colors.paint]);
    }
  });

  it("unlocks a color for one car with credits and puts it on", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 5000;
    expect(save.unlockPaint("gladius", gold)).toBe(true);
    expect(save.data.profile.credits).toBe(2000);
    expect(save.data.garage.paint.gladius).toBe(gold);
    expect(isPaintUnlocked(getCar("gladius"), save.data.garage.colors.gladius, gold)).toBe(true);
    // Only for that car
    expect(isPaintUnlocked(getCar("fiora"), save.data.garage.colors.fiora, gold)).toBe(false);
    // Picking it again is free
    expect(save.unlockPaint("gladius", gold)).toBe(true);
    expect(save.data.profile.credits).toBe(2000);
  });

  it("refuses a color the player cannot afford", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 2999;
    expect(save.unlockPaint("gladius", gold)).toBe(false);
    expect(save.data.profile.credits).toBe(2999);
    expect(save.data.garage.colors.gladius).toBeUndefined();
  });

  it("keeps colors players already used before paints cost credits", () => {
    const old = newSave() as unknown as { garage: Record<string, unknown> };
    old.garage = { owned: ["gladius"], selected: "gladius", paint: { gladius: blue }, upgrades: {} };
    const store = new MemoryStore();
    store.setItem(SAVE_KEY, JSON.stringify({ checksum: checksum(JSON.stringify(old)), data: old }));
    const save = new SaveManager(store);
    expect(save.data.garage.colors.gladius).toEqual([blue]);
    expect(save.data.garage.paint.gladius).toBe(blue);
  });
});

describe("star rating", () => {
  it("rates every car from 1 to 5 stars in half steps", () => {
    for (const car of CARS) {
      const r = starRating(car);
      expect(r).toBeGreaterThanOrEqual(1);
      expect(r).toBeLessThanOrEqual(5);
      expect(r * 2).toBe(Math.round(r * 2));
    }
  });

  it("rates the S class above the starter cars, and upgrades never lower it", () => {
    expect(starRating(getCar("lupa"))).toBeGreaterThan(starRating(getCar("gladius")));
    const maxed = applyUpgrades(getCar("gladius"), { engine: 3, tires: 3, brakes: 3, suspension: 3, weight: 3, aero: 3 });
    expect(starRating(maxed)).toBeGreaterThan(starRating(getCar("gladius")));
  });
});
