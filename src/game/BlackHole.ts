import { Color4, Constants, Effect, Mesh, MeshBuilder, ParticleSystem, Quaternion, Scene, ShaderMaterial, StandardMaterial, Color3, Texture, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { lookRotation } from "../core/MathUtil";
import type { RaceCar } from "./RaceSession";

/**
 * Space: a black hole. It shows up far away in space and comes for the
 * player for BLACK_HOLE_APPROACH seconds; then it swallows the player (and
 * any car close by), spits them out of a white hole far out in space, and
 * they fly back for WHITE_HOLE_FLIGHT seconds, landing on the road a little
 * further on, at about the speed they went in.
 */

/** Seconds from the black hole appearing far away to it swallowing the player */
export const BLACK_HOLE_APPROACH = 20;
/** Seconds of flight from the white hole back onto the road */
export const WHITE_HOLE_FLIGHT = 3;
/** Seconds into the race before the first one, and between one and the next */
const FIRST_DELAY = 8;
const NEXT_DELAY = 35;
/** Where it starts (m from the player) */
const START_DIST = 2300;
/** Event horizon radius (m) and the accretion disk round it */
const HORIZON = 14;
const DISK_IN = HORIZON * 1.5;
const DISK_OUT = HORIZON * 4.6;
/** Cars this close to it (m) when it strikes go in too */
const CAPTURE = 80;
/** Spiralling in (s), in the dark inside (s), and the extra delay for each further car (s) */
const SWALLOW = 1.8;
const INSIDE = 0.9;
const STAGGER = 0.3;
/** Seconds left when the player is told it is coming */
const WARN_AT = [20, 10, 5, 3, 2, 1];
/**
 * Farthest it is drawn (m): further off it is drawn this far, smaller, so it
 * looks the same (the sky box is only 700 m out and would cover it).
 */
const DRAW_MAX = 550;
/** Seconds it waits for the player to be where it can strike (not by the finish, not carried) before it gives up */
const LINGER = 10;

type Phase = "idle" | "approach" | "feed" | "collapse";

interface Rider {
  car: RaceCar;
  /** Distance along the track where it was swallowed */
  fromDist: number;
  /** Where it waits inside, in the dark */
  centre: Vector3;
  /** Carry time (s) at which it reaches the centre, and at which it comes out of the white hole */
  inAt: number;
  jumpAt: number;
  /** It has come out (set by its path, in the physics step) */
  jumped: boolean;
  /** The race still has to snap its camera / pose to the jump */
  jumpPending: boolean;
  /** The white hole burst for it has been shown */
  spat: boolean;
}

export type BlackHoleEvent = "swallowed" | "spat" | "landed";

// ---------------------------------------------------------------- shaders
Effect.ShadersStore["bhDiskVertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const NOISE2 = `
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

// The accretion disk: hot gas swirling round, faster and whiter near the hole.
Effect.ShadersStore["bhDiskFragmentShader"] = `
precision highp float;
varying vec2 vUv;
uniform float time;
uniform float fade;
${NOISE2}
void main() {
  float r = vUv.y;
  float a = vUv.x * 6.28318;
  float ang = a + time * (0.4 + 1.5 / (0.3 + r * 2.0));
  vec2 p = vec2(cos(ang), sin(ang));
  float n = n2(p * 3.0 + vec2(r * 7.0, -r * 5.0)) * 0.6 + n2(p * 7.0 + vec2(-r * 13.0, r * 9.0)) * 0.4;
  float bands = 0.55 + 0.45 * sin(r * 46.0 + n * 7.0);
  float heat = pow(1.0 - r, 1.5);
  vec3 col = mix(vec3(0.85, 0.22, 0.04), vec3(1.0, 0.68, 0.3), heat);
  col = mix(col, vec3(1.0, 0.96, 0.88), pow(heat, 5.0));
  float edge = smoothstep(0.0, 0.06, r) * (1.0 - smoothstep(0.55, 1.0, r));
  float alpha = edge * (0.3 + 0.7 * n) * bands;
  gl_FragColor = vec4(col * (0.8 + 2.2 * heat), clamp(alpha * fade, 0.0, 1.0));
}`;

Effect.ShadersStore["bhGlowVertexShader"] = Effect.ShadersStore["bhDiskVertexShader"];

// Facing the camera. Black hole: the thin photon ring at the edge of the
// horizon and the bent light of the far side of the disk arching over it.
// White hole: a blinding core with rays turning round it.
Effect.ShadersStore["bhGlowFragmentShader"] = `
precision highp float;
varying vec2 vUv;
uniform float time;
uniform float fade;
uniform float inner;
uniform float white;
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  vec3 col;
  if (white < 0.5) {
    float ring = exp(-pow((r - inner * 1.03) / (inner * 0.045), 2.0));
    float up = q.y / max(r, 1e-3);
    float arc = exp(-pow((r - inner * 1.22) / (inner * 0.16), 2.0)) * (0.35 + 0.65 * smoothstep(-0.3, 0.9, up));
    float glow = exp(-max(r - inner, 0.0) * 5.0) * step(inner, r);
    float flicker = 0.85 + 0.15 * sin(time * 5.0 + atan(q.y, q.x) * 3.0);
    col = vec3(1.0, 0.8, 0.5) * ring * 2.4 * flicker + vec3(1.0, 0.55, 0.2) * arc * 1.1 + vec3(0.55, 0.25, 0.1) * glow * 0.6;
  } else {
    float ang = atan(q.y, q.x);
    float core = 1.0 - smoothstep(inner * 0.6, inner * 1.15, r);
    float glow = exp(-r * 4.0);
    float rays = pow(0.5 + 0.5 * sin(ang * 9.0 + time * 1.5), 6.0) * exp(-r * 2.2) * (0.6 + 0.4 * sin(time * 3.0 + ang * 3.0));
    float ring = exp(-pow((r - inner * 1.5 - 0.03 * sin(time * 2.0)) / (inner * 0.12), 2.0));
    col = vec3(0.92, 0.96, 1.0) * (core * 2.6 + glow * 1.2 + rays * 1.4) + vec3(0.6, 0.8, 1.0) * ring;
  }
  col *= 1.0 - smoothstep(0.8, 1.0, r);
  gl_FragColor = vec4(col, clamp(fade, 0.0, 1.0));
}`;

/** Puts `node` at `pos` at `scale`, or no further than DRAW_MAX from the camera and as much smaller. */
function place(node: TransformNode, pos: Vector3, scale: number, cam: Vector3): void {
  const d = Vector3.Distance(pos, cam);
  const k = d > DRAW_MAX ? DRAW_MAX / d : 1;
  node.position.set(cam.x + (pos.x - cam.x) * k, cam.y + (pos.y - cam.y) * k, cam.z + (pos.z - cam.z) * k);
  node.scaling.setAll(Math.max(0.001, scale * k));
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A flat ring in the x/z plane from `inner` to `outer`; uv.x goes round, uv.y outwards. */
function ringMesh(name: string, scene: Scene, inner: number, outer: number, segments: number, rings: number): Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (let j = 0; j <= rings; j++) {
      const f = j / rings;
      const r = inner + (outer - inner) * f;
      pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
      uv.push(i / segments, f);
      if (i < segments && j < rings) {
        const k = i * (rings + 1) + j;
        idx.push(k, k + rings + 1, k + 1, k + 1, k + rings + 1, k + rings + 2);
      }
    }
  }
  const vd = new VertexData();
  vd.positions = pos;
  vd.uvs = uv;
  vd.indices = idx;
  const m = new Mesh(name, scene);
  vd.applyToMesh(m);
  return m;
}

function glowMaterial(scene: Scene, name: string, inner: number, white: boolean): ShaderMaterial {
  const mat = new ShaderMaterial(name, scene, { vertex: "bhGlow", fragment: "bhGlow" }, {
    attributes: ["position", "uv"],
    uniforms: ["worldViewProjection", "time", "fade", "inner", "white"],
    needAlphaBlending: true,
  });
  mat.alphaMode = Constants.ALPHA_ADD;
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.setFloat("time", 0);
  mat.setFloat("fade", 1);
  mat.setFloat("inner", inner);
  mat.setFloat("white", white ? 1 : 0);
  return mat;
}

export class BlackHole {
  /** Seconds left before it strikes, said at 20, 10, 5, 3, 2 and 1 */
  onWarn: (secondsLeft: number) => void = () => undefined;
  /** Something happened to a car: swallowed, spat out of the white hole, back on the road */
  onEvent: (car: RaceCar, e: BlackHoleEvent) => void = () => undefined;
  /** The pull as it gets close (0..1), for rumble and sound; called every frame it is coming */
  onPull: (strength: number) => void = () => undefined;

  private phase: Phase = "idle";
  private t = 0;
  private wait = FIRST_DELAY;
  private linger = 0;
  private clock = 0;
  private side = 1;
  /** Next of WARN_AT to say */
  private warn = 0;
  private collapseFrom = 1;
  private readonly dir = new Vector3();
  readonly position = new Vector3();
  private scale = 0;
  private readonly riders = new Map<RaceCar, Rider>();
  private lastJump = 0;

  private readonly root: TransformNode;
  private readonly horizon: Mesh;
  private readonly disk: Mesh;
  private readonly diskMat: ShaderMaterial;
  private readonly glow: Mesh;
  private readonly glowMat: ShaderMaterial;
  private readonly horizonMat: StandardMaterial;

  // The white hole
  private readonly whitePos = new Vector3();
  private readonly white: Mesh;
  private readonly whiteMat: ShaderMaterial;
  private whiteOpen = -1;
  private whiteClose = -1;
  private readonly spray: ParticleSystem;
  /** The way out, seen from inside the black hole */
  private readonly exit: Mesh;
  private readonly exitMat: ShaderMaterial;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    private readonly quality: QualityPreset,
    particleTexture: Texture,
    /** How far the camera sees (m): it starts inside that */
    viewRange: number,
  ) {
    this.startDist = Math.min(START_DIST, viewRange * 0.85);
    const root = (this.root = new TransformNode("blackHole", scene));
    root.rotationQuaternion = new Quaternion();
    root.setEnabled(false);

    const hm = (this.horizonMat = new StandardMaterial("blackHoleHorizon", scene));
    hm.disableLighting = true;
    hm.diffuseColor = Color3.Black();
    hm.specularColor = Color3.Black();
    hm.emissiveColor = Color3.Black();
    // Seen from inside too: the camera follows the car in, into the dark.
    hm.backFaceCulling = false;
    const horizon = (this.horizon = MeshBuilder.CreateSphere("blackHoleSphere", { diameter: HORIZON * 2, segments: 24 }, scene));
    horizon.material = hm;
    horizon.parent = root;
    horizon.isPickable = false;

    const dm = (this.diskMat = new ShaderMaterial("blackHoleDisk", scene, { vertex: "bhDisk", fragment: "bhDisk" }, {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "time", "fade"],
      needAlphaBlending: true,
    }));
    dm.alphaMode = Constants.ALPHA_ADD;
    dm.backFaceCulling = false;
    dm.disableDepthWrite = true;
    dm.setFloat("time", 0);
    dm.setFloat("fade", 1);
    const disk = (this.disk = ringMesh("blackHoleDiskMesh", scene, DISK_IN, DISK_OUT, quality.tier === "low" ? 64 : 112, 6));
    disk.material = dm;
    disk.parent = root;
    disk.isPickable = false;

    // Facing the camera, so not under the tilted root: placed every frame.
    const half = HORIZON * 2.6;
    this.glowMat = glowMaterial(scene, "blackHoleGlow", HORIZON / half, false);
    const glow = (this.glow = MeshBuilder.CreatePlane("blackHoleGlowMesh", { size: half * 2 }, scene));
    glow.billboardMode = Mesh.BILLBOARDMODE_ALL;
    glow.material = this.glowMat;
    glow.isPickable = false;
    glow.setEnabled(false);

    const whalf = 60;
    this.whiteMat = glowMaterial(scene, "whiteHoleGlow", 9 / whalf, true);
    const white = (this.white = MeshBuilder.CreatePlane("whiteHole", { size: whalf * 2 }, scene));
    white.billboardMode = Mesh.BILLBOARDMODE_ALL;
    white.material = this.whiteMat;
    white.isPickable = false;
    white.setEnabled(false);

    this.exitMat = glowMaterial(scene, "whiteHoleExit", 9 / whalf, true);
    this.exitMat.setFloat("time", 0);
    const exit = (this.exit = MeshBuilder.CreatePlane("whiteHoleExit", { size: whalf * 2 }, scene));
    exit.billboardMode = Mesh.BILLBOARDMODE_ALL;
    exit.material = this.exitMat;
    exit.isPickable = false;
    exit.setEnabled(false);

    const s = (this.spray = new ParticleSystem("whiteHoleSpray", Math.round(500 * quality.particles) + 80, scene));
    s.particleTexture = particleTexture;
    s.emitter = this.whitePos;
    s.minEmitBox = new Vector3(-2, -2, -2);
    s.maxEmitBox = new Vector3(2, 2, 2);
    s.direction1 = new Vector3(-1, -1, -1);
    s.direction2 = new Vector3(1, 1, 1);
    s.minEmitPower = 15;
    s.maxEmitPower = 55;
    s.minSize = 1;
    s.maxSize = 4;
    s.minLifeTime = 0.6;
    s.maxLifeTime = 1.8;
    s.color1 = new Color4(1, 1, 1, 1);
    s.color2 = new Color4(0.7, 0.85, 1, 1);
    s.colorDead = new Color4(0.4, 0.6, 1, 0);
    s.blendMode = ParticleSystem.BLENDMODE_ADD;
    s.emitRate = 0;
    s.start();
  }

  private readonly startDist: number;

  /** Is this car inside the black hole or on its way back from the white hole? */
  riding(car: RaceCar): boolean {
    return this.riders.has(car);
  }

  /** True once, after the physics step in which the car came out of the white hole (snap the camera to it then). */
  takeJump(car: RaceCar): boolean {
    const r = this.riders.get(car);
    if (!r || !r.jumpPending) return false;
    r.jumpPending = false;
    return true;
  }

  /** Out of the white hole and flying back to the road */
  flying(car: RaceCar): boolean {
    return !!this.riders.get(car)?.jumped;
  }

  /** Where the car went in (distance along the track), when it is back on the road. Ends its ride. */
  land(car: RaceCar): number | null {
    const r = this.riders.get(car);
    if (!r) return null;
    this.riders.delete(car);
    this.onEvent(car, "landed");
    return r.fromDist;
  }

  private frame(k: number): { pos: Vector3; t: Vector3; u: Vector3; r: Vector3; width: number } {
    const s = this.spline.sample(k);
    return {
      pos: new Vector3(s.pos.x, s.pos.y, s.pos.z),
      t: new Vector3(s.tangent.x, s.tangent.y, s.tangent.z),
      u: new Vector3(s.up.x, s.up.y, s.up.z),
      r: new Vector3(s.right.x, s.right.y, s.right.z),
      width: s.width,
    };
  }

  /** Where it comes from, seen from the road at `f`: far ahead, off to one side and a little up. */
  private aim(f: { t: Vector3; u: Vector3; r: Vector3 }, out: Vector3): Vector3 {
    return out.copyFrom(f.t.scale(0.88).addInPlace(f.r.scale(this.side * 0.32)).addInPlace(f.u.scale(0.24))).normalize();
  }

  /** The disk mostly level with the road at `f`, tipped towards the cars coming at it. */
  private tilt(f: { t: Vector3; u: Vector3; r: Vector3 }): Quaternion {
    const n = f.u.add(f.t.scale(-0.4)).addInPlace(f.r.scale(this.side * 0.25)).normalize();
    return lookRotation(Vector3.Cross(n, f.r).normalize(), n);
  }

  private spawn(player: RaceCar): void {
    const f = this.frame(player.state.trackIndex);
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.aim(f, this.dir);
    this.root.rotationQuaternion!.copyFrom(this.tilt(f));
    this.phase = "approach";
    this.t = 0;
    this.linger = 0;
    this.warn = 0;
    this.root.setEnabled(true);
    this.glow.setEnabled(true);
  }

  /** Can it take the player now: racing on the road, well away from the finish, not carried off by something else. */
  private canTake(player: RaceCar): boolean {
    const v = player.vehicle;
    return !player.finished && !player.eliminated && !v.carried && this.spline.inRace(player.state.trackIndex, 120);
  }

  private capture(cars: RaceCar[], player: RaceCar): void {
    const H = this.position.clone();
    const n = Vector3.Up().applyRotationQuaternion(this.root.rotationQuaternion!);
    const list = cars
      .filter((c) => c === player || (!c.remote && !c.finished && !c.eliminated && !c.vehicle.carried && Vector3.Distance(c.vehicle.node.position, H) < CAPTURE))
      .sort((a, b) => (a === player ? -1 : b === player ? 1 : Vector3.Distance(a.vehicle.node.position, H) - Vector3.Distance(b.vehicle.node.position, H)));
    const sp = this.spline;
    const ride = SWALLOW + INSIDE + WHITE_HOLE_FLIGHT;
    let whiteAt: Vector3 | null = null;
    list.forEach((car, i) => {
      const v = car.vehicle;
      const speed = Math.max(20, v.absSpeed);
      const from = car.lastDist;
      // Lands about where it would have got to (a bit short of it), never past the finish.
      let land = from + Math.max(80, Math.min(450, speed * ride * 0.7)) + i * 14;
      if (sp.hasGap) land = Math.max(from, Math.min(land, sp.length - 120));
      const k = sp.onRoad(sp.indexAt(land));
      const f = this.frame(k);
      const room = f.width / 2 - 1.6;
      const lat = Math.max(-room, Math.min(room, car.state.lateral));
      const L = f.pos.add(f.r.scale(lat)).addInPlace(f.u.scale(car.def.cogHeight + 0.3));
      // The white hole: far out in space, off to the side and above, behind the landing.
      if (!whiteAt) whiteAt = L.subtract(f.t.scale(120)).addInPlace(f.r.scale(-this.side * 420)).addInPlace(f.u.scale(220));
      const W = whiteAt;
      const C = L.subtract(f.t.scale(160)).addInPlace(f.u.scale(50)).addInPlace(f.r.scale(-this.side * 40));
      const landRot = lookRotation(f.t, f.u);
      const exitSpeed = Math.max(28, speed * 0.9);
      // (The curve's speed at the landing is 2·|L−C|·ds/du over the flight time.)
      const lin = Math.max(0.08, Math.min(1, (exitSpeed * WHITE_HOLE_FLIGHT) / (2 * Vector3.Distance(C, L))));

      const sw = SWALLOW + i * STAGGER;
      const jumpAt = sw + INSIDE;
      const Hc = i === 0 ? H : H.add(new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).scaleInPlace(HORIZON * 0.8));
      const P0 = v.node.position.clone();
      const R0 = v.node.rotationQuaternion!.clone();
      const V0 = v.body.getLinearVelocity().clone();
      const off0 = P0.subtract(Hc);
      const spinAxis = n;
      const lastFwd = Hc.subtract(P0).normalize();
      const rider: Rider = { car, fromDist: from, centre: Hc, inAt: sw, jumpAt, jumped: false, jumpPending: false, spat: false };
      const tmpQ = new Quaternion();
      const path = (t: number, pos: Vector3, rot: Quaternion) => {
        if (t < sw) {
          // Spiralling in, the way it was going at first.
          const e = t / sw;
          const k2 = (1 - e) * (1 - e);
          Quaternion.RotationAxisToRef(spinAxis, 2.5 * Math.PI * e * e, tmpQ);
          off0.applyRotationQuaternionToRef(tmpQ, pos);
          pos.addInPlace(V0.scale(t)).scaleInPlace(k2).addInPlace(Hc);
          const to = Hc.subtract(pos);
          if (to.lengthSquared() > 0.25) lastFwd.copyFrom(to.normalize());
          const target = lookRotation(lastFwd, spinAxis).multiply(Quaternion.RotationAxis(Vector3.Forward(), 3 * Math.PI * e * e));
          Quaternion.SlerpToRef(R0, target, smooth(0, 0.3, e), rot);
        } else if (t < jumpAt) {
          // Inside: in the dark at the centre, turning slowly.
          pos.copyFrom(Hc);
          rot.copyFrom(lookRotation(lastFwd, spinAxis).multiply(Quaternion.RotationAxis(Vector3.Forward(), 3 * Math.PI + (t - sw) * 2)));
        } else {
          if (!rider.jumped) {
            rider.jumped = true;
            rider.jumpPending = true;
          }
          // Out of the white hole: thrown fast, slowing to its own speed as it comes down on the road.
          const u = Math.min(1, (t - jumpAt) / WHITE_HOLE_FLIGHT);
          const s = lin * u + (1 - lin) * (1 - (1 - u) * (1 - u));
          const a = (1 - s) * (1 - s);
          const b = 2 * (1 - s) * s;
          const c = s * s;
          pos.set(W.x * a + C.x * b + L.x * c, W.y * a + C.y * b + L.y * c, W.z * a + C.z * b + L.z * c);
          const d = C.subtract(W).scaleInPlace(2 * (1 - s)).addInPlace(L.subtract(C).scaleInPlace(2 * s));
          // Two barrel rolls, done by the time it lands.
          const roll = 4 * Math.PI * (1 - (1 - u) * (1 - u));
          const flying = lookRotation(d, f.u).multiply(Quaternion.RotationAxis(Vector3.Forward(), roll));
          Quaternion.SlerpToRef(flying, landRot, smooth(0.72, 1, u), rot);
        }
      };
      this.riders.set(car, rider);
      this.lastJump = Math.max(this.lastJump, jumpAt);
      v.carry(jumpAt + WHITE_HOLE_FLIGHT, path, exitSpeed);
      this.onEvent(car, "swallowed");
    });
    if (whiteAt) this.whitePos.copyFrom(whiteAt);
    this.whiteOpen = this.clock + SWALLOW + INSIDE - 0.6;
    this.whiteClose = this.clock + this.lastJump + 2.2;
  }

  /** `racing`: it only comes once the race is on. It comes for `player`. */
  update(dt: number, cars: RaceCar[], player: RaceCar, racing: boolean, cameraPos: Vector3): void {
    this.clock += dt;
    this.diskMat.setFloat("time", this.clock);
    this.glowMat.setFloat("time", this.clock);
    this.whiteMat.setFloat("time", this.clock);
    this.exitMat.setFloat("time", this.clock);

    if (this.phase === "idle") {
      if (racing && this.canTake(player)) {
        this.wait -= dt;
        if (this.wait <= 0) this.spawn(player);
      }
    } else if (this.phase === "approach") {
      this.t += dt;
      const e = Math.min(1, this.t / BLACK_HOLE_APPROACH);
      if (player.finished || player.eliminated || !racing) this.startCollapse();
      else {
        const f = this.frame(player.state.trackIndex);
        const ease = 1 - Math.exp(-dt * 0.8);
        Vector3.LerpToRef(this.dir, this.aim(f, new Vector3()), ease, this.dir).normalize();
        const q = this.root.rotationQuaternion!;
        Quaternion.SlerpToRef(q, this.tilt(f), ease, q);
        const far = this.dir.scale(this.startDist * (1 - e) * (1 - e) + 60);
        const near = f.t.scale(50).addInPlace(f.u.scale(12)).addInPlace(f.r.scale(this.side * 4));
        this.position.copyFrom(player.vehicle.node.position).addInPlace(Vector3.Lerp(far, near, smooth(0.7, 1, e)));
        this.scale = 0.8 + 0.2 * e;
        const left = BLACK_HOLE_APPROACH - this.t;
        if (this.warn < WARN_AT.length && left <= WARN_AT[this.warn]) this.onWarn(WARN_AT[this.warn++]);
        this.onPull(smooth(BLACK_HOLE_APPROACH - 5, BLACK_HOLE_APPROACH, this.t));
        if (e >= 1) {
          if (this.canTake(player)) {
            this.capture(cars, player);
            this.phase = "feed";
            this.t = 0;
          } else if ((this.linger += dt) > LINGER) this.startCollapse();
        }
      }
    } else if (this.phase === "feed") {
      this.t += dt;
      this.scale = 1 + 0.06 * Math.sin(this.t * 9);
      if (this.t > this.lastJump + 0.6) this.startCollapse();
    } else {
      this.t += dt;
      this.scale = this.collapseFrom * Math.max(0, 1 - this.t / 1.2) ** 2;
      if (this.t >= 1.2) {
        this.phase = "idle";
        this.wait = NEXT_DELAY;
        this.root.setEnabled(false);
        this.glow.setEnabled(false);
      }
    }

    // The white hole spits each car out in turn.
    for (const r of this.riders.values()) {
      if (r.spat || !r.jumped) continue;
      r.spat = true;
      this.spray.manualEmitCount = Math.round(260 * this.quality.particles) + 40;
      this.onEvent(r.car, "spat");
    }

    if (this.phase !== "idle") {
      place(this.root, this.position, this.scale, cameraPos);
      place(this.glow, this.position, this.scale, cameraPos);
      // Inside it the glow would cover the screen: only the dark then.
      const inside = Vector3.Distance(cameraPos, this.position) < HORIZON * this.scale;
      this.glow.isVisible = !inside;
      this.disk.isVisible = !inside;
    }

    // Inside, in the dark: the way out, a white light ahead (past the car) that grows until it fills the view.
    const pr = this.phase === "feed" ? this.riders.get(player) : undefined;
    if (pr && !pr.jumped && this.t > pr.inAt - 0.3) {
      const k = smooth(pr.inAt - 0.3, pr.jumpAt, this.t);
      const ahead = pr.centre.subtract(cameraPos).normalize().scaleInPlace(HORIZON * this.scale * 0.75);
      this.exit.setEnabled(true);
      this.exit.position.copyFrom(pr.centre).addInPlace(ahead);
      this.exit.scaling.setAll(0.02 + 0.6 * k * k);
      this.exitMat.setFloat("fade", 0.4 + 0.6 * k);
    } else this.exit.setEnabled(false);

    const wo = this.whiteOpen >= 0 && this.clock >= this.whiteOpen;
    if (wo) {
      const grow = smooth(0, 0.5, this.clock - this.whiteOpen);
      const shrink = 1 - smooth(this.whiteClose - 0.8, this.whiteClose, this.clock);
      const k = grow * shrink * (1 + 0.05 * Math.sin(this.clock * 7));
      this.white.setEnabled(true);
      place(this.white, this.whitePos, k, cameraPos);
      this.whiteMat.setFloat("fade", grow * shrink);
      this.spray.emitRate = shrink > 0.5 ? 50 * this.quality.particles : 0;
      if (this.clock >= this.whiteClose) {
        this.whiteOpen = this.whiteClose = -1;
        this.white.setEnabled(false);
        this.spray.emitRate = 0;
      }
    }
  }

  private startCollapse(): void {
    this.phase = "collapse";
    this.t = 0;
    this.collapseFrom = this.scale;
  }

  dispose(): void {
    this.riders.clear();
    this.spray.dispose();
    this.horizon.dispose();
    this.disk.dispose();
    this.glow.dispose();
    this.white.dispose();
    this.exit.dispose();
    this.exitMat.dispose();
    this.root.dispose();
    this.diskMat.dispose();
    this.glowMat.dispose();
    this.whiteMat.dispose();
    this.horizonMat.dispose();
  }
}
