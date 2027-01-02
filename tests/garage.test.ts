import { describe, expect, it } from "vitest";
import { SAVE_KEY, SaveManager, checksum, newSave, type KeyValueStore } from "../src/save/SaveManager";
import { CARS, getCar } from "../src/vehicles/CarDefinitions";
import { PAINTS, PAINT_PRICES, isPaintUnlocked, paintPrice, paintsFor } from "../src/vehicles/Paints";
import { referenceLap } from "../src/vehicles/Performance";
import { applyUpgrades, starRating } from "../src/vehicles/Upgrades";
import { GLOWS, GLOW_PRICES, glowColorAt } from "../src/vehicles/Underglow";
import { GLASS_PRICE, GLASSES, factoryGlass } from "../src/vehicles/Glass";
import { FACTORY_RIM, RIM_PRICE, rimFor } from "../src/vehicles/Rims";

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

describe("garage underglow", () => {
  it("starts with no underglow on any car", () => {
    const save = new SaveManager(new MemoryStore());
    for (const car of CARS) expect(save.glowOf(car.id)).toBeNull();
  });

  it("unlocks an underglow for one car with credits and switches it on", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 6000;
    expect(save.unlockGlow("gladius", "cyan")).toBe(true);
    expect(save.data.profile.credits).toBe(6000 - GLOW_PRICES.neon);
    expect(save.glowOf("gladius")).toBe("cyan");
    expect(save.glowOf("fiora")).toBeNull();
    // Switching it off and on again is free; another car cannot use it.
    expect(save.setGlow("gladius", null)).toBe(true);
    expect(save.glowOf("gladius")).toBeNull();
    expect(save.setGlow("gladius", "cyan")).toBe(true);
    expect(save.glowOf("gladius")).toBe("cyan");
    expect(save.setGlow("fiora", "cyan")).toBe(false);
    expect(save.data.profile.credits).toBe(6000 - GLOW_PRICES.neon);
  });

  it("refuses an underglow the player cannot afford, or one that does not exist", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = GLOW_PRICES.animated - 1;
    expect(save.unlockGlow("gladius", "rainbow")).toBe(false);
    expect(save.unlockGlow("gladius", "nope")).toBe(false);
    expect(save.data.profile.credits).toBe(GLOW_PRICES.animated - 1);
    expect(save.glowOf("gladius")).toBeNull();
  });

  it("animates the animated glows and keeps neon steady", () => {
    const neon = GLOWS.find((g) => g.tier === "neon")!;
    expect(glowColorAt(neon, 0)).toEqual(glowColorAt(neon, 3.3));
    const rainbow = GLOWS.find((g) => g.id === "rainbow")!;
    expect(glowColorAt(rainbow, 0)).not.toEqual(glowColorAt(rainbow, 1.3));
    for (const g of GLOWS)
      for (let t = 0; t < 10; t += 0.37) {
        const c = glowColorAt(g, t);
        for (const v of [c.r, c.g, c.b, c.k]) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
  });

  it("keeps old saves without underglow or tints working", () => {
    const old = newSave() as unknown as { garage: Record<string, unknown> };
    old.garage = { owned: ["gladius"], selected: "gladius", paint: {}, upgrades: {}, colors: {} };
    const store = new MemoryStore();
    store.setItem(SAVE_KEY, JSON.stringify({ checksum: checksum(JSON.stringify(old)), data: old }));
    const save = new SaveManager(store);
    expect(save.glowOf("gladius")).toBeNull();
    expect(save.glassOf("gladius")).toBe("smoke");
    save.data.profile.credits = 9000;
    expect(save.unlockGlow("gladius", "pink")).toBe(true);
    expect(save.unlockGlass("gladius", "ruby")).toBe(true);
  });
});

describe("garage window tints", () => {
  it("gives every car its factory tint for free", () => {
    const save = new SaveManager(new MemoryStore());
    for (const car of CARS) expect(save.glassOf(car.id)).toBe(factoryGlass(car));
    expect(factoryGlass(getCar("grsport"))).toBe("blue");
    expect(GLASSES.map((g) => g.id)).toContain(factoryGlass(getCar("gladius")));
  });

  it("unlocks a tint for one car with credits and puts it on", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 2000;
    expect(save.unlockGlass("gladius", "gold")).toBe(true);
    expect(save.data.profile.credits).toBe(2000 - GLASS_PRICE);
    expect(save.glassOf("gladius")).toBe("gold");
    expect(save.glassOf("fiora")).toBe("smoke");
    // Back to the factory tint (free), then the bought one again (free).
    expect(save.unlockGlass("gladius", "smoke")).toBe(true);
    expect(save.glassOf("gladius")).toBe("smoke");
    expect(save.unlockGlass("gladius", "gold")).toBe(true);
    expect(save.data.profile.credits).toBe(2000 - GLASS_PRICE);
    // Not affordable
    expect(save.unlockGlass("gladius", "ruby")).toBe(false);
    expect(save.glassOf("gladius")).toBe("gold");
  });
});

