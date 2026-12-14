import { Color3, Color4, DynamicTexture, Matrix, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import type { RaceCar } from "./RaceSession";

/**
 * Unicorns: popcorn falls on the road. A red-and-white ring (like a popcorn
 * box) marks the spot while a big ball of popcorn flies down at it from
 * ahead; it bursts into a heap of popcorn that stays a few seconds. A car
 * under the ball, or one that drives into the heap, drops to 18 km/h.
 */

/** What a popcorn hit leaves of a car's speed (m/s): 18 km/h */
export const POPCORN_SPEED = 18 / 3.6;
/** Seconds from the warning ring appearing to the popcorn hitting the road */
export const POPCORN_FALL_TIME = 1.9;
/** How long the heap stays on the road (s), then how long it takes to melt away */
export const PILE_TIME = 6;
const FADE_TIME = 1;
const FALL_FROM = 110;
const DROPS = 6;
const PILE_KERNELS = 34;

type Phase = "idle" | "falling" | "pile" | "fading";

interface Drop {
  phase: Phase;
  t: number;
  k: number;
  lat: number;
  radius: number;
  root: TransformNode;
  ball: Mesh;
  ballPos: Vector3;
  from: Vector3;
  trail: ParticleSystem;
  marker: Mesh;
  pile: Mesh;
  /** Cars already slowed by this drop */
  hit: Set<RaceCar>;
}

/** One popped kernel: a few lumps round a little brown hull, about 1 m across. */
function kernelParts(scene: Scene, rnd: () => number, at: Vector3, size: number): Mesh[] {
  const cream = Color3.FromHexString("#fffaf0").toLinearSpace();
  const butter = Color3.FromHexString("#ffe9a8").toLinearSpace();
  const hull = Color3.FromHexString("#b87333").toLinearSpace();
  const parts: Mesh[] = [];
  const lump = (x: number, y: number, z: number, r: number, c: Color3) => {
    const m = MeshBuilder.CreateIcoSphere("pop", { radius: r * size, subdivisions: 2 }, scene);
    m.position.set(at.x + x * size, at.y + y * size, at.z + z * size);
    const n = m.getTotalVertices();
    const rgba = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) rgba.set([c.r, c.g, c.b, 1], i * 4);
    m.setVerticesData(VertexBuffer.ColorKind, rgba);
    parts.push(m);
  };
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rnd();
    lump(Math.cos(a) * 0.28, (rnd() - 0.3) * 0.3, Math.sin(a) * 0.28, 0.26 + rnd() * 0.1, rnd() < 0.2 ? butter : cream);
  }
  lump(0, 0.22, 0, 0.3, cream);
  lump(0.05, -0.2, 0.05, 0.14, hull);
  return parts;
}

function merge(name: string, parts: Mesh[]): Mesh {
  const m = Mesh.MergeMeshes(parts, true, true)!;
  m.name = name;
  m.isPickable = false;
  return m;
}

export class Popcorn {
  /** A car was slowed: `direct` = the ball hit it, otherwise it drove into the heap */
  onHit: (car: RaceCar, direct: boolean) => void = () => undefined;
  /** Popcorn hit the road at this point */
  onImpact: (point: Vector3) => void = () => undefined;
  private readonly drops: Drop[] = [];
  private readonly mat: PBRMaterial;
  private readonly markerMat: StandardMaterial;
  private readonly markerTex: DynamicTexture;
  private readonly burst: ParticleSystem;
  private readonly burstPos = new Vector3();
  private next = 4;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    private readonly quality: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    const m = (this.mat = new PBRMaterial("popcorn", scene));
    m.albedoColor = Color3.White();
    m.emissiveColor = new Color3(0.38, 0.33, 0.24);
    m.metallic = 0;
    m.roughness = 0.8;

