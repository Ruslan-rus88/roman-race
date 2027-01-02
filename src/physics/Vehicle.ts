import {
  Matrix,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsPrestepType,
  PhysicsRaycastResult,
  PhysicsShapeBox,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  type PhysicsEngineV2 as PhysicsEngine,
} from "@babylonjs/core";
import type { CarDef } from "../vehicles/CarDefinitions";
import type { FlyDrive } from "./FlyDrive";
import type { Assists } from "../game/Difficulty";
import { Drivetrain } from "./Drivetrain";
import { CORNER_GRIP, computeTireForces, loadSensitiveMu, type TireForceOutput } from "./Tire";
import { dragForce, downforce, GRAVITY } from "./Aero";
import { SURFACES, surfaceGrip, type SurfaceId } from "./Surfaces";

export interface VehicleInput {
  /** -1 (left) .. 1 (right) */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
}

export function emptyInput(): VehicleInput {
  return { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };
}

export interface WheelState {
  front: boolean;
  left: boolean;
  driven: boolean;
  mountLocal: Vector3;
  /** Suspension compression (m), 0 = fully extended */
  compression: number;
  prevCompression: number;
  grounded: boolean;
  contactPoint: Vector3;
  contactNormal: Vector3;
  surface: SurfaceId;
  fz: number;
  /** Distance from mount to wheel center (for visuals) */
  hubOffset: number;
  /** Rim surface speed (m/s), drives the visual wheel rotation */
  rollSpeed: number;
  steerAngle: number;
  tire: TireForceOutput;
  springRate: number;
}

/** Returns the surface type of whatever a wheel ray hit. */
export type SurfaceLookup = (body: PhysicsBody | undefined, point: Vector3) => SurfaceId;

const UP = Vector3.Up();
const NO_INPUT: VehicleInput = emptyInput();
const tmpV = Array.from({ length: 12 }, () => new Vector3());
/** Front slip angle the steering limiter allows: just past the lateral peak (0.15 rad, see LATERAL_CURVE). */
const LIMITER_SLIP = 0.14;
/** Extra front slip the limiter allows when steering off a wall (rad) */
const WALL_ESCAPE_SLIP = 0.16;
/** Sideways shove off a wall while steering away (m/s²) */
const WALL_ESCAPE_PUSH = 5;
/** Boost pad push (m/s²) */
const BOOST_ACCEL = 8.5;
/** How long (s) a wall contact is remembered; the help fades over the last part */
const WALL_MEMORY = 1.5;
/** Height (× CoG height) of the tires side force: the roll arm of a road tire (1 − 0.35) shrunk by CORNER_GRIP */
const LATERAL_FORCE_HEIGHT = 1 - 0.65 / CORNER_GRIP;
/** How hard the limiter takes lock off when the car yaws faster than its grip allows */
const LIMITER_YAW_GAIN = 3;

export class Vehicle {
  readonly body: PhysicsBody;
  readonly wheels: WheelState[] = [];
  readonly drivetrain: Drivetrain;
  readonly ray = new PhysicsRaycastResult();

  /** Current smoothed steering angle (rad) */
  steerAngle = 0;
  /** Forward speed (m/s, negative when reversing) */
  speed = 0;
  /** Absolute speed (m/s) */
  absSpeed = 0;
  /** Sideways body slip angle (rad) */
  bodySlip = 0;
  wetness = 0;
  /** Extra grip multiplier (rubber banding, damage, ...) */
  gripScale = 1;
  powerScale = 1;
  /** Steering misalignment from crash damage (rad) */
  steerBias = 0;
  /** Player aid for keys and touch buttons: steering held near peak front grip, throttle feathered on wheelspin */
  keyAssist = false;
  private featherFactor = 1;
  /** The steering limiter is holding the front tires at their peak (the driver asks for more) */
  private limiterHolding = false;
  /** What the road is made of: stability control and the steering limiter expect its grip */
  roadSurface: SurfaceId = "asphalt";
  /** How fast the front wheels follow the input (steering response setting) */
  steerRateScale = 1;
  assists: Assists;
  /** Last applied inputs, after assists */
  appliedThrottle = 0;
  appliedBrake = 0;
  absActive = false;
  tcsActive = false;
  /** Last collision impulse magnitude, read and cleared by effects/audio */
  lastImpactImpulse = 0;
  lastImpactPoint = new Vector3();
  /** Parked (start grid): brakes fully on, no gear changes, throttle only revs the engine */
  parked = false;