describe("garage rims", () => {
  it("gives every car its factory rims for free", () => {
    const save = new SaveManager(new MemoryStore());
    for (const car of CARS) {
      expect(save.rimOf(car.id)).toBe(FACTORY_RIM);
      expect(rimFor(car, save.rimOf(car.id)).hex).toBe(car.colors.rim);
    }
  });

  it("unlocks a rim colour for one car with credits and puts it on", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 2000;
    expect(save.unlockRim("gladius", "gold")).toBe(true);
    expect(save.data.profile.credits).toBe(2000 - RIM_PRICE);
    expect(save.rimOf("gladius")).toBe("gold");
    expect(save.rimOf("fiora")).toBe(FACTORY_RIM);
    expect(save.unlockRim("gladius", FACTORY_RIM)).toBe(true);
    expect(save.unlockRim("gladius", "gold")).toBe(true);
    expect(save.data.profile.credits).toBe(2000 - RIM_PRICE);
    expect(save.unlockRim("gladius", "chrome")).toBe(false);
    expect(save.unlockRim("gladius", "nope")).toBe(false);
    expect(save.rimOf("gladius")).toBe("gold");
  });
});

describe("star rating", () => {
  it("rates every car from 1 to 5 stars in half steps (star cars: their own rating, up to 20)", () => {
    for (const car of CARS) {
      const r = starRating(car);
      expect(r).toBeGreaterThanOrEqual(1);
      expect(r).toBeLessThanOrEqual(car.stars === undefined ? 5 : 20);
      // Cars with their own fixed rating (Ocean: 2⅓, the star cars 6–10) keep it.
      if (car.stars !== undefined) expect(r).toBe(car.stars);
      else expect(r * 2).toBe(Math.round(r * 2));
    }
  });

  it("opens 6 stars at level 20, 7 at 30, 8 at 40, 9 at 60 and 10 at 80 and 90, each faster than the last", () => {
    const table: [string, number, number][] = [["fulmen", 6, 20], ["tempesta", 7, 30], ["cometa", 8, 40], ["fenice", 9, 60], ["mercurio", 10, 80], ["giove", 10, 90]];
    let lastTop = getCar("vulcano").stats.topSpeedKmh;
    for (const [id, stars, level] of table) {
      const car = getCar(id);
      expect(car.id).toBe(id);
      expect(starRating(car)).toBe(stars);
      expect(car.unlockLevel).toBe(level);
      expect(car.playerOnly).toBe(true);
      expect(car.stats.topSpeedKmh).toBeGreaterThan(lastTop);
      lastTop = car.stats.topSpeedKmh;
    }
    // Giove is the fastest of them all (but for NEXUS R-1 and AirTiger, made for their speed).
    expect(Math.max(...CARS.filter((c) => !c.nexus && !c.tiger).map((c) => c.stats.topSpeedKmh))).toBe(getCar("giove").stats.topSpeedKmh);
  });

  it("opens Vampa (6.5 stars) at level 1, with a pace between Fulmen and Tempesta", () => {
    const vampa = getCar("vampa");
    expect(vampa.id).toBe("vampa");
    expect(starRating(vampa)).toBe(6.5);
    expect(vampa.unlockLevel).toBe(1);
    expect(vampa.playerOnly).toBe(true);
    const laps = ["fulmen", "vampa", "tempesta"].map((id) => referenceLap(getCar(id)));
    expect(laps[1]).toBeLessThan(laps[0]);
    expect(laps[2]).toBeLessThan(laps[1]);
  });

  it("opens NEXUS R-1 (6 stars) at level 1, with the speed it was asked to have", () => {
    const nexus = getCar("nexus");
    expect(nexus.id).toBe("nexus");
    expect(nexus.nexus).toBe(true);
    expect(starRating(nexus)).toBe(6);
    expect(nexus.unlockLevel).toBe(1);
    expect(nexus.playerOnly).toBe(true);
    expect(nexus.stats.topSpeedKmh).toBe(480);
    // No other car can fly.
    expect(CARS.filter((c) => c.nexus).map((c) => c.id)).toEqual(["nexus"]);
  });

  it("gives Ocean 2⅓ stars, a 150 ¢ price and its door lettering; upgrades add to its stars", () => {
    const ocean = getCar("ocean");
    expect(ocean.id).toBe("ocean");
    expect(starRating(ocean)).toBeCloseTo(7 / 3);
    expect(ocean.price).toBe(150);
    expect(ocean.slogan).toBe("You are in the ocean");
    const maxed = applyUpgrades(ocean, { engine: 3, tires: 3, brakes: 3, suspension: 3, weight: 3, aero: 3 });
    expect(starRating(maxed)).toBeGreaterThan(7 / 3);
  });

  it("rates the S class above the starter cars, and upgrades never lower it", () => {
    expect(starRating(getCar("lupa"))).toBeGreaterThan(starRating(getCar("gladius")));
    const maxed = applyUpgrades(getCar("gladius"), { engine: 3, tires: 3, brakes: 3, suspension: 3, weight: 3, aero: 3 });
    expect(starRating(maxed)).toBeGreaterThan(starRating(getCar("gladius")));
  });
});
