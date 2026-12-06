import { Color3, Color4, DynamicTexture, Mesh, MeshBuilder, ParticleSystem, Quaternion, Scene, ShaderMaterial, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { createLavaMaterial, updateLava } from "../graphics/Lava";
import { createFireMaterial } from "./Hazards";
import { fireRing } from "./Weapons";
import type { RaceCar } from "./RaceSession";

/**
 * Volcano: blobs of lava fall from the sky onto the road. A red ring marks
 * the spot while the blob falls, then a burning pool of lava stays on the
 * road for a few seconds. A car that drives through it catches fire: it
 * loses a fifth of its speed at once and runs on 80 % power while it burns,
 * but it keeps going.
 */

/** Share of the speed a lava pool takes, and the engine power lost while burning */
export const LAVA_SLOWDOWN = 0.2;
/** Seconds a car burns after driving through lava */
export const BURN_TIME = 3;
/** Seconds from the warning ring appearing to the lava hitting the road */
export const FALL_TIME = 1.6;
const DROP_HEIGHT = 60;
const HOT_TIME = 7;
const COOL_TIME = 1.6;
const POOLS = 6;

type Phase = "idle" | "falling" | "hot" | "cooling";

interface Drop {
  phase: Phase;
  t: number;
  /** Spline sample and lateral offset (m) of the spot, pool radius (m) */
  k: number;
  lat: number;
  radius: number;
  root: TransformNode;
  blob: Mesh;
  blobPos: Vector3;
  trail: ParticleSystem;
  marker: Mesh;
  pool: Mesh;
  poolMat: ShaderMaterial;
  flames: Mesh;
}

interface Burn {
  car: RaceCar;
  t: number;
  node: TransformNode;
  smoke: ParticleSystem;
  smokePos: Vector3;
}

export class LavaDrops {
  /** A car caught fire (every car, the player included) */
  onBurn: (car: RaceCar) => void = () => undefined;
  /** Lava hit the road at this point */
  onImpact: (point: Vector3) => void = () => undefined;
  private readonly drops: Drop[] = [];
  private readonly burns: Burn[] = [];
  private readonly blobMat: StandardMaterial;
  private readonly markerMat: StandardMaterial;
  private readonly markerTex: DynamicTexture;
  private readonly fireMat: ShaderMaterial;
  private readonly splash: ParticleSystem;
  private readonly splashPos = new Vector3();
  private clock = 0;
  private next = 4;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    private readonly quality: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    const blob = (this.blobMat = new StandardMaterial("lavaBlob", scene));
    blob.disableLighting = true;
    blob.emissiveColor = new Color3(1, 0.55, 0.12);

    // Warning ring: a red glow, brightest at the edge.
    const S = 128;
    const tex = (this.markerTex = new DynamicTexture("lavaMarkerTex", { width: S, height: S }, scene, false));
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(255,60,10,0.25)");
    g.addColorStop(0.72, "rgba(255,70,10,0.35)");
    g.addColorStop(0.86, "rgba(255,140,40,1)");
    g.addColorStop(1, "rgba(255,40,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    tex.hasAlpha = true;
    tex.update();
    const mm = (this.markerMat = new StandardMaterial("lavaMarker", scene));
    mm.disableLighting = true;
    mm.emissiveTexture = tex;
    mm.opacityTexture = tex;
    mm.backFaceCulling = false;
    mm.zOffset = -4;
    mm.disableDepthWrite = true;

    this.fireMat = createFireMaterial(scene, quality.tier, "lavaPoolFire");

    for (let i = 0; i < POOLS; i++) this.drops.push(this.buildDrop(i));

    // Lava thrown up where a blob lands.
    const sp = (this.splash = new ParticleSystem("lavaSplash", Math.round(500 * quality.particles) + 80, scene));
    sp.particleTexture = particleTexture;
    sp.emitter = this.splashPos;
    sp.minEmitBox = new Vector3(-0.8, 0, -0.8);
    sp.maxEmitBox = new Vector3(0.8, 0.3, 0.8);
    sp.minSize = 0.25;
    sp.maxSize = 0.7;
    sp.minLifeTime = 0.5;
    sp.maxLifeTime = 1.3;
    sp.minEmitPower = 4;
    sp.maxEmitPower = 11;
    sp.direction1 = new Vector3(-1.2, 1.2, -1.2);
    sp.direction2 = new Vector3(1.2, 2.6, 1.2);
    sp.gravity = new Vector3(0, -12, 0);
    sp.color1 = new Color4(1, 0.75, 0.3, 1);
    sp.color2 = new Color4(1, 0.3, 0.05, 1);
    sp.colorDead = new Color4(0.25, 0.04, 0, 0);
    sp.blendMode = ParticleSystem.BLENDMODE_ADD;
    sp.emitRate = 0;
    sp.manualEmitCount = 0;
    sp.start();
  }

  private buildDrop(i: number): Drop {
    const scene = this.scene;
    const root = new TransformNode(`lavaDrop${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.setEnabled(false);

    const blob = MeshBuilder.CreateSphere(`lavaBlob${i}`, { diameter: 1.5, segments: 10 }, scene);
    blob.material = this.blobMat;
    blob.isPickable = false;
    blob.setEnabled(false);
    const blobPos = blob.position;

    const trail = new ParticleSystem(`lavaTrail${i}`, Math.round(260 * this.quality.particles) + 40, scene);
    trail.particleTexture = this.particleTexture;
    trail.emitter = blobPos;
    trail.minEmitBox = new Vector3(-0.4, -0.4, -0.4);
    trail.maxEmitBox = new Vector3(0.4, 0.4, 0.4);
    trail.minSize = 0.5;
    trail.maxSize = 1.3;
    trail.minLifeTime = 0.3;
    trail.maxLifeTime = 0.8;
    trail.minEmitPower = 0.2;
    trail.maxEmitPower = 1;
    trail.direction1 = new Vector3(-0.5, 0.5, -0.5);
    trail.direction2 = new Vector3(0.5, 2, 0.5);
    trail.color1 = new Color4(1, 0.6, 0.15, 1);
    trail.color2 = new Color4(1, 0.25, 0.02, 0.9);
    trail.colorDead = new Color4(0.15, 0.05, 0.03, 0);
    trail.blendMode = ParticleSystem.BLENDMODE_ADD;
    trail.emitRate = 0;
    trail.start();

    // Unit-size pieces, scaled to each drop's radius.
    const marker = MeshBuilder.CreateDisc(`lavaMarker${i}`, { radius: 1, tessellation: 32 }, scene);
    marker.rotation.x = Math.PI / 2;
    marker.bakeCurrentTransformIntoVertices();
    marker.material = this.markerMat;
    marker.parent = root;
    marker.position.y = 0.07;
    marker.isPickable = false;

    // A blobby pool: the disc's rim pushed in and out.
    const pool = MeshBuilder.CreateDisc(`lavaPool${i}`, { radius: 1, tessellation: 28, updatable: true }, scene);
    pool.rotation.x = Math.PI / 2;
    pool.bakeCurrentTransformIntoVertices();
    const p = pool.getVerticesData(VertexBuffer.PositionKind)!;
    for (let v = 0; v < p.length; v += 3) {
      const a = Math.atan2(p[v + 2], p[v]);
      const k = 1 + 0.16 * Math.sin(a * 3 + i) + 0.09 * Math.sin(a * 7 + i * 2);
      p[v] *= k;
      p[v + 2] *= k;
    }
    pool.updateVerticesData(VertexBuffer.PositionKind, p);
    const uv = pool.getVerticesData(VertexBuffer.UVKind)!;
    // Metres for the flow pattern (uv 0..1 across a 2 m disc).
    for (let v = 0; v < uv.length; v++) uv[v] *= 2;
    pool.updateVerticesData(VertexBuffer.UVKind, uv);
    const poolMat = createLavaMaterial(scene, this.quality.tier, `lavaPoolMat${i}`, { alongUv: true, speed: 0.25, scale: 0.45 });
    poolMat.zOffset = -3;
    pool.material = poolMat;
    pool.parent = root;
    pool.position.y = 0.05;
    pool.isPickable = false;

    const flames = fireRing(scene, this.fireMat, 0.92, 0.92, 1.1, 0, i * 3.1);
    flames.parent = root;
    flames.isPickable = false;
    return { phase: "idle", t: 0, k: 0, lat: 0, radius: 2.5, root, blob, blobPos, trail, marker, pool, poolMat, flames };
  }

  /** Signed distance along the lap from sample `a` to sample `b` (m), wrapped to the nearest way. */
  private along(a: number, b: number): number {
    const n = this.spline.count;
    let d = (((b - a) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d * this.spline.spacing;
  }

  /** Starts a drop that lands ahead of `car`, about when it gets there (a bit earlier, so it can steer round). */
  private launch(car: RaceCar, cars: RaceCar[]): void {
    const d = this.drops.find((x) => x.phase === "idle");
    if (!d) return;
    const sp = this.spline;
    const speed = Math.max(12, car.vehicle.absSpeed);
    const lead = Math.max(35, Math.min(170, speed * (FALL_TIME + 0.5 + Math.random() * 1.6)));
    const k = (car.state.trackIndex + Math.round(lead / sp.spacing)) % sp.count;
    const s = sp.samples[k];
    const radius = 2.1 + Math.random() * 1.1;
    const room = s.width / 2 - radius * 0.6;
    const lat = Math.random() < 0.5 ? Math.max(-room, Math.min(room, car.state.lateral + (Math.random() - 0.5) * 3)) : (Math.random() * 2 - 1) * room;
    // Never two pools on top of each other.
    if (this.drops.some((o) => o.phase !== "idle" && Math.abs(this.along(o.k, k)) < 14)) return;
    // Not right on top of a car (no warning time would be left).
    if (cars.some((c) => Math.abs(this.along(c.state.trackIndex, k)) < 12)) return;
    d.k = k;
    d.lat = lat;
    d.radius = radius;
    d.phase = "falling";
    d.t = 0;
    const right = new Vector3(s.right.x, s.right.y, s.right.z);
    const up = new Vector3(s.up.x, s.up.y, s.up.z);
    const fwd = new Vector3(s.tangent.x, s.tangent.y, s.tangent.z);
    d.root.position.set(s.pos.x, s.pos.y, s.pos.z).addInPlace(right.scale(lat));
    Quaternion.RotationQuaternionFromAxisToRef(right, up, fwd, d.root.rotationQuaternion!);
    d.root.setEnabled(true);
    d.marker.setEnabled(true);
    d.marker.scaling.setAll(radius * 0.2);
    d.pool.setEnabled(false);
    d.flames.setEnabled(false);
    d.blob.setEnabled(true);
    d.blobPos.copyFrom(d.root.position);
    d.blobPos.y += DROP_HEIGHT;
    d.trail.emitRate = 140 * this.quality.particles;
  }

  private ignite(car: RaceCar): void {
    const old = this.burns.find((b) => b.car === car);
    if (old) {
      // Still burning: just burns longer, no second slowdown.
      old.t = 0;
      return;
    }
    const v = car.vehicle;
    v.hitWater(LAVA_SLOWDOWN);
    v.heatScale = 1 - LAVA_SLOWDOWN;
    const node = new TransformNode(`burn_${car.id}`, this.scene);
    node.parent = car.pose;
    node.position.y = -car.def.cogHeight + 0.15;
    const b = car.def.body;
    fireRing(this.scene, this.fireMat, b.length / 2 * 0.8, b.width / 2 * 0.92, 1.25, 0, car.id.length * 1.7).parent = node;
    const smokePos = car.pose.position.clone();
    const smoke = new ParticleSystem(`burnSmoke_${car.id}`, Math.round(160 * this.quality.particles) + 30, this.scene);
    smoke.particleTexture = this.particleTexture;
    smoke.emitter = smokePos;
    smoke.minEmitBox = new Vector3(-0.6, 0, -0.6);
    smoke.maxEmitBox = new Vector3(0.6, 0.4, 0.6);
    smoke.minSize = 0.8;
    smoke.maxSize = 2.2;
    smoke.minLifeTime = 0.8;
    smoke.maxLifeTime = 1.8;
    smoke.emitRate = 45 * this.quality.particles + 10;
    smoke.minEmitPower = 1;
    smoke.maxEmitPower = 2.5;
    smoke.direction1 = new Vector3(-0.3, 1, -0.3);
    smoke.direction2 = new Vector3(0.3, 1.6, 0.3);
    smoke.gravity = new Vector3(0, 1.2, 0);
    smoke.color1 = new Color4(0.22, 0.18, 0.16, 0.7);
    smoke.color2 = new Color4(0.1, 0.09, 0.09, 0.6);
    smoke.colorDead = new Color4(0.05, 0.05, 0.05, 0);
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.start();
    this.burns.push({ car, t: 0, node, smoke, smokePos });
    this.onBurn(car);
  }

  private endBurn(b: Burn): void {
    b.car.vehicle.heatScale = 1;
    b.node.dispose(false, false);
    b.smoke.disposeOnStop = true;
    b.smoke.stop();
  }

  /** `racing`: drops only fall once the race is on. `target` gets most of them. */
  update(dt: number, cars: RaceCar[], target: RaceCar, racing: boolean): void {
    this.clock += dt;
    this.fireMat.setFloat("time", this.clock);
    const cam = this.scene.activeCamera?.globalPosition ?? Vector3.Zero();

    if (racing) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 2.2 + Math.random() * 3.3;
        const others = cars.filter((c) => c !== target);
        const who = Math.random() < 0.65 || !others.length ? target : others[Math.floor(Math.random() * others.length)];
        if (!who.finished && !who.eliminated) this.launch(who, cars);
      }
    }

    for (const d of this.drops) {
      if (d.phase === "idle") continue;
      d.t += dt;
      if (d.phase === "falling") {
        const e = Math.min(1, d.t / FALL_TIME);
        d.blobPos.copyFrom(d.root.position);
        d.blobPos.y += DROP_HEIGHT * (1 - e * e);
        d.blob.scaling.set(1, 1 + e * 1.2, 1);
        // The ring grows and pulses faster as the lava comes down.
        d.marker.scaling.setAll(d.radius * (0.25 + 0.75 * e));
        d.marker.visibility = 0.55 + 0.45 * Math.sin(d.t * (8 + e * 18));
        if (e >= 1) {
          d.phase = "hot";
          d.t = 0;
          d.blob.setEnabled(false);
          d.trail.emitRate = 0;
          d.marker.setEnabled(false);
          d.pool.setEnabled(true);
          d.pool.scaling.setAll(d.radius);
          d.flames.setEnabled(true);
          d.flames.scaling.set(d.radius, 1, d.radius);
          d.poolMat.setFloat("heat", 1);
          this.splashPos.copyFrom(d.root.position);
          this.splash.manualEmitCount = Math.round(120 * this.quality.particles) + 20;
          this.onImpact(d.root.position);
        }
      } else if (d.phase === "hot") {
        for (const c of cars) {
          if (c.finished || c.eliminated) continue;
          const a = this.along(d.k, c.state.trackIndex);
          const l = c.state.lateral - d.lat;
          const r = d.radius + c.def.body.width * 0.35;
          if (a * a + l * l < r * r) this.ignite(c);
        }
        if (d.t >= HOT_TIME) {
          d.phase = "cooling";
          d.t = 0;
          d.flames.setEnabled(false);
        }
      } else {
        // Cools to a dark crust, then is gone.
        const e = Math.min(1, d.t / COOL_TIME);
        d.poolMat.setFloat("heat", 1 - e * 0.85);
        if (e >= 1) {
          d.phase = "idle";
          d.root.setEnabled(false);
        }
      }
      if (d.pool.isEnabled()) updateLava(d.poolMat, this.clock, cam);
    }

    for (let i = this.burns.length - 1; i >= 0; i--) {
      const b = this.burns[i];
      b.t += dt;
      b.smokePos.copyFrom(b.car.pose.position);
      b.smokePos.y += 0.6;
      if (b.t >= BURN_TIME || b.car.eliminated) {
        this.endBurn(b);
        this.burns.splice(i, 1);
      }
    }
  }

  /** Is this car on fire right now? */
  burning(car: RaceCar): boolean {
    return this.burns.some((b) => b.car === car);
  }

  dispose(): void {
    for (const b of this.burns) this.endBurn(b);
    this.burns.length = 0;
    for (const d of this.drops) {
      d.trail.dispose();
      d.blob.dispose();
      d.root.dispose(false, false);
      d.poolMat.dispose();
    }
    this.splash.dispose();
    this.blobMat.dispose();
    this.markerMat.dispose();
    this.markerTex.dispose();
    this.fireMat.dispose();
  }
}