  /**
   * 0..1: how hard the driver steers away from a wall (or car) the body is
   * touching. Lets the steering limiter open up, eases the throttle and
   * nudges the car off, so it never stays glued to a barrier.
   */
  wallEscape = 0;
  /** Boost pad or booster: seconds of extra push left, and how hard (m/s²) */
  boostTime = 0;
  private boostAccel = BOOST_ACCEL;
  /** Flying (NEXUS R-1): this holds up and drives the car instead of its tyres */
  fly: FlyDrive | null = null;
  /** Weapons: seconds the car is still held (brakes on, sliding to a stop) */
  stunTime = 0;
  private stunLength = 0;
  /** Yaw rate at the start of a stun spin (rad/s), easing to 0 at its end */
  private stunSpin = 0;
  /**
   * Backwards weapon: seconds left rolling back along the road, how fast
   * (m/s), and which way (flat, unit; the race sets it each step to the road
   * backwards where the car is). The driver's pedals do nothing meanwhile.
   */
  rollTime = 0;
  rollSpeed = 0;
  readonly rollDir = new Vector3(0, 0, -1);
  /**
   * Tornado: the car is carried along a path (up into the air, into a river
   * and back onto the road), not driven. The body is animated meanwhile, so
   * nothing holds it up or pushes it off; `carryPath(t)` says where it is t s in.
   */
  private carryPath: ((t: number, pos: Vector3, rot: Quaternion) => void) | null = null;
  private carryTime = 0;
  private carryLength = 0;
  /** Speed (m/s) it drives on at when the carry ends, straight ahead (0: stopped) */
  private carryExit = 0;
  private readonly carryPos = new Vector3();
  private readonly carryRot = new Quaternion();
  /** Highest speed allowed (m/s) and share of the throttle that gets through: the food weapon */
  speedCap = Infinity;
  throttleScale = 1;
  /** Engine power while burning after driving through lava (1 = full) */
  heatScale = 1;
  private wallTimer = 0;
  /** Seconds spent steering off a wall without getting clear: the help grows with it */
  private escapeTime = 0;
  private wallTouching = false;
  private readonly wallNormal = new Vector3();
  /** Bodies hit this step (monster truck) and when each may be thrown again */
  private readonly knockQueue: PhysicsBody[] = [];
  private readonly knockCooldown = new Map<PhysicsBody, number>();
  private clock = 0;
  private tcsFactor = 1;
  private readonly world = new Matrix();
  private readonly linVel = new Vector3();
  private readonly angVel = new Vector3();
  private readonly fzNominal: number;
  private teleportSteps = 0;
  /** Moved by teleport(): the next suspension update must not see the jump as motion */
  private justTeleported = false;
  /** Velocity to give the car once the teleport is done (a moving teleport) */
  private pendingVelocity: Vector3 | null = null;
  private prevShiftUp = false;
  private prevShiftDown = false;

  constructor(
    readonly scene: Scene,
    readonly node: TransformNode,
    readonly def: CarDef,
    readonly physics: PhysicsEngine,
    assists: Assists,
    private readonly surfaceOf: SurfaceLookup,
  ) {
    this.assists = { ...assists };
    this.drivetrain = new Drivetrain(def.engine, def.gearbox);
    this.drivetrain.automatic = assists.autoGearbox;
    this.fzNominal = (def.mass * GRAVITY) / 4;

    // Chassis rigid body. The node origin is the center of mass.
    const b = def.body;
    const bottom = -def.cogHeight + (b.collision?.bottom ?? b.rideHeight + 0.05);
    // Up to the shoulders plus most of the cabin (heights in the body data are above the ground).
    const bodyTop = Math.max(...b.top.map((k) => k[1]));
    const top = -def.cogHeight + bodyTop + (b.cabin.roofHeight - bodyTop) * 0.7;
    const shape = new PhysicsShapeBox(
      new Vector3(0, (bottom + top) / 2, 0),
      Quaternion.Identity(),
      new Vector3(b.collision?.width ?? b.width * 0.96, top - bottom, b.length * 0.97),
      scene,
    );
    shape.material = { friction: 0.25, restitution: 0.08 };
    this.body = new PhysicsBody(node, PhysicsMotionType.DYNAMIC, false, scene);
    this.body.shape = shape;
    const m = def.mass;
    const L = b.length;
    const W = b.width;
    const H = 1.3;
    // Box inertia (pitch, yaw, roll). Havok expects inertia PER UNIT MASS (it multiplies
    // by the mass itself), so the usual m/12 * (...) is passed without the mass.
    // Verified in tests/sim.spin.test.ts.
    this.body.setMassProperties({
      mass: m,
      centerOfMass: Vector3.Zero(),
      inertia: new Vector3((H * H + L * L) / 12, (W * W + L * L) / 12, (W * W + H * H) / 12),
      inertiaOrientation: Quaternion.Identity(),
    });
    this.body.setLinearDamping(0);
    this.body.setAngularDamping(0.05);
    this.body.setCollisionCallbackEnabled(true);
    this.body.getCollisionObservable().add((ev) => {
      if (ev.impulse > this.lastImpactImpulse) {
        this.lastImpactImpulse = ev.impulse;
        if (ev.point) this.lastImpactPoint.copyFrom(ev.point);
      }
      // Monster truck: other cars it hits are thrown aside (applied in step()).
      if (this.def.knockback && String(ev.type) === "COLLISION_STARTED") {
        const other = ev.collidedAgainst;
        if (other && other !== this.body && other.getMotionType() === PhysicsMotionType.DYNAMIC && !this.knockQueue.includes(other)) {
          this.knockQueue.push(other);
        }
      }
      // Remember the side of the last (mostly horizontal) contact, pointing
      // from the obstacle to the car.
      if (String(ev.type) !== "COLLISION_FINISHED" && ev.point && ev.normal) {
        const n = this.wallNormal;
        n.set(ev.normal.x, 0, ev.normal.z);
        if (n.lengthSquared() > 0.25) {
          n.normalize();
          const c = this.node.position;
          if ((c.x - ev.point.x) * n.x + (c.z - ev.point.z) * n.z < 0) n.scaleInPlace(-1);
          this.wallTimer = WALL_MEMORY;
        }
      }
    });
    const anyBody = this.body as unknown as { setActivationControl?: (c: number) => void };
    anyBody.setActivationControl?.(1); // always active: the suspension must keep working

    // Wheels. Front axle at a = L*(1-frontWeight) ahead of the CoG.
    const a = def.wheelbase * (1 - def.frontWeight);
    const bb = def.wheelbase * def.frontWeight;
    const s = def.suspension;
    for (const front of [true, false]) {
      const axleLoad = (m * GRAVITY * (front ? def.frontWeight : 1 - def.frontWeight)) / 2;
      const k = front ? s.springFront : s.springRear;
      const staticComp = Math.min(s.restLength * 0.8, axleLoad / k);
      const mountY = -def.cogHeight + def.wheelRadius + s.restLength - staticComp;
      for (const left of [true, false]) {
        this.wheels.push({
          front,
          left,
          driven: def.drive === "AWD" || (def.drive === "FWD" ? front : !front),
          mountLocal: new Vector3((left ? -1 : 1) * def.track * 0.5, mountY, front ? a : -bb),
          compression: staticComp,
          prevCompression: staticComp,
          grounded: false,
          contactPoint: new Vector3(),
          contactNormal: new Vector3(0, 1, 0),
          surface: "asphalt",
          fz: axleLoad,
          hubOffset: s.restLength - staticComp,
          rollSpeed: 0,
          steerAngle: 0,
          tire: { fx: 0, fy: 0, longSlip: 0, slipAngle: 0, sliding: 0, circleLimited: false },
          springRate: k,
        });
      }
    }
  }

