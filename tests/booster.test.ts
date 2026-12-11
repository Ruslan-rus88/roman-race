import { describe, expect, it } from "vitest";
import { BOOSTER_RECHARGE, Booster } from "../src/game/Booster";
import { addNewDefaults, defaultBindings, normalizeBindings } from "../src/input/Bindings";

describe("booster", () => {
  it("is ready only after charging for the full recharge time", () => {
    const b = new Booster();
    expect(b.ready).toBe(false);
    expect(b.use()).toBe(false);
    for (let t = 0; t < BOOSTER_RECHARGE - 0.5; t += 0.1) b.recharge(0.1);
    expect(b.ready).toBe(false);
    for (let t = 0; t < 1; t += 0.1) b.recharge(0.1);
    expect(b.ready).toBe(true);
  });

  it("empties when used and has to charge again", () => {
    const b = new Booster();
    b.recharge(BOOSTER_RECHARGE);
    expect(b.use()).toBe(true);
    expect(b.charge).toBe(0);
    expect(b.use()).toBe(false);
  });

  it("has a key by default, also in saves from before the booster", () => {
    expect(defaultBindings().boost).toEqual(["KeyN"]);
    const old = defaultBindings() as Record<string, string[]>;
    delete old.boost;
    expect(addNewDefaults(normalizeBindings(old)).boost).toEqual(["KeyN"]);
  });
});
