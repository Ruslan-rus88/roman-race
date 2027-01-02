import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HavokPlugin, MeshBuilder, NullEngine, PhysicsAggregate, PhysicsShapeType, Quaternion, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { BOOSTER_ACCEL, BOOSTER_TIME } from "../src/game/Booster";
import { FLY, FlyTimer } from "../src/game/Fly";
import { FlyDrive, type FlyRoad } from "../src/physics/FlyDrive";
import { Vehicle, emptyInput } from "../src/physics/Vehicle";
import { straightRun } from "../src/vehicles/Performance";
import { getCar } from "../src/vehicles/CarDefinitions";
import { DIFFICULTIES } from "../src/game/Difficulty";
import { defaultBindings, normalizeBindings } from "../src/input/Bindings";
import { cleanSnapshot } from "../server/index";

describe("NEXUS R-1", () => {
  it("really drives 480 km/h (1.5 times its first 320), and 0-100 as its card says", () => {
    const run = straightRun(getCar("nexus"));
    expect(run.topSpeedKmh).toBeGreaterThan(470);
    expect(run.topSpeedKmh).toBeLessThan(492);
    expect(Math.abs(run.zeroTo100 - 2.3)).toBeLessThan(0.2);
  });
});

describe("Fly: time and keys", () => {
  const run = (t: FlyTimer, seconds: number) => {
    const said: string[] = [];
    for (let i = 0; i < Math.round(seconds * 120); i++) {
      const r = t.update(1 / 120);
      if (r) said.push(r);
    }
    return said;
  };
  it("lasts its time, recharges, and is ready again", () => {
    const t = new FlyTimer();
    expect(t.start()).toBe(true);
    expect(t.start()).toBe(false);
    expect(run(t, FLY.time - 0.1)).toEqual([]);
    expect(run(t, 0.2)).toEqual(["over"]);
    expect(t.start()).toBe(false);
    expect(run(t, FLY.recharge - 0.3)).toEqual([]);
    expect(t.charge).toBeGreaterThan(0.9);
    expect(run(t, 0.5)).toEqual(["ready"]);
    expect(t.charge).toBe(1);
    expect(t.start()).toBe(true);
  });
  it("landed early it recharges from then; ending it on the ground costs nothing", () => {
    const t = new FlyTimer();
    t.end();
    expect(t.ready).toBe(true);
    t.start();
    run(t, 2);
    t.end();
    expect(t.wait).toBe(FLY.recharge);
  });
  it("is on H, a key like the others; older saves get it without losing a key of theirs", () => {
    expect(defaultBindings().fly).toEqual(["KeyH"]);
    const { fly: _, ...old } = defaultBindings();
    expect(normalizeBindings(old).fly).toEqual(["KeyH"]);
    const taken = normalizeBindings({ ...old, weapon: ["KeyH"] });
    expect(taken.weapon).toEqual(["KeyH"]);
    expect(taken.fly.length).toBe(1);
    expect(taken.fly).not.toEqual(["KeyH"]);
  });
  it("the server passes on that a car flies, and nothing else in its place", () => {
    const s = { t: 1, p: [0, 1, 0], q: [0, 0, 0, 1], v: [0, 0, 0], sp: 0, st: 0, rpm: 900, g: 1, th: 0, br: 0, b: 0, pr: 0, lp: 0, bl: 0, ft: 0 };
    expect(cleanSnapshot({ ...s, fl: 1 })!.fl).toBe(1);
    expect(cleanSnapshot({ ...s, fl: { x: "y" } })!.fl).toBe(1);
    expect("fl" in cleanSnapshot(s)!).toBe(false);
  });
});

const DT = 1 / 120;
async function setup() {
  const wasmBinary = fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm"));
  const hk = await HavokPhysics({ wasmBinary } as never);
  const scene = new Scene(new NullEngine());
  scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
  const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
  physics.setTimeStep(DT);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = MeshBuilder.CreateBox("b", { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    return new PhysicsAggregate(m, PhysicsShapeType.BOX, { mass: 0 }, scene);
  };
  box(4000, 1, 4000, 0, -0.5, 0);
  const def = getCar("nexus");
  const node = new TransformNode("car", scene);
  node.rotationQuaternion = Quaternion.Identity();
  node.position = new Vector3(0, def.cogHeight + 0.05, -1500);
  const v = new Vehicle(scene, node, def, physics, { ...DIFFICULTIES.amateur.assists, autoGearbox: true }, () => "asphalt");
  const input = emptyInput();
  const road: FlyRoad = { y: 0, slope: 0, up: Vector3.Up(), right: Vector3.Right(), lateral: 0, limit: 7 };
  const go = (seconds: number, each?: () => void) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      road.lateral = node.position.x;
      v.step(DT, input);
      (physics as unknown as { _step: (d: number) => void })._step(DT);
      each?.();
    }
  };
  const height = () => node.position.y - def.cogHeight;
  const upright = () => Vector3.TransformNormal(Vector3.Up(), node.computeWorldMatrix(true)).y;
  return { v, def, node, input, go, box, road, height, upright, fly: () => (v.fly = new FlyDrive(v, () => road)) };
}

