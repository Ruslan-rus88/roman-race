import { describe, expect, it } from "vitest";
import { BACKUP_KEY, GHOST_PREFIX, SAVE_KEY, SaveManager, type KeyValueStore, xpForLevel } from "../src/save/SaveManager";

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  quota = Infinity;
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    let size = 0;
    for (const [key, val] of this.map) if (key !== k) size += val.length;
    if (size + v.length > this.quota) throw new DOMException("full", "QuotaExceededError");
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

describe("save manager", () => {
  it("creates, saves and reloads progress", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.data.profile.credits = 1234;
    a.save();
    const b = new SaveManager(store);
    expect(b.data.profile.credits).toBe(1234);
  });

  it("restores the backup when the main save is corrupted", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.data.profile.credits = 1;
    a.save();
    a.data.profile.credits = 2;
    a.save(); // backup now holds credits = 1
    store.setItem(SAVE_KEY, store.getItem(SAVE_KEY)!.replace('"credits":2', '"credits":999'));
    const b = new SaveManager(store);
    expect(b.recoveredFrom).toBe("backup");
    expect(b.data.profile.credits).toBe(1);
    expect(store.getItem(BACKUP_KEY)).not.toBeNull();
  });

  it("migrates partial old data with defaults", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.importJson(JSON.stringify({ game: "roman-race", save: { profile: { credits: 77 } } }));
    expect(a.data.profile.credits).toBe(77);
    expect(a.data.settings.units).toBe("kmh");
    expect(() => a.importJson('{"hello":1}')).toThrow();
  });

  it("turns the old rocket cannon into the snow cannon", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.importJson(JSON.stringify({ game: "roman-race", save: { settings: { weapon: "rocket" } } }));
    expect(new SaveManager(store).data.settings.weapon).toBe("snow");
  });

  it("export then import round-trips", () => {
    const a = new SaveManager(new MemoryStore());
    a.data.profile.name = "Livia";
    const text = a.exportJson();
    const b = new SaveManager(new MemoryStore());
    b.importJson(text);
    expect(b.data.profile.name).toBe("Livia");
  });

  it("drops old ghosts when storage is full", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.saveGhost("old", { frames: "x".repeat(3000) });
    store.quota = 5000;
    a.data.profile.name = "y".repeat(1500);
    expect(a.save()).toBe(true);
    expect(store.getItem(GHOST_PREFIX + "old")).toBeNull();
  });

  it("keeps the best lap and detects records", () => {
    const a = new SaveManager(new MemoryStore());
    expect(a.recordRace("t", "gladius", 80, 250)).toBe(true);
    expect(a.recordRace("t", "gladius", 85, 240)).toBe(false);
    expect(a.data.records.t.bestLap).toBe(80);
    expect(a.data.records.t.bestRace).toBe(240);
    expect(a.recordRace("t", "aurelia", 0, 0)).toBe(false);
    expect(a.recordRace("t", "aurelia", 79, 0)).toBe(true);
  });

  it("levels up with XP", () => {
    const a = new SaveManager(new MemoryStore());
    const r = a.addRewards(100, xpForLevel(3));
    expect(r.levelUp).toBe(true);
    expect(a.data.profile.level).toBe(3);
  });
});

describe("a new level gives its car", () => {
  it("opens one car per level from 2 to 15, and the star cars at 20, 30, 40, 60, 80, 90", async () => {
    const { CARS } = await import("../src/vehicles/CarDefinitions");
    const given = CARS.filter((c) => !c.buyOnly && c.unlockLevel > 1);
    const levels = given.map((c) => c.unlockLevel).sort((a, b) => a - b);
    expect(levels).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 20, 30, 40, 60, 80, 90]);
  });

  it("puts the car in the garage, free, when a race reaches its level", () => {
    const save = new SaveManager(new MemoryStore());
    const credits = save.data.profile.credits;
    expect(save.data.garage.owned).not.toContain("muletto");
    const r = save.addRewards(0, xpForLevel(2));
    expect(r.levelUp).toBe(true);
    expect(save.data.profile.level).toBe(2);
    expect(r.newCars).toEqual(["muletto"]);
    expect(save.data.garage.owned).toContain("muletto");
    expect(save.data.profile.credits).toBe(credits);
    // No new level: no car
    expect(save.addRewards(100, 10).newCars).toEqual([]);
    // Two levels at once: both cars
    expect(save.addRewards(0, xpForLevel(4) - save.data.profile.xp).newCars.sort()).toEqual(["erbro", "trattore"]);
  });

  it("never gives Ocean: it must be bought", () => {
    const save = new SaveManager(new MemoryStore());
    save.addRewards(0, xpForLevel(91));
    expect(save.data.profile.level).toBeGreaterThanOrEqual(90);
    expect(save.data.garage.owned).toContain("giove");
    expect(save.data.garage.owned).not.toContain("ocean");
  });

  it("gives an old save the cars its level has already passed", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    a.data.profile.level = 6;
    a.data.garage.owned = ["gladius"];
    a.save();
    const b = new SaveManager(store);
    for (const id of ["muletto", "erbro", "trattore", "aurelia", "rullo"]) expect(b.data.garage.owned).toContain(id);
    expect(b.data.garage.owned).not.toContain("centurion");
  });
});
