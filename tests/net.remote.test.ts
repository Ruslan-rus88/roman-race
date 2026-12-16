/** Other players' cars: the interpolation buffer, and the Havok behaviour the remote car body relies on. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HavokPlugin, NullEngine, PhysicsBody, PhysicsMotionType, PhysicsPrestepType, PhysicsShapeBox, Quaternion, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { RemoteDriver } from "../src/net/RemoteDriver";
import type { CarSnapshot } from "../server/protocol";

const snap = (t: number, x: number, vx: number, yaw = 0): CarSnapshot => {
  const q = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
  return { t, p: [x, 0, 0], q: [q.x, q.y, q.z, q.w], v: [vx, 0, 0], sp: vx, st: 0, rpm: 3000, g: 3, th: 1, br: 0, b: 0, pr: x, lp: 0, bl: 0, ft: 0 };
};

describe("remote car interpolation", () => {
  const pos = new Vector3();
  const rot = new Quaternion();

  it("waits for the first state, then holds it before its time", () => {
    const r = new RemoteDriver("p");
    expect(r.sample(1, pos, rot)).toBeNull();
    r.push(snap(1, 10, 20));
    expect(r.sample(0.5, pos, rot)).not.toBeNull();
    expect(pos.x).toBe(10);
  });

  it("moves smoothly between two states (constant speed: exactly in between)", () => {
    const r = new RemoteDriver("p");
    r.push(snap(1, 10, 20));
    r.push(snap(1.05, 11, 20));
    r.sample(1.025, pos, rot);
    expect(pos.x).toBeCloseTo(10.5, 6);
    r.sample(1.01, pos, rot);
    expect(pos.x).toBeCloseTo(10.2, 6);
  });

  it("turns between the two rotations", () => {
    const r = new RemoteDriver("p");
    r.push(snap(1, 0, 0, 0));
    r.push(snap(2, 0, 0, Math.PI / 2));
    r.sample(1.5, pos, rot);
    expect(rot.toEulerAngles().y).toBeCloseTo(Math.PI / 4, 4);
  });

  it("carries on at the last velocity for a moment when states stop coming, then holds", () => {
    const r = new RemoteDriver("p");
    r.push(snap(1, 10, 20));
    r.sample(1.1, pos, rot);
    expect(pos.x).toBeCloseTo(12, 6);
    r.sample(5, pos, rot);
    expect(pos.x).toBeCloseTo(16, 6); // 0.3 s at most
  });

  it("always gives a unit quaternion (Havok ignores a target rotation that is not)", () => {
    const r = new RemoteDriver("p");
    const s = snap(1, 0, 0, 2.1);
    s.q = [0.0009, 0.7615, -0.0009, 0.6482]; // a rounded rotation from a real race: |q| = 1.00002
    r.push(s);
    r.push({ ...s, t: 1.05 });
    for (const t of [0.9, 1.02, 1.2]) {
      r.sample(t, pos, rot);
      expect(rot.length()).toBeCloseTo(1, 12);
    }
  });

  it("jumps instead of sliding across a reset, and ignores late states", () => {
    const r = new RemoteDriver("p");
    r.push(snap(1, 10, 20));
    r.push(snap(1.05, 200, 0));
    r.sample(1.02, pos, rot);
    expect(pos.x).toBe(10);
    r.sample(1.04, pos, rot);
    expect(pos.x).toBe(200);
    r.push(snap(1.03, -50, 0)); // arrived late: dropped
    expect(r.latest!.t).toBe(1.05);
  });
});

describe("remote car body (Havok)", () => {
  async function world() {
    const hk = await HavokPhysics({ wasmBinary: fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm")) } as never);
    const scene = new Scene(new NullEngine());
    scene.enablePhysics(new Vector3(0, 0, 0), new HavokPlugin(false, hk));
    const phys = scene.getPhysicsEngine() as PhysicsEngineV2;
    phys.setTimeStep(1 / 120);
    const step = () => (phys as unknown as { _step: (d: number) => void })._step(1 / 120);
    const box = (type: PhysicsMotionType, x: number) => {
      const node = new TransformNode("n", scene);
      node.position.x = x;
      node.rotationQuaternion = Quaternion.Identity();
      const b = new PhysicsBody(node, type, false, scene);
      b.shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(2, 1, 4), scene);
      b.setMassProperties({ mass: 1200, centerOfMass: Vector3.Zero(), inertia: new Vector3(1, 1, 1), inertiaOrientation: Quaternion.Identity() });
      return { node, b };
    };
    return { step, box };
  }

  it("an animated body goes to its target transform in one step", async () => {
    const { step, box } = await world();
    const { node, b } = box(PhysicsMotionType.ANIMATED, 0);
    const rot = Quaternion.RotationYawPitchRoll(0.3, 0, 0);
    b.setTargetTransform(new Vector3(0.2, 0, 0.1), rot);
    step();
    expect(node.position.x).toBeCloseTo(0.2, 3);
    expect(node.position.z).toBeCloseTo(0.1, 3);
    // (Reached through an angular velocity: within a milliradian; each step aims at the absolute target again.)
    expect(node.rotationQuaternion!.toEulerAngles().y).toBeCloseTo(0.3, 2);
  });

  it("a remote car moved into a local car pushes it", async () => {
    const { step, box } = await world();
    const remote = box(PhysicsMotionType.ANIMATED, 0);
    const local = box(PhysicsMotionType.DYNAMIC, 2.2);
    for (let i = 1; i <= 30; i++) {
      remote.b.setTargetTransform(new Vector3(i * 0.05, 0, 0), Quaternion.Identity());
      step();
    }
    expect(local.node.position.x).toBeGreaterThan(2.6);
    expect(local.b.getLinearVelocity().x).toBeGreaterThan(1);
  });

  it("a teleport prestep moves it far at once", async () => {
    const { step, box } = await world();
    const { node, b } = box(PhysicsMotionType.ANIMATED, 0);
    node.position.set(500, 0, 0);
    b.setPrestepType(PhysicsPrestepType.TELEPORT);
    step();
    b.setPrestepType(PhysicsPrestepType.DISABLED);
    step();
    expect(node.position.x).toBeCloseTo(500, 3);
  });
});
