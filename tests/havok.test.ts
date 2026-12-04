/**
 * Locks in Havok behaviors the vehicle model depends on.
 * (A wrong assumption here once made cars almost unable to turn.)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HavokPlugin, NullEngine, PhysicsBody, PhysicsMotionType, PhysicsShapeBox, Quaternion, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";

async function world() {
  const hk = await HavokPhysics({ wasmBinary: fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm")) } as never);
  const scene = new Scene(new NullEngine());
  scene.enablePhysics(new Vector3(0, 0, 0), new HavokPlugin(false, hk));
  const phys = scene.getPhysicsEngine() as PhysicsEngineV2;
  phys.setTimeStep(1 / 120);
  const step = () => (phys as unknown as { _step: (d: number) => void })._step(1 / 120);
  const body = (mass: number, inertia: number) => {
    const node = new TransformNode("n", scene);
    node.rotationQuaternion = Quaternion.Identity();
    const b = new PhysicsBody(node, PhysicsMotionType.DYNAMIC, false, scene);
    b.shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(1, 1, 1), scene);
    b.setMassProperties({ mass, centerOfMass: Vector3.Zero(), inertia: new Vector3(inertia, inertia, inertia), inertiaOrientation: Quaternion.Identity() });
    b.setAngularDamping(0);
    return { node, b };
  };
  return { step, body };
}

describe("havok assumptions", () => {
  it("inertia is per unit mass (angular velocity = impulse / (I * m))", async () => {
    const { step, body } = await world();
    const { b } = body(1000, 2);
    b.applyAngularImpulse(new Vector3(0, 100, 0));
    step();
    expect(b.getAngularVelocity().y).toBeCloseTo(100 / (2 * 1000), 4);
  });

  it("an off-center impulse follows torque = r x F with the standard cross product", async () => {
    const { step, body } = await world();
    const { b } = body(10, 1);
    b.applyImpulse(new Vector3(0, 0, 10), new Vector3(1, 0, 0));
    step();
    const expected = Vector3.Cross(new Vector3(1, 0, 0), new Vector3(0, 0, 10)).y / (1 * 10);
    expect(b.getAngularVelocity().y).toBeCloseTo(expected, 2);
  });

  it("positive yaw rate turns +Z (forward) toward +X (right)", async () => {
    const { step, body } = await world();
    const { b, node } = body(10, 1);
    b.setAngularVelocity(new Vector3(0, 1, 0));
    step();
    node.computeWorldMatrix(true);
    expect(Vector3.TransformNormal(Vector3.Forward(), node.getWorldMatrix()).x).toBeGreaterThan(0);
  });
});