  get rpm(): number {
    return this.drivetrain.rpm;
  }

  get gear(): number {
    return this.drivetrain.gear;
  }

  /** Average "sliding" amount of all grounded wheels (0..1+) */
  get slideAmount(): number {
    let s = 0;
    for (const w of this.wheels) if (w.grounded) s += w.tire.sliding;
    return s / 4;
  }

  get position(): Vector3 {
    return this.node.position;
  }

  /** Places the car (used at the start grid and for "reset to track"). */
  /**
   * Steering gets less sensitive with speed; more so with the steering assist.
   * With the key assist the limiter already keeps the front tires at peak
   * grip, so the speed reduction is mild: a strong one on top of it made
   * tight corners hard to make on keys.
   */
  private steerSpeedFactor(): number {
    const k = this.keyAssist ? 75 - 20 * this.assists.steering : 50 - 25 * this.assists.steering;
    return 1 / (1 + this.absSpeed / k);
  }

  /** Highest yaw rate the tires can hold at this speed (a = mu·g → yaw = mu·g / v), rad/s. */
  private gripYawRate(): number {
    const mu = this.def.tires.mu * CORNER_GRIP * this.gripScale * surfaceGrip(this.roadSurface, this.wetness, this.def.tires.loose);
    return (mu * 9.81) / Math.max(5, this.absSpeed);
  }

  /** Counter-steer the steering assist adds when the rear slides (rad). */
  private steerAssistHelp(): number {
    const assist = this.assists.steering;
    return assist > 0 && this.absSpeed > 5 ? this.bodySlip * 0.7 * assist : 0;
  }

  /** Steering input (-1..1) that turns the front wheels to `angle` rad, whatever the assists. Used by the AI. */
  inputForSteerAngle(angle: number): number {
    const k = this.def.maxSteer * this.steerSpeedFactor();
    return Math.max(-1, Math.min(1, (angle - this.steerAssistHelp()) / k));
  }

  /** Drove over a boost pad (or fired the booster: a harder push). */
  startBoost(seconds: number, accel = BOOST_ACCEL): void {
    this.boostAccel = this.boostTime > 0 ? Math.max(this.boostAccel, accel) : accel;
    this.boostTime = Math.max(this.boostTime, seconds);
  }

  /** Speed still to lose to deep water (m/s), and how fast */
  private waterDv = 0;
  private waterRate = 0;

  /**
   * Hit by a weapon: held still for `seconds`, sliding to a stop. With
   * `turns` it also spins in place that many full turns, ending facing the
   * way it started.
   */
  stun(seconds: number, turns = 0): void {
    this.stunTime = this.stunLength = seconds;
    // A yaw rate falling linearly to 0 turns W·T/2 in all: 2π·turns.
    this.stunSpin = turns ? (4 * Math.PI * turns) / seconds : 0;
  }

  /** Carried by a tornado now (see carry) */
  get carried(): boolean {
    return this.carryPath !== null;
  }

  /**
   * Hit by Tornado (or swallowed by the black hole): carried along `path` for
   * `seconds`, then put down where it ends, stopped, or going straight on at
   * `exitSpeed` m/s.
   */
  carry(seconds: number, path: (t: number, pos: Vector3, rot: Quaternion) => void, exitSpeed = 0): void {
    if (!this.carryPath) this.body.setMotionType(PhysicsMotionType.ANIMATED);
    this.carryPath = path;
    this.carryTime = 0;
    this.carryLength = seconds;
    this.carryExit = exitSpeed;
  }

  /** Ends a carry (at once if it is still going): the car is put down where its path ends. */
  endCarry(): void {
    const path = this.carryPath;
    if (!path) return;
    this.carryPath = null;
    path(this.carryLength, this.carryPos, this.carryRot);
    this.body.setMotionType(PhysicsMotionType.DYNAMIC);
    this.teleport(this.carryPos, this.carryRot, this.carryExit > 0 ? Vector3.Forward().applyRotationQuaternion(this.carryRot).scaleInPlace(this.carryExit) : undefined);
  }

  /** Hit by Backwards: rolls back along the road at `speed` (m/s) for `seconds`. */
  roll(seconds: number, speed: number): void {
    this.rollTime = seconds;
    this.rollSpeed = speed;
  }

  /** Drove into deep water: loses `fraction` of its speed over about a third of a second. */
  hitWater(fraction: number): void {
    this.waterDv = this.absSpeed * fraction;
    this.waterRate = this.waterDv / 0.35;
  }

