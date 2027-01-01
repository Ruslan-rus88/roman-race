import { describe, expect, it } from "vitest";
import { MAX_BUILDS, SaveManager, migrate, newSave, type KeyValueStore } from "../src/save/SaveManager";
import { hasProgress, mergeSaves } from "../src/save/SaveSync";
import { cleanBuild, isBuiltId, missingItems, newBuild, randomBuild, type CarBuild } from "../src/vehicles/CarBuild";
import { CARS, findCar, getCar } from "../src/vehicles/CarDefinitions";
import { applyUpgrades, performanceIndex, upgradeCost } from "../src/vehicles/Upgrades";

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
}

const build = (name: string, change: (b: CarBuild) => void = () => {}): CarBuild => {
  const b = newBuild(name);
  change(b);
  return b;
};
const v8 = (b: CarBuild) => (b.parts.engine = "v8");

describe("the Workshop's cars", () => {
  it("are found like any other car, and come back after a reload", () => {
    const store = new MemoryStore();
    const a = new SaveManager(store);
    const id = a.saveBuild(build("Nonna", (b) => (b.parts.body = "city")))!;
    expect(isBuiltId(id) && !CARS.some((c) => c.id === id)).toBe(true);
    expect(getCar(id)).toMatchObject({ id, name: "Nonna", custom: true });
    const b = new SaveManager(store);
    expect(b.data.garage.builds[id].parts.body).toBe("city");
    expect(getCar(id).body.length).toBeCloseTo(3.35);
    expect(getCar(id)).toBe(getCar(id)); // assembled once
    expect(b.cars().map((c) => c.id)).toContain(id);
  });

  it("change when they are edited, under the same id", () => {
    const save = new SaveManager(new MemoryStore());
    const id = save.saveBuild(build("One"))!;
    const before = getCar(id);
    expect(save.saveBuild(build("Two", (b) => (b.sizes.length = 40)), id)).toBe(id);
    expect(getCar(id).name).toBe("Two");
    expect(getCar(id).wheelbase).toBeGreaterThan(before.wheelbase);
    expect(save.builtCars()).toHaveLength(1);
  });

  it("can be saved with parts still to buy, but not raced", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.profile.credits = 20000;
    const id = save.saveBuild(build("Later", v8))!;
    expect(save.owns(id)).toBe(false);
    expect(save.cars().map((c) => c.id)).not.toContain(id);
    save.data.garage.selected = id;
    expect(save.fixSelected()).toBe("gladius");
    expect(save.buyItems(save.missing(save.data.garage.builds[id]))).toBe(true);
    expect(save.data.profile.credits).toBe(4000);
    expect(save.owns(id)).toBe(true);
    // Good for every car, and never paid twice.
    const other = save.saveBuild(build("Second", v8))!;
    expect(save.owns(other)).toBe(true);
    expect(save.buyItems(missingItems(build("x", v8), [], 1))).toBe(true);
    expect(save.data.profile.credits).toBe(4000);
  });

  it("sell nothing that is too dear or comes with a level", () => {
    const save = new SaveManager(new MemoryStore());
    const rare = missingItems(build("x", (b) => (b.parts.nose = "shark")), [], 1);
    expect(rare).toMatchObject([{ key: "nose:shark", level: 18 }]);
    expect(save.buyItems(rare)).toBe(false);
    expect(save.buyItems(missingItems(build("x", v8), [], 1))).toBe(false);
    expect(save.data).toMatchObject({ profile: { credits: 5000 }, garage: { parts: [] } });
  });

  it("count special colours as parts to buy; the plain ones are free", () => {
    expect(missingItems(newBuild(), [], 1)).toEqual([]);
    const b = build("x", (x) => Object.assign(x.look, { paint: "#d4af37", glass: "ruby", rim: "gold", glow: "rainbow" }));
    expect(missingItems(b, [], 1).map((i) => [i.key, i.price])).toEqual([["paint:#d4af37", 3000], ["glass:ruby", 1500], ["rim:gold", 1200], ["glow:rainbow", 5000]]);
    b.look.paint = "#123456"; // a colour of their own
    expect(missingItems(b, ["glass:ruby", "rim:gold", "glow:rainbow"], 1)).toEqual([]);
  });

  it("wear the colours of their build", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.garage.parts = ["glow:cyan"];
    const id = save.saveBuild(build("x", (b) => Object.assign(b.look, { paint: "#1f5fae", glow: "cyan", rim: "factory" })))!;
    expect([save.paintOf(id), save.glassOf(id), save.rimOf(id), save.glowOf(id)]).toEqual(["#1f5fae", "smoke", "factory", "cyan"]);
    save.setPaint(id, "#ffffff"); // the race setup must not leave a second paint behind
    expect(save.data.garage.paint).toEqual({});
    expect(save.glowOf("gladius")).toBe(null);
  });

  it("take upgrades on top of their parts", () => {
    const save = new SaveManager(new MemoryStore());
    const car = getCar(save.saveBuild(newBuild("x"))!);
    expect(performanceIndex(applyUpgrades(car, { engine: 3, tires: 3 }))).toBeGreaterThan(performanceIndex(car));
    expect(upgradeCost(car, "engine", 1)).toBeGreaterThan(0);
  });

  it("can be scrapped: the parts stay", () => {
    const save = new SaveManager(new MemoryStore());
    save.data.garage.parts = ["engine:v8"];
    const id = save.saveBuild(build("x", v8))!;
    save.data.garage.selected = id;
    save.data.garage.upgrades[id] = { engine: 2 };
    expect(save.scrapBuild(id)).toBe(true);
    expect(save.data.garage).toMatchObject({ selected: "gladius", builds: {}, parts: ["engine:v8"], scrapped: [id] });
    expect(save.data.garage.upgrades[id]).toBeUndefined();
    expect(findCar(id)).toBeUndefined();
    expect(getCar(id)).toBe(CARS[0]);
    expect(save.scrapBuild(id)).toBe(false);
  });

  it("stay as they are while they race in a championship", () => {
    const save = new SaveManager(new MemoryStore());
    const id = save.saveBuild(newBuild("x"))!;
    save.data.progress.championship = { id: "c", round: 1, carId: id, difficulty: "amateur", points: {}, results: [] };
    expect(save.saveBuild(build("y"), id)).toBe(null);
    expect(save.scrapBuild(id)).toBe(false);
    expect(getCar(id).name).toBe("x");
  });

  it("have room for only so many", () => {
    const save = new SaveManager(new MemoryStore());
    const ids = Array.from({ length: MAX_BUILDS }, (_, i) => save.saveBuild(build(`${i}`)));
    expect(new Set(ids).size).toBe(MAX_BUILDS);
    expect(save.saveBuild(build("more"))).toBe(null);
    expect(save.saveBuild(build("again"), ids[0]!)).toBe(ids[0]);
    // A full Workshop is a small part of what the server takes (256 KB).
    expect(JSON.stringify(save.data.garage).length).toBeLessThan(25000);
  });

  it("can be a surprise made of the parts the player has", () => {
    for (let i = 0; i < 200; i++) {
      const b = randomBuild("x", ["engine:v8", "glow:cyan"], 20);
      expect(missingItems(b, ["engine:v8", "glow:cyan"], 20)).toEqual([]);
      expect(cleanBuild(JSON.parse(JSON.stringify(b)))).toEqual(b);
    }
  });
});

