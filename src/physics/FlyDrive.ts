import { PhysicsMotionType, PhysicsRaycastResult, Vector3 } from "@babylonjs/core";
import { FLY } from "../game/Fly";
import { dragForce, downforce, GRAVITY } from "./Aero";
import type { Vehicle, VehicleInput } from "./Vehicle";

/** The road under and ahead of a flying car (the race knows it). */
export interface FlyRoad {
  /** Height of the road surface under the car (m) */
  y: number;
  /** How fast the road climbs per metre driven (+ uphill) */
  slope: number;
  /** Unit normal of the road */
  up: Vector3;
  /** Unit vector to the right of the road, how far right of its middle the car is, and how far its edge is (m) */
  right: Vector3;
  lateral: number;
  limit: number;
}

const a1 = new Vector3();
const a2 = new Vector3();

/**
 * NEXUS R-1's Fly: the car rides on energy instead of its wheels. Forces on
 * the same Havok body as always, so it still bumps into walls and cars; only
 * what holds it up and turns it is different. It keeps the speed it took off
 * with (only the brake slows it), and its motor pushes as hard as on the road.
 * Lasts until it has come down again (`down`).
 */
export class FlyDrive {
  /** Height over the ground it is heading for now (m) */
  private want = 0;
  /** Height over the ground (m) */
  height = 0;
  /** Coming down */
  landing = false;
  /** Back on the ground: the wheels take over */
  down = false;
  /** The climb key is held: up to the full height */
  climb = false;
  private landTime = 0;
  private waited = 0;
  private readonly ray = new PhysicsRaycastResult();

  constructor(
    private readonly v: Vehicle,
    private readonly road: () => FlyRoad,
  ) {}

  land(): void {
    this.landing = true;
  }

  /** 0 (on its wheels) .. 1 (flying): folds the wheels away and back out. */
  get fold(): number {
    return Math.min(1, Math.max(0, this.height / 1.2));
  }