  /** Brakes hard down to `speed` (m/s) over about half a second (nothing if already slower). */
  slowTo(speed: number): void {
    const dv = this.absSpeed - speed;
    if (dv <= 0) return;
    this.waterDv = dv;
    this.waterRate = dv / 0.45;
  }

  /**
   * Thrown by an obstacle (Forest: a fallen tree): `dv` (m/s) is added to
   * the velocity and `spin` (rad/s, world axes) to the rotation.
   */
  kick(dv: Vector3, spin: Vector3): void {
    this.body.setLinearVelocity(this.body.getLinearVelocity().addInPlace(dv));
    this.body.setAngularVelocity(this.body.getAngularVelocity().addInPlace(spin));
  }

  /** Runs after the tire forces: overrides the car's motion while stunned. */
  private applyStun(dt: number, up: Vector3): void {
    this.stunTime = Math.max(0, this.stunTime - dt);
    const v = this.body.getLinearVelocity();
    // Stop in about half a second; vertical motion is left to gravity and the suspension.
    const k = Math.exp(-dt * 7);
    v.x *= k;
    v.z *= k;
    this.body.setLinearVelocity(v);
    if (this.stunSpin) {
      const w = this.stunSpin * (this.stunTime / this.stunLength);
      this.body.setAngularVelocity(up.scale(w));
    } else {
      this.body.setAngularVelocity(this.body.getAngularVelocity().scaleInPlace(k));
    }
  }

  /**
   * Runs after the tire forces while rolling back: the flat velocity eases to
   * rollDir × rollSpeed, and the car turns to face along the road (the way it
   * was going) so it rolls straight back, not into a wall.
   */
  private applyRoll(dt: number, up: Vector3): void {
    this.rollTime = Math.max(0, this.rollTime - dt);
    const v = this.body.getLinearVelocity();
    // Slows down smoothly from racing speed, then holds the roll speed exactly
    // (the tyres and engine braking would pull it down a little each step).
    const tx = this.rollDir.x * this.rollSpeed;
    const tz = this.rollDir.z * this.rollSpeed;
    const k = Math.hypot(tx - v.x, tz - v.z) < 1.5 ? 1 : 1 - Math.exp(-dt * 12);
    v.x += (tx - v.x) * k;
    v.z += (tz - v.z) * k;
    this.body.setLinearVelocity(v);
    const f = Vector3.TransformNormal(Vector3.Forward(), this.world);
    f.y = 0;
    f.normalize();
    // The road ahead is the opposite of the roll; turn towards it about the up axis.
    const want = new Vector3(-this.rollDir.x, 0, -this.rollDir.z);
    const turn = Math.atan2(Vector3.Cross(f, want).y, Vector3.Dot(f, want));
    const yaw = Math.max(-1.5, Math.min(1.5, turn * 3));
    this.body.setAngularVelocity(up.scale(yaw));
  }

  private applySpeedCap(dt: number): void {
    const v = this.body.getLinearVelocity();
    const flat = Math.hypot(v.x, v.z);
    if (flat <= this.speedCap) return;
    // Bleed off the excess quickly but not instantly.
    const target = Math.max(this.speedCap, flat * Math.exp(-dt * 4));
    const k = target / flat;
    v.x *= k;
    v.z *= k;
    this.body.setLinearVelocity(v);
  }

  /**
   * Moves the car. Stopped, in first gear; or, with `velocity`, still moving
   * (in the same gear) at that velocity once the move is done: a velocity set
   * while the body is being moved kicks it into a roll.
   */
  teleport(position: Vector3, rotation: Quaternion, velocity?: Vector3): void {
    this.node.position.copyFrom(position);
    if (!this.node.rotationQuaternion) this.node.rotationQuaternion = new Quaternion();
    this.node.rotationQuaternion.copyFrom(rotation);
    this.node.computeWorldMatrix(true);
    this.body.setPrestepType(PhysicsPrestepType.TELEPORT);
    this.body.setLinearVelocity(Vector3.Zero());
    this.body.setAngularVelocity(Vector3.Zero());
    this.teleportSteps = 2;
    this.justTeleported = true;
    this.pendingVelocity = velocity ? velocity.clone() : null;
    if (!velocity) {
      this.drivetrain.gear = 1;
      this.drivetrain.rpm = this.def.engine.idleRpm;
    }
    this.steerAngle = 0;
    for (const w of this.wheels) {
      w.prevCompression = w.compression;
      w.tire.sliding = 0;
      w.tire.longSlip = 0;
    }
  }

