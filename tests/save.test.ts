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
