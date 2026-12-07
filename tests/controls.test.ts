import { describe, expect, it } from "vitest";
import { BIND_ACTIONS, clearBinding, defaultBindings, keyLabel, normalizeBindings, rebind } from "../src/input/Bindings";
import { shapeAxis } from "../src/input/Filters";
import { migrate } from "../src/save/SaveManager";

describe("key bindings", () => {
  it("defaults give every action a key, with no key used twice", () => {
    const b = defaultBindings();
    const all = BIND_ACTIONS.flatMap((a) => b[a.id]);
    for (const a of BIND_ACTIONS) expect(b[a.id].length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
  });

  it("rebinding moves a key away from its old action", () => {
    let b = defaultBindings();
    b = rebind(b, "handbrake", 0, "KeyW");
    expect(b.handbrake[0]).toBe("KeyW");
    expect(b.accelerate).not.toContain("KeyW");
    expect(b.accelerate).toContain("ArrowUp");
  });

  it("Escape always pauses and actions keep at least one key", () => {
    let b = rebind(defaultBindings(), "reset", 0, "Escape");
    expect(b.pause).toContain("Escape");
    b = clearBinding(b, "camera", 0);
    expect(b.camera.length).toBe(1);
    b = clearBinding(defaultBindings(), "pause", 0);
    expect(b.pause).toContain("Escape");
  });

  it("old saves get Right Shift as a second handbrake key (arrow keys + Space ghost on many keyboards)", () => {
    const old = { ...defaultBindings(), handbrake: ["Space"] };
    const save = migrate({ settings: { keyBindings: old, bindingsRevision: 2 } } as never, false);
    expect(save.settings.keyBindings.handbrake).toEqual(["Space", "ShiftRight"]);
    // A player who already put Right Shift on something else keeps it there.
    const taken = { ...defaultBindings(), handbrake: ["Space"], lookBack: ["ShiftRight"] };
    const kept = migrate({ settings: { keyBindings: taken, bindingsRevision: 2 } } as never, false);
    expect(kept.settings.keyBindings.handbrake).toEqual(["Space"]);
    expect(kept.settings.keyBindings.lookBack).toEqual(["ShiftRight"]);
  });

  it("repairs bad or missing data from old saves", () => {
    const b = normalizeBindings({ accelerate: ["KeyI"], left: "nope", extra: 1 });
    expect(b.accelerate).toEqual(["KeyI"]);
    expect(b.left).toEqual(defaultBindings().left);
    const save = migrate({ settings: { quality: "low" } } as never, false);
    expect(save.settings.keyBindings.brake).toEqual(defaultBindings().brake);
    expect(save.settings.steerResponse).toBe("normal");
    expect(save.settings.customAssists.abs).toBe(true);
  });

  it("names keys readably", () => {
    expect(keyLabel("KeyW")).toBe("W");
    expect(keyLabel("ArrowLeft")).toBe("←");
    expect(keyLabel("Digit3")).toBe("3");
  });
});

describe("stick shaping", () => {
  it("has a dead zone, reaches full lock and keeps the sign", () => {
    expect(shapeAxis(0.05, 0.08, 1.4)).toBe(0);
    expect(shapeAxis(1, 0.08, 1.4)).toBeCloseTo(1);
    expect(shapeAxis(-1, 0.08, 1.4)).toBeCloseTo(-1);
    // A higher curve gives finer control near the centre.
    expect(shapeAxis(0.4, 0.08, 2)).toBeLessThan(shapeAxis(0.4, 0.08, 1));
  });
});