  /** One fixed physics step. Call before the physics engine steps. */
  step(dt: number, input: VehicleInput): void {
    // Carried by a tornado: the path moves the body; wheels and engine idle.
    if (this.carryPath) {
      this.carryTime += dt;
      if (this.carryTime >= this.carryLength) this.endCarry();
      else {
        this.carryPath(this.carryTime, this.carryPos, this.carryRot);
        this.body.setTargetTransform(this.carryPos, this.carryRot);
        this.speed = 0;
        this.absSpeed = 0;
        this.bodySlip = 0;
        const dtv = this.drivetrain;
        dtv.rpm += (this.def.engine.idleRpm - dtv.rpm) * Math.min(1, dt * 3);
        return;
      }
    }
    if (this.teleportSteps > 0 && --this.teleportSteps === 0) {
      this.body.setPrestepType(PhysicsPrestepType.DISABLED);
      if (this.pendingVelocity) {
        this.body.setLinearVelocity(this.pendingVelocity);
        this.pendingVelocity = null;
      }
    }
    const def = this.def;
    const node = this.node;
    node.computeWorldMatrix(true);
    this.world.copyFrom(node.getWorldMatrix());
    const com = node.position;
    const right = Vector3.TransformNormalToRef(Vector3.Right(), this.world, tmpV[0]).normalize();
    const up = Vector3.TransformNormalToRef(UP, this.world, tmpV[1]).normalize();
    const fwd = Vector3.TransformNormalToRef(Vector3.Forward(), this.world, tmpV[2]).normalize();
    this.body.getLinearVelocityToRef(this.linVel);
    this.body.getAngularVelocityToRef(this.angVel);

    const vLongBody = Vector3.Dot(this.linVel, fwd);
    const vLatBody = Vector3.Dot(this.linVel, right);
    this.speed = vLongBody;
    this.absSpeed = this.linVel.length();
    this.bodySlip = this.absSpeed > 3 ? Math.atan2(vLatBody, Math.abs(vLongBody)) : 0;

    // ---- Gears and reverse (automatic mode reverses when braking at standstill)
    const dtv = this.drivetrain;
    dtv.automatic = this.assists.autoGearbox;
    let throttle = input.throttle;
    let brake = input.brake;
    if (this.parked) {
      throttle = 0;
      brake = 1;
      dtv.gear = 1;
    } else if (this.stunTime > 0) {
      throttle = 0;
      brake = 1;
    } else if (this.rollTime > 0) {
      throttle = 0;
      brake = 0;
    } else if (dtv.automatic) {
      if (dtv.gear > 0 && brake > 0.1 && throttle < 0.1 && vLongBody < 0.6) dtv.setReverse(true);
      else if (dtv.gear < 0 && throttle > 0.1 && vLongBody > -0.6) dtv.setReverse(false);
      if (dtv.gear < 0) {
        // In reverse the pedals swap roles.
        const t = throttle;
        throttle = brake;
        brake = t;
      }
    } else {
      if (input.shiftUp && !this.prevShiftUp) dtv.shiftUp();
      if (input.shiftDown && !this.prevShiftDown) {
        if (dtv.gear === 1 && Math.abs(vLongBody) < 1) dtv.setReverse(true);
        else dtv.shiftDown();
      }
    }
    this.prevShiftUp = input.shiftUp;
    this.prevShiftDown = input.shiftDown;
    throttle *= this.throttleScale * this.heatScale;

    // ---- Wall escape: steering away from a barrier the car scrapes along
    if (this.wallTimer > 0) this.wallTimer -= dt;
    const wallSide = this.wallTimer > 0 && !this.parked ? Vector3.Dot(this.wallNormal, right) : 0;
    // Full help while touching, then fading out over a second once clear, so
    // the steering does not snap back to the limiter and drop the car on the wall again.
    const fade = Math.min(1, this.wallTimer / (WALL_MEMORY - 0.3));
    this.wallTouching = this.wallTimer > WALL_MEMORY - 0.3;
    this.wallEscape =
      wallSide * input.steer > 0 && vLongBody > 1
        ? fade * Math.min(1, Math.abs(input.steer) * Math.min(1, Math.abs(wallSide) * 1.6))
        : 0;
    this.escapeTime = this.wallEscape > 0 && this.wallTouching ? this.escapeTime + dt : Math.max(0, this.escapeTime - dt * 2);

    // ---- Steering: rate-limited, speed-sensitive, optional counter-steer help
    let targetSteer = input.steer * def.maxSteer * this.steerSpeedFactor() + this.steerAssistHelp() + this.steerBias;
    targetSteer = Math.max(-def.maxSteer, Math.min(def.maxSteer, targetSteer));
    if (this.keyAssist && vLongBody > 4) {
      // Keep the front tires near their peak slip angle: more lock only
      // scrubs speed (or snaps the rear). Only ever reduces the angle, so
      // counter-steering in a slide is never blocked.
      // When the car already rotates faster than the tires can sustain
      // (yaw > mu·g/v), take lock off in proportion, as a driver would:
      // this stops the yaw overshoot that spins the car on a sudden input.
      const yaw = Vector3.Dot(this.angVel, up);
      const frontDir = Math.atan2(vLatBody + yaw * def.wheelbase * (1 - def.frontWeight), vLongBody);
      const dir = Math.sign(targetSteer);
      const overYaw = Math.max(0, yaw * dir - this.gripYawRate());
      const cap =
        frontDir * dir + LIMITER_SLIP + this.wallEscape * WALL_ESCAPE_SLIP - (overYaw * def.wheelbase * LIMITER_YAW_GAIN) / vLongBody;
      this.limiterHolding = Math.abs(targetSteer) > Math.max(0, cap) + 0.02;
      targetSteer = dir * Math.min(Math.abs(targetSteer), Math.max(0, cap));
    } else this.limiterHolding = false;
    // Quicker at parking speeds, calmer at speed.
    const rate = (3.6 - 1.2 * Math.min(1, this.absSpeed / 40)) * this.steerRateScale * dt;
    this.steerAngle += Math.max(-rate, Math.min(rate, targetSteer - this.steerAngle));

    // ---- Traction control: keeps the throttle just below wheelspin
    let tcsSpin = 0;
    for (const w of this.wheels) if (w.driven && w.grounded) tcsSpin = Math.max(tcsSpin, w.tire.longSlip);
    if (this.assists.tcs && tcsSpin > 0.05 && throttle > 0) this.tcsFactor = Math.max(0.15, this.tcsFactor - dt * 6);
    else this.tcsFactor = Math.min(1, this.tcsFactor + dt * 2.5);
    this.tcsActive = this.assists.tcs && this.tcsFactor < 0.95 && throttle > 0.1;
    if (this.assists.tcs) throttle *= this.tcsFactor;
    // ---- Key assist, throttle side: a key is all-or-nothing, so feather it
    // like a foot would when the driven wheels spin up or the car starts to
    // over-rotate. Allows more slip than traction control (power slides
    // still work), and only acts on key/button throttle.
    if (this.keyAssist && throttle > 0 && this.absSpeed > 3) {
      const overYaw = Math.abs(Vector3.Dot(this.angVel, up)) - this.gripYawRate();
      const tailOut = Math.abs(this.bodySlip) > 0.1;
      // Driven front wheels at their cornering limit: drive force eats the
      // grip they need to turn (friction circle), so ease off to make the
      // corner, as a driver lifts in understeer. Matters most on ice.
      const frontPush =
        this.limiterHolding &&
        this.absSpeed > 8 &&
        overYaw < -0.25 * this.gripYawRate() &&
        this.wheels.some((w) => w.front && w.driven && w.grounded && w.tire.circleLimited);
      if (tcsSpin > 0.14 || (overYaw > 0.04 && tailOut)) this.featherFactor = Math.max(0.2, this.featherFactor - dt * 5);
      else if (frontPush) this.featherFactor = Math.max(0.45, this.featherFactor - dt * 3);
      else this.featherFactor = Math.min(1, this.featherFactor + dt * 1.8);
      throttle *= this.featherFactor;
    } else this.featherFactor = 1;
    // Lift a little while steering off a wall: the fronts get their grip back.
    // Still stuck after a moment: scrub some speed, as the corner is too fast.
    if (this.wallEscape > 0) {
      throttle *= 1 - (0.4 + 0.4 * Math.min(1, this.escapeTime)) * this.wallEscape;
      if (this.escapeTime > 0.5 && vLongBody > 12) brake = Math.max(brake, 0.25 * this.wallEscape);
    }
    this.appliedThrottle = throttle;
    this.appliedBrake = brake;

    // ---- Engine
    let drivenOmega = 0;
    let drivenCount = 0;
    let spin = 0;
    for (const w of this.wheels) {
      if (!w.driven) continue;
      drivenOmega += (w.grounded ? Vector3.Dot(this.linVel, fwd) : w.rollSpeed) / def.wheelRadius;
      spin += w.tire.longSlip;
      drivenCount++;
    }
    drivenOmega /= Math.max(1, drivenCount);
    spin /= Math.max(1, drivenCount);
    const anyDrivenGrounded = this.wheels.some((w) => w.driven && w.grounded);
    const driveTorque = dtv.update(dt, drivenOmega, throttle, anyDrivenGrounded ? spin : this.fly ? 0 : 1) * this.powerScale;

    // ---- Suspension raycasts
    const s = def.suspension;
    const rayLen = s.restLength + def.wheelRadius;
    for (const w of this.wheels) {
      if (this.fly) {
        // (Its wheels are folded away.)
        w.grounded = false;
        w.prevCompression = w.compression = 0;
        w.hubOffset = s.restLength;
        continue;
      }
      const mount = Vector3.TransformCoordinatesToRef(w.mountLocal, this.world, tmpV[3]);
      const end = mount.subtractToRef(up.scaleToRef(rayLen, tmpV[4]), tmpV[5]);
      this.physics.raycastToRef(mount, end, this.ray, { ignoreBody: this.body });
      w.prevCompression = w.compression;
      if (this.ray.hasHit) {
        w.grounded = true;
        w.compression = Math.max(0, Math.min(s.restLength, rayLen - this.ray.hitDistance));
        w.contactPoint.copyFrom(this.ray.hitPointWorld);
        w.contactNormal.copyFrom(this.ray.hitNormalWorld);
        w.surface = this.surfaceOf(this.ray.body, this.ray.hitPointWorld);
      } else {
        w.grounded = false;
        w.compression = 0;
      }
      // Just moved somewhere else: no damper kick from the old compression.
      if (this.justTeleported) w.prevCompression = w.compression;
      w.hubOffset = s.restLength - w.compression;
    }
    this.justTeleported = false;

    // ---- Per-wheel forces
    const driveShare = this.driveShares();
    const cornerMass = def.mass / 4;
    let absActive = false;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.steerAngle = w.front ? this.steerAngle : 0;
      if (!w.grounded) {
        w.fz = 0;
        w.tire.sliding = 0;
        w.tire.longSlip = 0;
        // Free wheel keeps spinning, driven wheels spin up under throttle.
        w.rollSpeed = w.driven ? w.rollSpeed + (driveTorque > 0 ? 40 : -5) * dt : w.rollSpeed * 0.99;
        continue;
      }
      // Spring + damper + anti-roll bar
      const compVel = (w.compression - w.prevCompression) / dt;
      const damper = compVel > 0 ? s.damperBump : s.damperRebound;
      const partner = this.wheels[i ^ 1];
      const arb = (w.front ? s.antiRollFront : s.antiRollRear) * (w.compression - (partner.grounded ? partner.compression : 0));
      const surf = SURFACES[w.surface];
      const rough = surf.roughness > 0 && this.absSpeed > 2 ? (Math.random() - 0.5) * surf.roughness * w.springRate * 0.05 : 0;
      let fz = w.springRate * w.compression + damper * compVel + arb + rough;
      // Bump stop when fully compressed.
      if (w.compression >= s.restLength * 0.98) fz += 60000 * (w.compression - s.restLength * 0.98);
      fz = Math.max(0, fz);
      w.fz = fz;

      // Contact frame (wheel heading projected on the ground)
      const n = w.contactNormal;
      const cosA = Math.cos(w.steerAngle);
      const sinA = Math.sin(w.steerAngle);
      const wFwd = tmpV[6].copyFrom(fwd).scaleInPlace(cosA).addInPlace(tmpV[7].copyFrom(right).scaleInPlace(sinA));
      wFwd.subtractInPlace(tmpV[7].copyFrom(n).scaleInPlace(Vector3.Dot(wFwd, n))).normalize();
      const wRight = Vector3.CrossToRef(n, wFwd, tmpV[8]).normalize();

      // Contact point velocity v + w x r
      const r = w.contactPoint.subtractToRef(com, tmpV[9]);
      const vPt = Vector3.CrossToRef(this.angVel, r, tmpV[10]).addInPlace(this.linVel);
      const vLong = Vector3.Dot(vPt, wFwd);
      const vLat = Vector3.Dot(vPt, wRight);

      // Longitudinal demand: engine + brakes + rolling resistance
      let fxDemand = (driveTorque * driveShare[i]) / def.wheelRadius;
      const brakeShare = w.front ? def.brakes.frontBias : 1 - def.brakes.frontBias;
      let brakeForce = (brake * def.brakes.torque * 2 * brakeShare) / def.wheelRadius;
      const mu =
        loadSensitiveMu(def.tires.mu, fz, this.fzNominal) * surfaceGrip(w.surface, this.wetness, def.tires.loose) * this.gripScale;
      const grip = mu * fz;
      // ABS keeps the tire below its limit. Friction circle: grip used for
      // cornering is not available for braking, so the ABS leaves room for the
      // lateral force the tire is producing; otherwise the car can't steer and
      // the (unloaded) rear lets go when braking in a curve.
      if (this.assists.abs && Math.abs(vLong) > 2) {
        const latUse = Math.min(0.85, Math.abs(w.tire.fy) / Math.max(1, grip * CORNER_GRIP));
        const cap = grip * 0.95 * Math.sqrt(1 - latUse * latUse);
        if (brakeForce > cap) {
          brakeForce = cap;
          absActive = true;
        }
      }
      if (Math.abs(vLong) < 0.4) {
        // Holding still: brakes act like static friction.
        fxDemand += Math.max(-brakeForce, Math.min(brakeForce, (-vLong * cornerMass) / dt));
      } else {
        fxDemand -= Math.sign(vLong) * brakeForce;
      }
      fxDemand -= Math.sign(vLong) * Math.min(Math.abs(vLong) * cornerMass / dt, surf.crr * fz * (Math.abs(vLong) > 0.2 ? 1 : 0));

      const handbrake = input.handbrake && !w.front && Math.abs(vLong) > 0.5;
      computeTireForces(
        {
          vLong,
          vLat,
          fz,
          mu,
          fxDemand,
          handbrake,
          lateralScale: (w.front ? 1 : def.tires.rearLateral) * CORNER_GRIP,
          cornerMass,
          dt,
        },
        w.tire,
      );

      // Apply: suspension along the chassis up axis, tire forces in the ground plane.
      const force = tmpV[11].copyFrom(up).scaleInPlace(fz);
      force.addInPlace(wFwd.scaleInPlace(w.tire.fx));
      // At the contact point, lifted toward the CoG a little to tame body roll (anti-roll geometry).
      const at = w.contactPoint.add(up.scale(def.cogHeight * 0.35));
      this.body.applyImpulse(force.scaleInPlace(dt), at);
      // The side force goes higher still, by as much as the extra cornering
      // grip: the roll moment stays that of a road tire, so the cars do not
      // tip over in the sharper corners.
      const latAt = w.contactPoint.add(up.scale(def.cogHeight * LATERAL_FORCE_HEIGHT));
      this.body.applyImpulse(wRight.scaleInPlace(w.tire.fy * dt), latAt);

      // Visual wheel spin
      let wheelSpeed = vLong;
      if (handbrake || (w.tire.longSlip > 0 && brakeForce > 0 && !w.driven)) wheelSpeed = 0;
      else if (w.driven && w.tire.longSlip > 0) wheelSpeed = vLong + Math.sign(driveTorque || 1) * Math.min(15, w.tire.longSlip * 12);
      w.rollSpeed = wheelSpeed;
    }
    this.absActive = absActive;

