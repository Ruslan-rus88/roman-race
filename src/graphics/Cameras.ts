import { FreeCamera, Scene, Vector3, type TransformNode } from "@babylonjs/core";
import type { Vehicle } from "../physics/Vehicle";
import type { CameraMode } from "../save/SaveManager";

export const CAMERA_MODES: CameraMode[] = ["chase", "far", "heli", "hood", "bumper"];

export const CAMERA_NAMES: Record<CameraMode, string> = {
  chase: "Chase",
  far: "Far chase",
  heli: "Helicopter",
  hood: "Hood",
  bumper: "Bumper",
};

/** Follow cameras: distance behind, height, how far ahead they look. */
const FOLLOW: Record<"chase" | "far" | "heli", { dist: number; height: number; ahead: number; lookUp: number }> = {
  chase: { dist: 6.2, height: 2.1, ahead: 5, lookUp: 0.6 },
  far: { dist: 9, height: 3.2, ahead: 5, lookUp: 0.6 },
  heli: { dist: 12, height: 9.5, ahead: 6, lookUp: 0 },
};

/**
 * Race camera that follows a car. Chase modes trail behind the direction of
 * travel with spring smoothing; the field of view widens with speed for a
 * stronger sense of velocity.
 */
export class RaceCamera {
  readonly camera: FreeCamera;
  mode: CameraMode = "chase";
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private initialized = false;
  private roll = 0;
  /** Accessibility: no roll or speed-dependent field of view */
  reducedMotion = false;
  /** Returns ground height under a point (to keep the camera above terrain) */
  groundAt: ((x: number, z: number) => number) | null = null;

  constructor(scene: Scene) {
    this.camera = new FreeCamera("raceCam", new Vector3(0, 5, -10), scene);
    this.camera.minZ = 0.1;
    this.camera.maxZ = 6000;
    this.camera.fov = 1.0;
    this.camera.inputs.clear();
  }

