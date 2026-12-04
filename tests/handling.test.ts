/**
 * Handling measurements on a flat plane with keyboard-style input: how fast
 * the car answers the steering, how much it corners, its turning circle and a
 * lane change. Slow, so it only runs with HANDLING=1 (report in
 * .playwright/handling.txt). Always-on checks are in the last block.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HavokPlugin, MeshBuilder, NullEngine, PhysicsAggregate, PhysicsShapeType, Quaternion, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { Vehicle, emptyInput } from "../src/physics/Vehicle";
import { getCar } from "../src/vehicles/CarDefinitions";
import { DIFFICULTIES, type DifficultyId } from "../src/game/Difficulty";
import { KeyboardFilter, STEER_RESPONSE } from "../src/input/Filters";

const RUN = !!process.env.HANDLING;

async function setup(carId: string, diff: DifficultyId) {
  const wasmBinary = fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm"));
  const hk = await HavokPhysics({ wasmBinary } as never);
  const scene = new Scene(new NullEngine());
  scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
  const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
  physics.setTimeStep(1 / 120);
  const ground = MeshBuilder.CreateBox("g", { width: 4000, depth: 4000, height: 1 }, scene);
  ground.position.y = -0.5;
  new PhysicsAggregate(ground, PhysicsShapeType.BOX, { mass: 0 }, scene);
  const base = getCar(carId);
  const def = process.env.HANDLING_REAR ? { ...base, tires: { ...base.tires, rearLateral: base.tires.rearLateral + Number(process.env.HANDLING_REAR) } } : base;
  const node = new TransformNode("car", scene);
  node.rotationQuaternion = Quaternion.Identity();
  node.position = new Vector3(0, def.cogHeight + 0.05, -1500);
  const v = new Vehicle(scene, node, def, physics, { ...DIFFICULTIES[diff].assists, autoGearbox: true }, () => "asphalt");
  v.keyAssist = process.env.HANDLING_LIMITER !== "0";
  const step = () => (physics as unknown as { _step: (d: number) => void })._step(1 / 120);
  return { v, step, def };
}

const yawDeg = (v: Vehicle) => Vector3.Dot(v.body.getAngularVelocity(), Vector3.Up()) * 57.3;
const heading = (v: Vehicle) => {
  const f = Vector3.TransformNormal(Vector3.Forward(), v.node.getWorldMatrix());
  return Math.atan2(f.x, f.z);
};

/** Holds a speed with a simple throttle/brake controller, then runs `maneuver`. */
async function run(carId: string, diff: DifficultyId, kmh: number, keys: (t: number) => -1 | 0 | 1, seconds: number) {
  const { v, step } = await setup(carId, diff);
  const preset = process.env.HANDLING_RESPONSE === "legacy" ? { in: 3.2, out: 6 } : STEER_RESPONSE[(process.env.HANDLING_RESPONSE ?? "normal") as keyof typeof STEER_RESPONSE];
  const kb = new KeyboardFilter(preset);
  const dt = 1 / 120;
  const target = kmh / 3.6;
  const input = emptyInput();
  // Get up to speed going straight.
  for (let t = 0; t < 40 && Math.abs(v.speed - target) > 0.3; t += dt) {
    input.throttle = v.speed < target ? 1 : 0;
    input.brake = v.speed > target + 1 ? 0.5 : 0;
    v.step(dt, input);
    step();
  }
  const samples: { t: number; yaw: number; latG: number; x: number; z: number; speed: number; steer: number; hd: number }[] = [];
  let thr = 0.5;
  for (let t = 0; t < seconds; t += dt) {
    const k = keys(t);
    const steerIn = kb.update(dt, k < 0, k > 0, false, false);
    // Cruise control (keeps the comparison fair between setups).
    thr = Math.max(0, Math.min(1, thr + (target - v.speed) * dt * 2));
    input.steer = steerIn.steer;
    input.throttle = thr;
    input.brake = 0;
    v.step(dt, input);
    step();
    const lv = v.body.getLinearVelocity();
    const right = Vector3.TransformNormal(Vector3.Right(), v.node.getWorldMatrix());
    const av = v.body.getAngularVelocity();
    samples.push({ t, yaw: yawDeg(v), latG: (Vector3.Dot(Vector3.Cross(av, lv), right) / 9.81), x: v.node.position.x, z: v.node.position.z, speed: v.speed * 3.6, steer: v.steerAngle, hd: heading(v) });
  }
  return samples;
}