    // ---- Boost pad: a strong forward push that fades out at the end
    if (this.boostTime > 0) {
      this.boostTime = Math.max(0, this.boostTime - dt);
      if (vLongBody > 0 && (this.fly || this.wheels.some((w) => w.grounded))) {
        const k = Math.min(1, this.boostTime / 0.5);
        const f = Vector3.TransformNormal(Vector3.Forward(), this.world).normalize();
        this.body.applyImpulse(f.scaleInPlace(def.mass * this.boostAccel * k * dt), com);
      }
    }

    // ---- Deep water: drag that takes the share of speed set by hitWater
    if (this.waterDv > 0) {
      const dv = Math.min(this.waterDv, this.waterRate * dt);
      this.waterDv -= dv;
      const sp = this.absSpeed;
      if (sp > 0.5) this.body.applyImpulse(this.linVel.scaleToRef((-def.mass * dv) / sp, tmpV[3]), com);
    }

    // ---- Aerodynamics: drag at the CoG, downforce split between axles
    const v = this.absSpeed;
    if (v > 0.5) {
      const drag = dragForce(def.aero.cdA, v);
      const dragVec = this.linVel.scaleToRef(-drag / v, tmpV[3]);
      this.body.applyImpulse(dragVec.scaleInPlace(dt), com);
      const dfTotal = this.fly ? 0 : downforce(def.aero.clA, Math.max(0, vLongBody));
      if (dfTotal > 1) {
        const a = def.wheelbase * (1 - def.frontWeight);
        const bb = def.wheelbase * def.frontWeight;
        const frontPt = com.add(fwd.scale(a));
        const rearPt = com.subtract(fwd.scale(bb));
        this.body.applyImpulse(up.scale(-dfTotal * def.aero.frontBalance * dt), frontPt);
        this.body.applyImpulse(up.scale(-dfTotal * (1 - def.aero.frontBalance) * dt), rearPt);
      }
    }