  /** One physics step, in place of the tyres. `motor`: what the motor would put down on the road (N). */
  step(dt: number, input: VehicleInput, motor: number, fwd: Vector3, right: Vector3, up: Vector3): void {
    const { v, ray } = this;
    const body = v.body;
    const mass = v.def.mass;
    const p = v.node.position;
    const road = this.road();
    const vel = body.getLinearVelocity();
    const w = body.getAngularVelocity();

    // ---- The ground below: what the ray finds, but never another car (the road under it then).
    let ground = road.y;
    let carBelow = false;
    a1.set(p.x, p.y + 0.3, p.z);
    a2.set(p.x, p.y - 14, p.z);
    v.physics.raycastToRef(a1, a2, ray, { ignoreBody: body });
    if (ray.hasHit) {
      if (ray.body?.getMotionType() === PhysicsMotionType.STATIC) ground = Math.max(ground - 4, ray.hitPointWorld.y);
      else carBelow = true;
    }
    this.height = Math.max(0, p.y - v.def.cogHeight - ground);

    // ---- How high: up to the cruise height, higher while the key is held, down to land.
    const over = Math.abs(road.lateral) - road.limit + (this.landing ? FLY.landEdge : FLY.edge);
    let goal = this.landing ? 0 : this.climb ? FLY.maxHeight - 0.3 : FLY.cruise;
    if (this.landing && carBelow && this.waited < FLY.landWait) {
      // Not onto the roof of another car: wait until it has gone.
      this.waited += dt;
      goal = Math.max(1.8, Math.min(this.want, FLY.cruise));
    } else if (this.landing && over > 0.4) goal = Math.min(this.want, 1.8); // nor onto a barrier: over the road first
    // A roof or a bridge over it: stay under.
    a1.set(p.x, p.y + 0.2, p.z);
    a2.set(p.x, p.y + 7, p.z);
    v.physics.raycastToRef(a1, a2, ray, { ignoreBody: body });
    if (ray.hasHit) goal = Math.min(goal, Math.max(0, this.height + (ray.hitPointWorld.y - p.y) - FLY.headroom));
    const rate = (goal > this.want ? FLY.climb : FLY.sink) * dt;
    this.want += Math.max(-rate, Math.min(rate, goal - this.want));
    const along = Vector3.Dot(vel, fwd);
    const climbing = this.want < goal ? FLY.climb : this.want > goal ? -FLY.sink : 0;
    const vy = road.slope * along + climbing + Math.max(-4, Math.min(5, (this.want - this.height) * 3.5));
    // (Never over its greatest height, not even over a crest.)
    const over5 = Math.max(0, this.height - FLY.maxHeight + 0.2) * 20;
    let ay = Math.max(-26, Math.min(34, (vy - over5 - vel.y) * 9)) + 9.81;
    if (this.landing && this.height < 0.05) ay = Math.min(ay, 4);

    // ---- Forward and back
    const { cdA, clA } = v.def.aero;
    let push = Math.min(FLY.accel, motor / mass);
    // Off the throttle (or between two gears) it makes up for the air, so it keeps its speed.
    // (Not for more than the air at its top speed: what a booster gave beyond that runs out as on the road.)
    if (along > 0.5) push = Math.max(push, dragForce(cdA, Math.min(v.absSpeed, v.def.stats.topSpeedKmh / 3.6)) / mass);
    if (input.brake > 0) push -= along > 0.5 ? input.brake * FLY.brake : input.brake * 3 * Math.max(0, Math.min(1, (along + 5) / 3));
    // ---- Sideways: it holds its line like a car, only softer.
    const side = Vector3.Dot(vel, right);
    // (As fast through a corner as on the road, where the air presses the tyres down.)
    const grip = Math.max(FLY.grip, v.def.tires.mu * (GRAVITY + downforce(clA, Math.max(0, along)) / mass));
    let slip = Math.max(-grip, Math.min(grip, -side * 5));
    // (Flat directions: a car leaning into a corner is not pushed up or down by them.)
    const fx = fwd.x * push + right.x * slip;
    const fz = fwd.z * push + right.z * slip;
    // ---- Over the road: turned back gently at its edge, harder the further out.
    let ex = 0;
    let ez = 0;
    if (over > 0) {
      const s = Math.sign(road.lateral);
      const out = (vel.x * road.right.x + vel.z * road.right.z) * s;
      slip = -s * Math.min(60, over * (this.landing ? 50 : 24) + Math.max(0, out) * 7);
      ex = road.right.x * slip;
      ez = road.right.z * slip;
    }
    body.applyImpulse(a1.set((fx + ex) * mass * dt, ay * mass * dt, (fz + ez) * mass * dt), p);

    // ---- Level with the road, leaning into corners and back a little under power.
    const speed = Math.max(8, Math.abs(along));
    const yaw = Math.max(-1, Math.min(1, input.steer)) * Math.min(FLY.yaw, grip / speed) * (along < -0.5 ? -1 : 1);
    const ease = this.landing ? 0 : 1;
    const lean = -input.steer * 0.22 * ease;
    const pitch = (Math.max(-1, Math.min(1, push / FLY.accel))) * -0.05 * ease;
    // The up axis it should have: the road's, tipped sideways and back.
    a1.copyFrom(road.up);
    a1.x -= right.x * lean - fwd.x * pitch;
    a1.y -= right.y * lean - fwd.y * pitch;
    a1.z -= right.z * lean - fwd.z * pitch;
    a1.normalize();
    // Turn towards it (the cross product is the axis and the angle).
    Vector3.CrossToRef(up, a1, a2);
    const k = 1 - Math.exp(-dt * 9);
    w.x += (a2.x * 5 + up.x * yaw - w.x) * k;
    w.y += (a2.y * 5 + up.y * yaw - w.y) * k;
    w.z += (a2.z * 5 + up.z * yaw - w.z) * k;
    body.setAngularVelocity(w);

    for (const wheel of v.wheels) wheel.rollSpeed = along;
    if (this.landing) {
      this.landTime += dt;
      // Down, or taking far too long (something holds it up): the wheels take over.
      if (this.height < 0.12 || this.landTime > FLY.landWait + 4) this.down = true;
    }
  }
}