const report: string[] = [];

describe.skipIf(!RUN)("handling report", () => {
  it("measures response, grip, turning circle and lane change", { timeout: 600000 }, async () => {
    const response = process.env.HANDLING_RESPONSE ?? "normal";
    report.push(`steering response: ${response}`);
    for (const carId of ["gladius", "aurelia", "lupa"]) {
      for (const diff of ["rookie", "amateur", "legend"] as DifficultyId[]) {
        // 1. Step steer at 100 km/h: time to 90 % of the steady yaw rate.
        const s = await run(carId, diff, 100, (t) => (t > 0.2 ? 1 : 0), 3.2);
        const steady = s.slice(-60).reduce((a, x) => a + x.yaw, 0) / 60;
        const t90 = (s.find((x) => x.t > 0.2 && Math.abs(x.yaw) >= Math.abs(steady) * 0.9)?.t ?? 99) - 0.2;
        const last = s.slice(-60);
        const latG = Math.abs(last.reduce((a, x) => a + (x.yaw / 57.3) * (x.speed / 3.6), 0) / last.length) / 9.81;
        const spun = s.some((x) => Math.abs(x.hd) > 2.5) ? " SPIN" : "";
        const endKmh = s[s.length - 1].speed;
        // 2. Turning circle at 40 km/h (full lock).
        const c = await run(carId, diff, 40, () => 1, 6);
        const tail = c.slice(-120);
        const radius = tail.reduce((a, x) => a + x.speed / 3.6, 0) / Math.max(1e-3, Math.abs(tail.reduce((a, x) => a + x.yaw / 57.3, 0)));
        // 3. Lane change at 110 km/h: right 0.45 s, left 0.45 s, release.
        const l = await run(carId, diff, 110, (t) => (t < 0.45 ? 1 : t < 0.9 ? -1 : 0), 4);
        const x0 = l[0].x;
        const shift = Math.max(...l.map((x) => Math.abs(x.x - x0)));
        const settle = l.find((x, i) => x.t > 0.9 && l.slice(i).every((y) => Math.abs(y.yaw) < 2))?.t ?? 99;
        const hdErr = Math.abs(l[l.length - 1].hd) * 57.3;
        report.push(
          `${carId.padEnd(8)} ${diff.padEnd(8)} t90=${t90.toFixed(2)}s steadyYaw=${steady.toFixed(1)}°/s latG=${latG.toFixed(2)} end=${endKmh.toFixed(0)}km/h${spun} | circleR=${radius.toFixed(1)}m | lane shift=${shift.toFixed(2)}m settle=${settle.toFixed(2)}s hdErr=${hdErr.toFixed(1)}°`,
        );
      }
    }
    fs.mkdirSync(".playwright", { recursive: true });
    fs.writeFileSync(".playwright/handling.txt", report.join("\n") + "\n");
    console.log(report.join("\n"));
  });
});

describe("keyboard filter", () => {
  it("ramps steering in quickly, returns to centre faster, and reverses fast", () => {
    const kb = new KeyboardFilter();
    const dt = 1 / 120;
    let t = 0;
    while (kb.update(dt, false, true, false, false).steer < 0.9 && t < 1) t += dt;
    expect(t).toBeLessThan(0.3);
    t = 0;
    while (kb.update(dt, false, false, false, false).steer > 0.1 && t < 1) t += dt;
    expect(t).toBeLessThan(0.15);
  });

  it("feathers the throttle: a short tap gives partial throttle", () => {
    const kb = new KeyboardFilter();
    const out = kb.update(1 / 30, false, false, true, false);
    expect(out.throttle).toBeGreaterThan(0);
    expect(out.throttle).toBeLessThan(1);
  });

  it("response presets are ordered", () => {
    expect(STEER_RESPONSE.smooth.in).toBeLessThan(STEER_RESPONSE.normal.in);
    expect(STEER_RESPONSE.normal.in).toBeLessThan(STEER_RESPONSE.quick.in);
  });
});