    // ---- Stability control: damps yaw that goes beyond what the steering asks for
    const stab = this.assists.stability;
    if (stab > 0 && v > 6 && !this.fly) {
      const yawRate = Vector3.Dot(this.angVel, up);
      const L = def.wheelbase;
      // What the driver asks for (kinematic yaw rate), capped at what the
      // tires can hold (a = mu·g, so yaw = mu·g / v). Earlier versions used a
      // fixed understeer factor that halved the yaw at 100 km/h: the car
      // refused to turn on the easy difficulties.
      const kinematic = (vLongBody * Math.tan(this.steerAngle)) / L;
      const gripYaw = this.gripYawRate() * 1.08;
      const target = Math.sign(kinematic) * Math.min(Math.abs(kinematic), gripYaw);
      const excess = yawRate - target;
      // Oversteer (yawing more than asked, or the wrong way) is corrected
      // firmly; understeer only gets a gentle nudge.
      const over = Math.sign(excess) === Math.sign(yawRate) || Math.abs(target) < 0.02;
      if (Math.abs(excess) > 0.06) {
        const iy = (def.mass / 12) * (def.body.width ** 2 + def.body.length ** 2);
        const corr = -excess * iy * (over ? 3.5 : 1.2) * stab;
        this.body.applyAngularImpulse(up.scale(corr * dt));
      }
    }