  cycle(): CameraMode {
    this.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length];
    this.initialized = false;
    return this.mode;
  }

  snap(): void {
    this.initialized = false;
  }

  /** `pose`: the smoothed (drawn) car pose to follow; defaults to the physics node. */
  update(v: Vehicle, dt: number, lookBack: boolean, pose: TransformNode = v.node): void {
    const node = pose;
    node.computeWorldMatrix(true);
    const m = node.getWorldMatrix();
    const fwd = Vector3.TransformNormal(Vector3.Forward(), m).normalize();
    const up = Vector3.TransformNormal(Vector3.Up(), m).normalize();
    const p = node.position;
    const speed = v.absSpeed;
    const def = v.def;

    if (this.mode === "hood" || this.mode === "bumper") {
      const middle = (def.wheelbase * (1 - def.frontWeight) - def.wheelbase * def.frontWeight) / 2;
      const { cabin, length } = def.body;
      const { hood, front } = def.kit ?? {};
      // Over what stands on the hood; without a roof, in front of the windshield.
      const over = hood === "blower" || hood === "cannon" || hood === "turbines" ? 0.5 : 0.22;
      const local =
        this.mode === "hood"
          ? new Vector3(0, -def.cogHeight + Math.max(...def.body.top.map((k) => k[1])) + over, cabin.open ? middle + (cabin.end - 0.5) * length : 0.4)
          : // Just ahead of the nose (and of what is on it), so the car's own grille stays out of view.
            new Vector3(0, -def.cogHeight + 0.5, middle + length / 2 + (front === "plow" ? 0.62 : front === "bullbar" ? 0.2 : def.tiger ? 0.24 : 0.06));
      const eye = Vector3.TransformCoordinates(local, m);
      const dir = lookBack ? fwd.negate() : fwd;
      this.camera.position.copyFrom(eye);
      this.camera.upVector = up;
      this.camera.setTarget(eye.add(dir.scale(20)));
      const base = this.mode === "bumper" ? 1.12 : 1.05;
      this.camera.fov = this.reducedMotion ? base : base + Math.min(0.2, speed / 400);
      this.initialized = true;
      return;
    }

    const f = FOLLOW[this.mode as keyof typeof FOLLOW] ?? FOLLOW.chase;
    const dist = f.dist + Math.min(2.5, speed / 30);
    const height = f.height;
    // Trail the direction of travel at speed, the car's heading when slow.
    const flatFwd = new Vector3(fwd.x, 0, fwd.z).normalize();
    let dir = flatFwd;
    if (speed > 6) {
      const vel = v.body.getLinearVelocity();
      const velDir = new Vector3(vel.x, 0, vel.z).normalize();
      if (Vector3.Dot(velDir, flatFwd) > 0) dir = Vector3.Lerp(flatFwd, velDir, 0.35).normalize();
    }
    if (lookBack) dir = dir.negate();
    const targetPos = p.subtract(dir.scale(dist)).addInPlace(new Vector3(0, height, 0));
    const targetLook = p.add(dir.scale(lookBack ? 4 : f.ahead)).addInPlace(new Vector3(0, f.lookUp, 0));

    if (!this.initialized || lookBack) {
      this.pos.copyFrom(targetPos);
      this.look.copyFrom(targetLook);
      this.initialized = true;
    } else {
      const kp = 1 - Math.exp(-dt * 7);
      const kl = 1 - Math.exp(-dt * 12);
      Vector3.LerpToRef(this.pos, targetPos, kp, this.pos);
      Vector3.LerpToRef(this.look, targetLook, kl, this.look);
      // Keep a minimum distance so the camera never ends up inside the car.
      const off = this.pos.subtract(p);
      const flatDist = Math.hypot(off.x, off.z);
      if (flatDist < dist * 0.75) {
        const scale = (dist * 0.75) / Math.max(0.01, flatDist);
        this.pos.x = p.x + off.x * scale;
        this.pos.z = p.z + off.z * scale;
      }
    }
    if (this.groundAt) {
      const g = this.groundAt(this.pos.x, this.pos.z) + 0.6;
      if (this.pos.y < g) this.pos.y = g;
    }
    this.camera.position.copyFrom(this.pos);
    // Slight roll with the car's lateral acceleration for a dynamic feel.
    const targetRoll = Math.max(-0.05, Math.min(0.05, -v.bodySlip * 0.1 - v.steerAngle * 0.03 * Math.min(1, speed / 25)));
    this.roll += ((this.reducedMotion ? 0 : targetRoll) - this.roll) * Math.min(1, dt * 4);
    const right = Vector3.Cross(Vector3.Up(), this.look.subtract(this.pos)).normalize();
    this.camera.upVector = new Vector3(0, 1, 0).add(right.scale(this.roll)).normalize();
    this.camera.setTarget(this.look);
    const fovTarget = this.reducedMotion ? 1.0 : 0.95 + Math.min(0.3, speed / 220);
    this.camera.fov += (fovTarget - this.camera.fov) * Math.min(1, dt * 3);
  }
}

/** Slow cinematic orbit around a point, used behind the menus. */
export class OrbitShowcase {
  angle = 0;
  /** Orbit speed (rad/s); 0 holds the camera still */
  speed = 0.12;
  /** How far the car stands off the middle of the screen (beside a panel): -1 left .. 1 right, 1 up; and how far back the camera is */
  aside = 0;
  raised = 0;
  distance = 1;
  constructor(
    readonly camera: FreeCamera,
    readonly radius = 7.5,
    readonly height = 2.2,
  ) {}

  update(center: Vector3, dt: number, groundAt?: (x: number, z: number) => number): void {
    this.angle += dt * this.speed;
    const radius = this.radius * this.distance;
    const x = center.x + Math.sin(this.angle) * radius;
    const z = center.z + Math.cos(this.angle) * radius;
    let y = center.y + this.height + Math.sin(this.angle * 0.7) * 0.4;
    if (groundAt) y = Math.max(y, groundAt(x, z) + 0.8);
    this.camera.position.set(x, y, z);
    this.camera.upVector = Vector3.Up();
    this.camera.fov = 0.8;
    // Look past the car, so that it moves off the middle of the screen.
    const halfHeight = radius * Math.tan(0.4);
    const off = this.aside * halfHeight * this.camera.getEngine().getAspectRatio(this.camera);
    this.camera.setTarget(center.add(new Vector3(Math.cos(this.angle) * off, 0.4 - this.raised * halfHeight, -Math.sin(this.angle) * off)));
  }
}