    // The warning ring: red and white stripes, like a popcorn box.
    const S = 128;
    const tex = (this.markerTex = new DynamicTexture("popcornMarkerTex", { width: S, height: S }, scene, false));
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, S, S);
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(255,230,120,0.25)");
    g.addColorStop(0.68, "rgba(255,230,120,0.35)");
    g.addColorStop(0.7, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      ctx.moveTo(S / 2, S / 2);
      ctx.arc(S / 2, S / 2, S / 2 - 2, (i / 16) * Math.PI * 2, ((i + 1) / 16) * Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.95)" : "rgba(230,30,40,0.95)";
      ctx.save();
      ctx.clip();
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2);
      ctx.arc(S / 2, S / 2, S * 0.36, 0, Math.PI * 2, true);
      ctx.fill();
      ctx.restore();
    }
    tex.hasAlpha = true;
    tex.update();
    const mm = (this.markerMat = new StandardMaterial("popcornMarker", scene));
    mm.disableLighting = true;
    mm.emissiveTexture = tex;
    mm.opacityTexture = tex;
    mm.backFaceCulling = false;
    mm.zOffset = -4;
    mm.disableDepthWrite = true;

    for (let i = 0; i < DROPS; i++) this.drops.push(this.buildDrop(i));

    const b = (this.burst = new ParticleSystem("popcornBurst", Math.round(500 * quality.particles) + 80, scene));
    b.particleTexture = particleTexture;
    b.emitter = this.burstPos;
    b.minEmitBox = new Vector3(-1, 0, -1);
    b.maxEmitBox = new Vector3(1, 0.6, 1);
    b.minSize = 0.35;
    b.maxSize = 0.9;
    b.minLifeTime = 0.6;
    b.maxLifeTime = 1.4;
    b.minEmitPower = 5;
    b.maxEmitPower = 12;
    b.direction1 = new Vector3(-1.3, 1.2, -1.3);
    b.direction2 = new Vector3(1.3, 2.6, 1.3);
    b.gravity = new Vector3(0, -14, 0);
    b.color1 = new Color4(1, 0.98, 0.9, 1);
    b.color2 = new Color4(1, 0.88, 0.5, 1);
    b.colorDead = new Color4(1, 0.95, 0.85, 0);
    b.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    b.emitRate = 0;
    b.manualEmitCount = 0;
    b.start();
  }

  private buildDrop(i: number): Drop {
    const scene = this.scene;
    let seed = 99 + i * 31;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const root = new TransformNode(`popcornDrop${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.setEnabled(false);

    // The ball: kernels packed round a sphere.
    const parts: Mesh[] = [];
    for (let k = 0; k < 16; k++) {
      const y = 1 - (2 * (k + 0.5)) / 16;
      const r = Math.sqrt(1 - y * y);
      const a = k * 2.4;
      parts.push(...kernelParts(scene, rnd, new Vector3(Math.cos(a) * r * 1.1, y * 1.1, Math.sin(a) * r * 1.1), 0.9 + rnd() * 0.3));
    }
    const ball = merge(`popcornBall${i}`, parts);
    ball.material = this.mat;
    ball.rotationQuaternion = new Quaternion();
    ball.setEnabled(false);

    // The heap: one kernel, many times (positions set at each landing).
    const pile = merge(`popcornPile${i}`, kernelParts(scene, rnd, Vector3.Zero(), 0.75));
    pile.material = this.mat;
    pile.parent = root;
    pile.alwaysSelectAsActiveMesh = true;
    pile.thinInstanceAdd(Array.from({ length: PILE_KERNELS }, () => Matrix.Identity()));

    const trail = new ParticleSystem(`popcornTrail${i}`, Math.round(200 * this.quality.particles) + 40, scene);
    trail.particleTexture = this.particleTexture;
    trail.emitter = ball.position;
    trail.minEmitBox = new Vector3(-1, -1, -1);
    trail.maxEmitBox = new Vector3(1, 1, 1);
    trail.minSize = 0.3;
    trail.maxSize = 0.7;
    trail.minLifeTime = 0.3;
    trail.maxLifeTime = 0.8;
    trail.minEmitPower = 0.5;
    trail.maxEmitPower = 2;
    trail.gravity = new Vector3(0, -6, 0);
    trail.color1 = new Color4(1, 0.98, 0.9, 1);
    trail.color2 = new Color4(1, 0.86, 0.45, 1);
    trail.colorDead = new Color4(1, 0.95, 0.85, 0);
    trail.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    trail.emitRate = 0;
    trail.start();

    const marker = MeshBuilder.CreateDisc(`popcornMarker${i}`, { radius: 1, tessellation: 32 }, scene);
    marker.rotation.x = Math.PI / 2;
    marker.bakeCurrentTransformIntoVertices();
    marker.material = this.markerMat;
    marker.parent = root;
    marker.position.y = 0.08;
    marker.isPickable = false;
    return { phase: "idle", t: 0, k: 0, lat: 0, radius: 3, root, ball, ballPos: ball.position, from: new Vector3(), trail, marker, pile, hit: new Set() };
  }

  /** Signed distance along the lap from sample `a` to sample `b` (m). */
  private along(a: number, b: number): number {
    const n = this.spline.count;
    let d = (((b - a) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d * this.spline.spacing;
  }

  /** Sends popcorn at the road ahead of `car`, landing about when it gets there (a bit earlier, so it can steer round). */
  launch(car: RaceCar, cars: RaceCar[]): void {
    const d = this.drops.find((x) => x.phase === "idle");
    if (!d) return;
    const sp = this.spline;
    const speed = Math.max(12, car.vehicle.absSpeed);
    const lead = Math.max(40, Math.min(170, speed * (POPCORN_FALL_TIME + 0.5 + Math.random() * 1.4)));
    const k = (car.state.trackIndex + Math.round(lead / sp.spacing)) % sp.count;
    // Not on the grid or just past the start line.
    if (Math.abs(this.along(sp.startIndex, k)) < 60) return;
    const s = sp.samples[k];
    const radius = 2.4 + Math.random() * 1;
    const room = s.width / 2 - radius * 0.5;
    const lat = Math.random() < 0.55 ? Math.max(-room, Math.min(room, car.state.lateral + (Math.random() - 0.5) * 3)) : (Math.random() * 2 - 1) * room;
    if (this.drops.some((o) => o.phase !== "idle" && Math.abs(this.along(o.k, k)) < 18)) return;
    if (cars.some((c) => Math.abs(this.along(c.state.trackIndex, k)) < 14)) return;
    d.k = k;
    d.lat = lat;
    d.radius = radius;
    d.phase = "falling";
    d.t = 0;
    d.hit.clear();
    const right = new Vector3(s.right.x, s.right.y, s.right.z);
    const up = new Vector3(s.up.x, s.up.y, s.up.z);
    const fwd = new Vector3(s.tangent.x, s.tangent.y, s.tangent.z);
    d.root.position.set(s.pos.x, s.pos.y, s.pos.z).addInPlace(right.scale(lat));
    Quaternion.RotationQuaternionFromAxisToRef(right, up, fwd, d.root.rotationQuaternion!);
    d.root.setEnabled(true);
    d.marker.setEnabled(true);
    d.marker.scaling.setAll(radius * 0.3);
    d.pile.setEnabled(false);
    // In from high up and from ahead: it flies towards the cars.
    d.from.copyFrom(up.scale(FALL_FROM)).addInPlace(fwd.scale(70 + Math.random() * 50)).addInPlace(right.scale((Math.random() - 0.5) * 40));
    d.ball.setEnabled(true);
    d.ball.scaling.setAll(0.7 + radius * 0.2);
    d.ballPos.copyFrom(d.root.position).addInPlace(d.from);
    d.trail.emitRate = 70 * this.quality.particles + 15;
  }

  /** Lays the heap: kernels piled up in the middle, scattered towards the edge. */
  private pileUp(d: Drop): void {
    let seed = d.k * 7 + 13;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const m = new Matrix();
    for (let i = 0; i < PILE_KERNELS; i++) {
      const r = d.radius * Math.sqrt(rnd()) * 0.95;
      const a = rnd() * Math.PI * 2;
      const h = Math.max(0, 1 - r / d.radius) * 1.3 * rnd() + 0.25;
      const s = 0.8 + rnd() * 0.6;
      Matrix.ComposeToRef(new Vector3(s, s, s), Quaternion.RotationYawPitchRoll(rnd() * 6, rnd() * 6, rnd() * 6), new Vector3(Math.cos(a) * r, h, Math.sin(a) * r), m);
      d.pile.thinInstanceSetMatrixAt(i, m, i === PILE_KERNELS - 1);
    }
  }

  private slow(car: RaceCar, direct: boolean): void {
    car.vehicle.slowTo(POPCORN_SPEED);
    this.onHit(car, direct);
  }

  /** `racing`: popcorn only falls once the race is on. `target` gets most of it. */
  update(dt: number, cars: RaceCar[], target: RaceCar, racing: boolean): void {
    if (racing) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 3 + Math.random() * 3.2;
        const others = cars.filter((c) => c !== target);
        const who = Math.random() < 0.6 || !others.length ? target : others[Math.floor(Math.random() * others.length)];
        if (!who.finished && !who.eliminated) this.launch(who, cars);
      }
    }
    const touching = (d: Drop, c: RaceCar, r: number) => {
      const a = this.along(d.k, c.state.trackIndex);
      const l = c.state.lateral - d.lat;
      return a * a + l * l < r * r;
    };
    for (const d of this.drops) {
      if (d.phase === "idle") continue;
      d.t += dt;
      if (d.phase === "falling") {
        const e = Math.min(1, d.t / POPCORN_FALL_TIME);
        const f = 1 - e * e;
        d.ballPos.copyFrom(d.root.position).addInPlace(d.from.scale(f));
        d.ballPos.y += d.radius * 0.4;
        d.ball.rotationQuaternion!.multiplyInPlace(Quaternion.RotationYawPitchRoll(dt * 2.6, dt * 3.1, dt * 0.9));
        d.marker.scaling.setAll(d.radius * (0.5 + 0.7 * e));
        d.marker.visibility = 0.55 + 0.45 * Math.sin(d.t * (8 + e * 20));
        if (e >= 1) {
          d.phase = "pile";
          d.t = 0;
          d.ball.setEnabled(false);
          d.trail.emitRate = 0;
          d.marker.setEnabled(false);
          this.pileUp(d);
          d.pile.setEnabled(true);
          d.pile.scaling.setAll(1);
          this.burstPos.copyFrom(d.root.position);
          this.burst.manualEmitCount = Math.round(140 * this.quality.particles) + 30;
          this.onImpact(d.root.position);
          for (const c of cars) {
            if (c.finished || c.eliminated) continue;
            if (touching(d, c, d.radius + c.def.body.width * 0.5 + 0.8)) {
              d.hit.add(c);
              this.slow(c, true);
            }
          }
        }
      } else if (d.phase === "pile") {
        // The heap pops up out of the road in the first moment.
        d.pile.scaling.y = Math.min(1, 0.3 + d.t * 4);
        for (const c of cars) {
          if (c.finished || c.eliminated || d.hit.has(c)) continue;
          if (touching(d, c, d.radius * 0.85 + c.def.body.width * 0.35)) {
            d.hit.add(c);
            this.slow(c, false);
          }
        }
        if (d.t >= PILE_TIME) {
          d.phase = "fading";
          d.t = 0;
        }
      } else {
        const e = Math.min(1, d.t / FADE_TIME);
        d.pile.scaling.setAll(Math.max(0.01, 1 - e));
        if (e >= 1) {
          d.phase = "idle";
          d.pile.setEnabled(false);
          d.root.setEnabled(false);
        }
      }
    }
  }

  dispose(): void {
    for (const d of this.drops) {
      d.trail.dispose();
      d.ball.dispose();
      d.root.dispose(false, false);
    }
    this.burst.dispose();
    this.mat.dispose();
    this.markerMat.dispose();
    this.markerTex.dispose();
  }
}