describe("NEXUS R-1 flying", () => {
  it("rises smoothly to its height, flies level, and lands on its wheels at speed", async () => {
    const { v, go, input, height, upright, fly, node } = await setup();
    input.throttle = 1;
    go(3);
    fly();
    let rise = 0;
    let min = 1;
    let last = height();
    const watch = () => {
      rise = Math.max(rise, Math.abs(height() - last) / DT);
      last = height();
      min = Math.min(min, upright());
    };
    go(3, watch);
    expect(height()).toBeGreaterThan(FLY.cruise - 0.35);
    expect(height()).toBeLessThan(FLY.cruise + 0.35);
    v.fly!.climb = true;
    go(1.5, watch);
    expect(height()).toBeGreaterThan(4.6);
    expect(height()).toBeLessThan(5.05);
    v.fly!.land();
    go(3, watch);
    expect(v.fly).toBeNull();
    expect(v.wheels.every((w) => w.grounded)).toBe(true);
    expect(rise).toBeLessThan(6);
    expect(min).toBeGreaterThan(0.95);
    expect(Math.abs(height())).toBeLessThan(0.15);
    expect(Math.abs(node.position.x)).toBeLessThan(0.5);
    // And drives on.
    const s = v.speed;
    go(1);
    expect(v.speed).toBeGreaterThan(s);
  });
  it("flies over an obstacle the wheels would hit", async () => {
    const { v, go, input, fly, node, box, height } = await setup();
    input.throttle = 1;
    go(2);
    fly();
    go(2);
    const z = node.position.z;
    box(12, 1.4, 1, 0, 0.7, z + 30);
    const before = v.speed;
    go(1.5);
    expect(node.position.z).toBeGreaterThan(z + 32);
    expect(v.speed).toBeGreaterThan(before * 0.95);
    expect(height()).toBeGreaterThan(2);
  });
  it("steers, but is turned back at the edge of the road", async () => {
    const { go, input, fly, node, v, height } = await setup();
    input.throttle = 1;
    go(2);
    fly();
    go(1.5);
    input.steer = 0.5;
    let far = 0;
    go(4, () => (far = Math.max(far, Math.abs(node.position.x))));
    // (The road is 7 m wide on each side, the car 1 m.)
    expect(far).toBeGreaterThan(5);
    expect(far).toBeLessThan(7.5);
    // Landing it comes in over the road first, still steered outwards.
    v.fly!.land();
    go(4, () => {
      if (v.fly && height() < 0.5) expect(Math.abs(node.position.x)).toBeLessThan(6.3);
    });
    expect(v.fly).toBeNull();
  });
  it("stays under a roof", async () => {
    const { go, input, fly, node, box, height, v } = await setup();
    input.throttle = 0.5;
    box(20, 0.5, 400, 0, 4.25, -1400); // its underside is 4 m up
    fly();
    v.fly!.climb = true;
    let max = 0;
    go(5, () => (max = Math.max(max, height())));
    expect(max).toBeGreaterThan(1.5);
    expect(max + 0.75).toBeLessThan(4);
    expect(node.position.y).toBeLessThan(4);
  });
  it("lands from any state, also standing still and while held by a weapon", async () => {
    const { go, fly, v, upright } = await setup();
    fly();
    go(1);
    v.stun(3, 2);
    go(1);
    v.fly!.land();
    go(4);
    expect(v.fly).toBeNull();
    expect(upright()).toBeGreaterThan(0.98);
  });
  it("keeps the speed it took off with, also with no throttle, at any speed", async () => {
    for (const kmh of [80, 200, 330, 470]) {
      const { v, go, input, fly, upright } = await setup();
      v.body.setLinearVelocity(new Vector3(0, 0, kmh / 3.6));
      input.throttle = 1;
      go(0.5);
      input.throttle = 0;
      const before = v.speed;
      fly();
      go(5);
      expect(v.speed / before, `${kmh} km/h`).toBeGreaterThan(0.97);
      expect(v.speed / before, `${kmh} km/h`).toBeLessThan(1.03);
      v.fly!.land();
      go(2.5);
      expect(v.fly).toBeNull();
      expect(upright()).toBeGreaterThan(0.98);
    }
  });
  it("gains speed on the throttle as it does on the road, and brakes", async () => {
    const speedAfter = async (flying: boolean) => {
      const { v, go, input, fly } = await setup();
      v.body.setLinearVelocity(new Vector3(0, 0, 50));
      input.throttle = 1;
      go(1);
      if (flying) fly();
      go(4);
      const fast = v.speed;
      if (flying) {
        input.throttle = 0;
        input.brake = 1;
        go(1);
        expect(v.speed).toBeLessThan(fast - 10);
      }
      return fast;
    };
    const road = await speedAfter(false);
    const air = await speedAfter(true);
    expect(road).toBeGreaterThan(65);
    expect(Math.abs(air / road - 1)).toBeLessThan(0.06);
  });
  it("the normal booster pushes it in the air too", async () => {
    const { v, go, input, fly } = await setup();
    v.body.setLinearVelocity(new Vector3(0, 0, 50));
    go(0.5);
    fly();
    go(0.5);
    const before = v.speed;
    v.startBoost(BOOSTER_TIME, BOOSTER_ACCEL);
    input.throttle = 0;
    go(3);
    expect(v.speed).toBeGreaterThan(before + 25);
  });
});