describe("built cars in saves", () => {
  it("are empty in an older save, and put right in a broken one", () => {
    const old = JSON.parse(JSON.stringify(newSave())) as Record<string, any>;
    for (const k of ["builds", "parts", "scrapped"]) delete old.garage[k];
    expect(migrate(old, false).garage).toMatchObject({ builds: {}, parts: [], scrapped: [] });
    old.garage.builds = { my_1: { name: "ok", parts: { body: "nope" } }, gladius: newBuild(), my_2: null };
    old.garage.parts = ["engine:v8", 5, "engine:v8"];
    const g = migrate(old, false).garage;
    expect(Object.keys(g.builds).sort()).toEqual(["my_1", "my_2"]);
    expect(g.builds.my_1).toMatchObject({ name: "ok", parts: { body: "hatch" }, at: 0 });
    expect(g.parts).toEqual(["engine:v8"]);
    expect(migrate(JSON.parse(JSON.stringify(migrate(old, false))), false).garage).toEqual(g);
  });

  it("come together from two devices", () => {
    const a = newSave();
    const b = newSave();
    a.garage.builds = { my_1: { ...build("old"), at: 1 }, my_a: { ...build("a"), at: 1 }, my_gone: { ...build("gone"), at: 9 } };
    b.garage.builds = { my_1: { ...build("new"), at: 2 }, my_b: { ...build("b"), at: 1 } };
    a.garage.parts = ["engine:v8"];
    b.garage.parts = ["engine:v8", "wing:gt"];
    b.garage.scrapped = ["my_gone"];
    a.garage.upgrades = { my_gone: { engine: 1 } };
    a.garage.selected = "my_a";
    a.profile.xp = 100;
    for (const m of [mergeSaves(a, b), mergeSaves(b, a)]) {
      expect(Object.fromEntries(Object.entries(m.garage.builds).map(([id, x]) => [id, x.name]))).toEqual({ my_1: "new", my_a: "a", my_b: "b" });
      expect([...m.garage.parts].sort()).toEqual(["engine:v8", "wing:gt"]);
      expect(m.garage).toMatchObject({ selected: "my_a", scrapped: ["my_gone"], upgrades: {} });
    }
  });

  it("make a guest's progress worth keeping", () => {
    const s = newSave();
    expect(hasProgress(s)).toBe(false);
    s.garage.builds.my_1 = { ...newBuild("x"), at: 1 };
    expect(hasProgress(s)).toBe(true);
  });
});