    // ---- Wall escape: a gentle shove off the barrier and help pointing the
    // nose away, so the car leaves the wall within a second or two.
    if (this.wallEscape > 0 && this.wheels.some((w) => w.grounded)) {
      const e = this.wallEscape;
      const away = Vector3.Dot(this.linVel, this.wallNormal);
      const push = WALL_ESCAPE_PUSH * (1 + Math.min(2, this.escapeTime * 2));
      if (away < 3) this.body.applyImpulse(this.wallNormal.scale(def.mass * push * e * dt), com);
      const yawRate = Vector3.Dot(this.angVel, up);
      const want = Math.sign(input.steer) * Math.min(0.6, 4 / Math.max(4, v));
      if (yawRate * Math.sign(input.steer) < Math.abs(want)) {
        const iy = (def.mass / 12) * (def.body.width ** 2 + def.body.length ** 2);
        this.body.applyAngularImpulse(up.scale((want - yawRate) * iy * 2.5 * e * dt));
      }
    }

    // ---- Flying: after all the rest, in place of the tyres
    if (this.fly) {
      const held = this.stunTime > 0 || this.rollTime > 0;
      this.fly.step(dt, held ? NO_INPUT : input, held ? 0 : driveTorque / def.wheelRadius, fwd, right, up);
      if (this.fly.down) {
        this.fly = null;
        // (The springs meet the road as they are: no damper kick from the folded position.)
        this.justTeleported = true;
      }
    }

    // ---- Weapons: held still (and maybe spinning), or slowed down
    if (this.stunTime > 0) this.applyStun(dt, up);
    else if (this.rollTime > 0) this.applyRoll(dt, up);
    else if (this.speedCap < Infinity) this.applySpeedCap(dt);

    // ---- Monster truck: throw the cars it rams
    this.clock += dt;
    if (this.knockQueue.length) {
      for (const other of this.knockQueue) this.throwAside(other, com);
      this.knockQueue.length = 0;
    }

    // ---- Air control: keep the car from tumbling when airborne
    if (!this.fly && !this.wheels.some((w) => w.grounded)) {
      this.body.applyAngularImpulse(this.angVel.scale(-def.mass * 0.6 * dt));
    }
  }

  private throwAside(other: PhysicsBody, com: Vector3): void {
    if ((this.knockCooldown.get(other) ?? -1) > this.clock) return;
    const otherNode = other.transformNode;
    const dir = otherNode.getAbsolutePosition().subtract(com);
    dir.y = 0;
    if (dir.lengthSquared() < 1e-4) return;
    dir.normalize();
    const otherVel = other.getLinearVelocity();
    const closing = Vector3.Dot(this.linVel.subtract(otherVel), dir);
    if (closing < 2) return;
    this.knockCooldown.set(other, this.clock + 0.8);
    const mass = other.getMassProperties().mass ?? 1200;
    // Up to ~14 m/s sideways and a hop, plus a tumble.
    const dv = Math.min(14, 2 + closing * (this.def.knockback ?? 0));
    const impulse = dir.scale(dv * mass);
    impulse.y = Math.min(7, 1.5 + closing * 0.25) * mass;
    other.applyImpulse(impulse, otherNode.getAbsolutePosition());
    const spin = new Vector3(dir.z, 0, -dir.x).scale(mass * Math.min(1.2, closing * 0.05));
    other.applyAngularImpulse(spin);
  }

  private driveShares(): number[] {
    // Order: front-left, front-right, rear-left, rear-right
    switch (this.def.drive) {
      case "FWD":
        return [0.5, 0.5, 0, 0];
      case "RWD":
        return [0, 0, 0.5, 0.5];
      default:
        return [0.2, 0.2, 0.3, 0.3];
    }
  }
}
