import { Color3, Color4, Constants, DynamicTexture, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import type { LeakSite } from "../tracks/Ocean";
import { waveNormalTexture } from "../graphics/Textures";
import { FISH_KINDS, buildFish } from "../tracks/SeaLife";
import type { RaceCar } from "./RaceSession";

/**
 * Ocean: now and then a crack in the tube's roof starts to leak. Water runs
 * down onto the road and a puddle grows under it; a car that drives into the
 * puddle loses 30 % of its speed. Sometimes a fish comes down with the water
 * and flops about on the road: hitting it brakes the car a little and sends
 * the fish flying.
 */

/** Share of the speed a leak puddle takes */
export const LEAK_SLOWDOWN = 0.3;
/** Share of the speed a fish on the road takes */
export const FISH_SLOWDOWN = 0.15;
/** Chance that a fish comes down with a leak */
const FISH_CHANCE = 0.55;
/** Seconds a fish lies on the road before it flops away */
const FISH_TIME = 10;
const GRAVITY = 14;
/** Puddles smaller than this (m) do nothing yet */
const MIN_RADIUS = 0.8;
const FISH_POOL = 5;

type LeakPhase = "dry" | "leaking" | "draining";

interface Leak {
  site: LeakSite;
  phase: LeakPhase;
  /** Seconds left in this phase */
  left: number;
  /** Length of the leaking phase */
  span: number;
  maxRadius: number;
  radius: number;
  /** Seconds into the leak when a fish falls (-1 = none) */
  fishAt: number;
  root: TransformNode;
  puddle: Mesh;
  stream: Mesh;
  /** Cars in the puddle */
  inside: Set<RaceCar>;
}

type FishPhase = "idle" | "falling" | "flopping" | "flying";

interface Fish {
  phase: FishPhase;
  t: number;
  mesh: Mesh;
  /** Where it lands: spline sample, lateral offset */
  k: number;
  lat: number;
  ground: Vector3;
  vel: Vector3;
  spin: Vector3;
  yaw: number;
}

export class OceanLeaks {
  /** A car drove into a leak puddle */
  onPuddle: (car: RaceCar) => void = () => undefined;
  /** A car hit a fish */
  onFish: (car: RaceCar) => void = () => undefined;
  /** A fish fell through a crack and landed on the road */
  onFishLanded: (point: Vector3) => void = () => undefined;
  private readonly leaks: Leak[] = [];
  private readonly fish: Fish[] = [];
  private readonly waterMat: PBRMaterial;
  private readonly streamMat: StandardMaterial;
  private readonly streamTex: DynamicTexture;
  private readonly fishMat: PBRMaterial;
  private readonly waves: Texture;
  private readonly drips: ParticleSystem;
  private readonly splash: ParticleSystem;
  private readonly fishSplash: ParticleSystem;
  private readonly fishSplashPos = new Vector3();
  private clock = 0;
  private readonly tmpQ = new Quaternion();

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    sites: LeakSite[],
    private readonly quality: QualityPreset,
    particleTexture: Texture,
  ) {
    this.waves = waveNormalTexture(scene, quality.tier === "low" ? 128 : 256);
    this.waves.uScale = this.waves.vScale = 0.6;
    const wm = (this.waterMat = new PBRMaterial("leakWater", scene));
    wm.albedoColor = new Color3(0.02, 0.07, 0.09);
    wm.metallic = 0;
    wm.roughness = 0.05;
    wm.alpha = 0.8;
    wm.bumpTexture = this.waves;
    wm.bumpTexture.level = 0.5;
    wm.environmentIntensity = 0.75;
    wm.zOffset = -3;
    wm.backFaceCulling = false;

    // The falling water: a bright sheet that fades towards its ends.
    const tex = (this.streamTex = new DynamicTexture("leakStreamTex", { width: 32, height: 128 }, scene, false));
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    for (let x = 0; x < 32; x++) {
      const across = Math.sin((x / 31) * Math.PI);
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0, `rgba(255,255,255,0)`);
      g.addColorStop(0.1, `rgba(255,255,255,${0.75 * across})`);
      g.addColorStop(0.85, `rgba(255,255,255,${0.55 * across})`);
      g.addColorStop(1, `rgba(255,255,255,0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 1, 128);
    }
    tex.hasAlpha = true;
    tex.update();
    const sm = (this.streamMat = new StandardMaterial("leakStream", scene));
    sm.disableLighting = true;
    sm.emissiveColor = new Color3(0.55, 0.85, 0.95);
    sm.opacityTexture = tex;
    sm.alphaMode = Constants.ALPHA_ADD;
    sm.disableDepthWrite = true;
    sm.backFaceCulling = false;

    const fm = (this.fishMat = new PBRMaterial("roadFish", scene));
    fm.albedoColor = Color3.White();
    fm.metallic = 0.15;
    fm.roughness = 0.3;

    sites.forEach((site, i) => this.leaks.push(this.buildLeak(site, i)));
    for (let i = 0; i < FISH_POOL; i++) {
      const mesh = buildFish(scene, FISH_KINDS[i % FISH_KINDS.length]);
      mesh.material = fm;
      mesh.isPickable = false;
      mesh.rotationQuaternion = new Quaternion();
      mesh.setEnabled(false);
      this.fish.push({ phase: "idle", t: 0, mesh, k: 0, lat: 0, ground: new Vector3(), vel: new Vector3(), spin: new Vector3(), yaw: 0 });
    }

    // Some cracks already leak when the race starts; the rest wait a while.
    this.leaks.forEach((l, i) => {
      if (i % 2 === 0) this.startLeak(l, true);
      else l.left = 4 + Math.random() * 14;
    });

    const leaking = () => this.leaks.filter((l) => l.phase === "leaking");
    // Drops falling from the cracks.
    const drips = (this.drips = new ParticleSystem("leakDrips", Math.round(600 * quality.particles) + 80, scene));
    drips.particleTexture = particleTexture;
    drips.emitter = Vector3.Zero();
    drips.minSize = 0.08;
    drips.maxSize = 0.22;
    drips.minLifeTime = 1.2;
    drips.maxLifeTime = 1.6;
    drips.minEmitPower = 1;
    drips.maxEmitPower = 3;
    drips.direction1 = new Vector3(-0.25, -1, -0.25);
    drips.direction2 = new Vector3(0.25, -1, 0.25);
    drips.gravity = new Vector3(0, -GRAVITY, 0);
    drips.color1 = new Color4(0.75, 0.95, 1, 0.85);
    drips.color2 = new Color4(0.5, 0.85, 1, 0.7);
    drips.colorDead = new Color4(0.5, 0.85, 1, 0.2);
    drips.blendMode = ParticleSystem.BLENDMODE_ADD;
    drips.emitRate = 0;
    drips.startPositionFunction = (_m, pos) => {
      const list = leaking();
      const l = list[Math.floor(Math.random() * list.length)];
      if (!l) return pos.set(0, -1000, 0);
      pos.copyFrom(l.site.hole).addInPlaceFromFloats((Math.random() - 0.5) * 0.5, -0.2, (Math.random() - 0.5) * 0.5);
    };
    drips.start();

    // Splashes where the water hits the road.
    const sp = (this.splash = new ParticleSystem("leakSplash", Math.round(500 * quality.particles) + 60, scene));
    sp.particleTexture = particleTexture;
    sp.emitter = Vector3.Zero();
    sp.minSize = 0.08;
    sp.maxSize = 0.25;
    sp.minLifeTime = 0.25;
    sp.maxLifeTime = 0.6;
    sp.minEmitPower = 1.5;
    sp.maxEmitPower = 3.5;
    sp.direction1 = new Vector3(-1, 1.2, -1);
    sp.direction2 = new Vector3(1, 2.5, 1);
    sp.gravity = new Vector3(0, -GRAVITY, 0);
    sp.color1 = new Color4(0.8, 0.95, 1, 0.8);
    sp.color2 = new Color4(0.55, 0.85, 1, 0.6);
    sp.colorDead = new Color4(0.5, 0.8, 1, 0);
    sp.blendMode = ParticleSystem.BLENDMODE_ADD;
    sp.emitRate = 0;
    sp.startPositionFunction = (_m, pos) => {
      const list = leaking();
      const l = list[Math.floor(Math.random() * list.length)];
      if (!l) return pos.set(0, -1000, 0);
      pos.copyFrom(l.site.ground).addInPlaceFromFloats((Math.random() - 0.5) * 0.6, 0.05, (Math.random() - 0.5) * 0.6);
    };
    sp.start();

    // A splash where a fish lands.
    const fs = (this.fishSplash = new ParticleSystem("fishSplash", 160, scene));
    fs.particleTexture = particleTexture;
    fs.emitter = this.fishSplashPos;
    fs.minEmitBox = new Vector3(-0.4, 0, -0.4);
    fs.maxEmitBox = new Vector3(0.4, 0.1, 0.4);
    fs.minSize = 0.1;
    fs.maxSize = 0.3;
    fs.minLifeTime = 0.3;
    fs.maxLifeTime = 0.7;
    fs.minEmitPower = 2;
    fs.maxEmitPower = 4.5;
    fs.direction1 = new Vector3(-1, 1.5, -1);
    fs.direction2 = new Vector3(1, 3, 1);
    fs.gravity = new Vector3(0, -GRAVITY, 0);
    fs.color1 = new Color4(0.85, 0.97, 1, 0.9);
    fs.color2 = new Color4(0.6, 0.9, 1, 0.7);
    fs.colorDead = new Color4(0.5, 0.8, 1, 0);
    fs.blendMode = ParticleSystem.BLENDMODE_ADD;
    fs.emitRate = 0;
    fs.manualEmitCount = 0;
    fs.start();
  }

  private buildLeak(site: LeakSite, i: number): Leak {
    const scene = this.scene;
    const root = new TransformNode(`leak${i}`, scene);
    root.position.copyFrom(site.ground);
    root.rotationQuaternion = Quaternion.RotationQuaternionFromAxis(site.right, site.up, site.fwd);

    // A puddle with a ragged edge, unit radius (scaled as it grows).
    const puddle = MeshBuilder.CreateDisc(`leakPuddle${i}`, { radius: 1, tessellation: 30, updatable: true }, scene);
    puddle.rotation.x = Math.PI / 2;
    puddle.bakeCurrentTransformIntoVertices();
    const p = puddle.getVerticesData(VertexBuffer.PositionKind)!;
    for (let v = 0; v < p.length; v += 3) {
      const a = Math.atan2(p[v + 2], p[v]);
      const k = 1 + 0.14 * Math.sin(a * 3 + i * 1.7) + 0.08 * Math.sin(a * 7 + i);
      p[v] *= k * 1.15;
      p[v + 2] *= k * 0.95;
    }
    puddle.updateVerticesData(VertexBuffer.PositionKind, p);
    puddle.material = this.waterMat;
    puddle.parent = root;
    puddle.position.y = 0.04;
    puddle.isPickable = false;
    puddle.setEnabled(false);

    // The stream: two crossed sheets from the crack down to the road.
    const len = Vector3.Distance(site.hole, site.ground);
    const stream = new Mesh(`leakStream${i}`, scene);
    const a = MeshBuilder.CreatePlane("s", { width: 0.8, height: 1, sideOrientation: Mesh.DOUBLESIDE }, scene);
    const b = a.clone("s2");
    b.rotation.y = Math.PI / 2;
    const merged = Mesh.MergeMeshes([a, b], true)!;
    merged.position.y = 0.5;
    merged.bakeCurrentTransformIntoVertices();
    merged.parent = stream;
    merged.material = this.streamMat;
    merged.isPickable = false;
    stream.position.copyFrom(site.ground);
    stream.scaling.set(1, len, 1);
    stream.isPickable = false;
    stream.setEnabled(false);

    return { site, phase: "dry", left: 0, span: 0, maxRadius: 0, radius: 0, fishAt: -1, root, puddle, stream, inside: new Set() };
  }

  private startLeak(l: Leak, already = false): void {
    l.phase = "leaking";
    l.span = 13 + Math.random() * 9;
    l.left = l.span;
    l.maxRadius = 2.2 + Math.random() * 1.3;
    l.radius = already ? l.maxRadius * 0.8 : 0;
    l.fishAt = Math.random() < FISH_CHANCE ? 1.5 + Math.random() * (l.span - 4) : -1;
    if (already) l.fishAt = -1;
    l.puddle.setEnabled(true);
    l.stream.setEnabled(true);
  }

  /** Signed distance along the lap from sample `a` to sample `b` (m), wrapped to the nearest way. */
  private along(a: number, b: number): number {
    const n = this.spline.count;
    let d = (((b - a) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d * this.spline.spacing;
  }

  private dropFish(l: Leak): void {
    const f = this.fish.find((x) => x.phase === "idle");
    if (!f) return;
    const s = this.spline;
    const sample = s.samples[(l.site.k + Math.round((Math.random() - 0.5) * 4 / s.spacing) + s.count) % s.count];
    f.k = s.samples.indexOf(sample);
    const room = sample.width / 2 - 1;
    f.lat = Math.max(-room, Math.min(room, l.site.lat + (Math.random() - 0.5) * 3));
    f.ground.set(sample.pos.x + sample.right.x * f.lat, sample.pos.y + sample.right.y * f.lat, sample.pos.z + sample.right.z * f.lat);
    f.phase = "falling";
    f.t = 0;
    f.yaw = Math.random() * Math.PI * 2;
    f.mesh.position.copyFrom(l.site.hole);
    f.vel.set(0, -1, 0);
    f.spin.set(Math.random() * 4 - 2, Math.random() * 3, Math.random() * 6 - 3);
    f.mesh.scaling.setAll(1.4 + Math.random() * 0.3);
    f.mesh.visibility = 1;
    f.mesh.setEnabled(true);
  }

  /** Leaks, puddles and fish; `racing`: cars are only slowed once the race is on. */
  update(dt: number, cars: RaceCar[], racing: boolean): void {
    this.clock += dt;
    this.waves.uOffset = this.clock * 0.05;
    this.waves.vOffset = this.clock * 0.035;
    let active = 0;

    for (const l of this.leaks) {
      l.left -= dt;
      if (l.phase === "dry") {
        if (l.left <= 0) this.startLeak(l);
        continue;
      }
      if (l.phase === "leaking") {
        active++;
        const elapsed = l.span - l.left;
        // Fills quickly at first, then more slowly.
        l.radius = Math.max(l.radius, l.maxRadius * Math.min(1, 1 - Math.exp(-elapsed / 2.2)));
        if (l.fishAt >= 0 && elapsed >= l.fishAt) {
          l.fishAt = -1;
          this.dropFish(l);
        }
        // The stream flickers a little.
        l.stream.scaling.x = l.stream.scaling.z = 0.85 + 0.3 * Math.sin(this.clock * 13 + l.site.k);
        if (l.left <= 0) {
          l.phase = "draining";
          l.left = 4;
          l.stream.setEnabled(false);
        }
      } else {
        l.radius = l.maxRadius * Math.max(0, l.left / 4);
        if (l.left <= 0) {
          l.phase = "dry";
          l.left = 10 + Math.random() * 16;
          l.radius = 0;
          l.puddle.setEnabled(false);
          l.inside.clear();
        }
      }
      l.puddle.scaling.setAll(Math.max(0.01, l.radius));

      // Cars in the puddle.
      for (const c of cars) {
        if (c.finished || c.eliminated) continue;
        const wet = l.radius > MIN_RADIUS && this.touches(l.site.k, l.site.lat, l.radius, c);
        if (wet && !l.inside.has(c)) {
          l.inside.add(c);
          if (racing) {
            c.vehicle.hitWater(LEAK_SLOWDOWN);
            this.onPuddle(c);
          }
        } else if (!wet) l.inside.delete(c);
      }
    }
    this.drips.emitRate = active * 70 * this.quality.particles;
    this.splash.emitRate = active * 45 * this.quality.particles;

    for (const f of this.fish) this.updateFish(f, dt, cars, racing);
  }

  private touches(k: number, lat: number, radius: number, c: RaceCar): boolean {
    const a = this.along(k, c.state.trackIndex);
    const l = c.state.lateral - lat;
    const r = radius + c.def.body.width * 0.35;
    return a * a + l * l < r * r;
  }

  private updateFish(f: Fish, dt: number, cars: RaceCar[], racing: boolean): void {
    if (f.phase === "idle") return;
    f.t += dt;
    const m = f.mesh;
    if (f.phase === "falling") {
      f.vel.y -= GRAVITY * dt;
      m.position.addInPlace(f.vel.scale(dt));
      // Drifts towards where it will land.
      m.position.x += (f.ground.x - m.position.x) * Math.min(1, dt * 3);
      m.position.z += (f.ground.z - m.position.z) * Math.min(1, dt * 3);
      this.turn(f, f.spin.x * f.t, f.yaw + f.spin.y * f.t, f.spin.z * f.t);
      if (m.position.y <= f.ground.y + 0.2) {
        f.phase = "flopping";
        f.t = 0;
        m.position.copyFrom(f.ground);
        this.fishSplashPos.copyFrom(f.ground);
        this.fishSplash.manualEmitCount = 40;
        this.onFishLanded(f.ground);
      }
    } else if (f.phase === "flopping") {
      // On its side, jumping and twisting now and then.
      const hop = Math.max(0, Math.sin(f.t * 6.5)) ** 3 * 0.35 * (1 - f.t / (FISH_TIME * 1.3));
      m.position.set(f.ground.x, f.ground.y + 0.2 + hop, f.ground.z);
      this.turn(f, Math.sin(f.t * 13) * 0.25 * (hop + 0.15), f.yaw + Math.sin(f.t * 2.3) * 0.4, Math.PI / 2 + Math.sin(f.t * 6.5) * 0.5);
      for (const c of cars) {
        if (c.finished || c.eliminated || !this.touches(f.k, f.lat, 0.8, c)) continue;
        // Knocked flying.
        f.phase = "flying";
        f.t = 0;
        const fwd = Vector3.TransformNormal(Vector3.Forward(), c.vehicle.node.getWorldMatrix());
        const v = Math.max(6, c.vehicle.absSpeed * 0.6);
        f.vel.set(fwd.x * v + (Math.random() - 0.5) * 6, 5 + Math.random() * 4, fwd.z * v + (Math.random() - 0.5) * 6);
        f.spin.set(Math.random() * 14 - 7, Math.random() * 14 - 7, Math.random() * 14 - 7);
        if (racing) {
          c.vehicle.hitWater(FISH_SLOWDOWN);
          this.onFish(c);
        }
        break;
      }
      if (f.phase === "flopping" && f.t >= FISH_TIME) {
        // Flops off the road.
        f.phase = "flying";
        f.t = 0;
        f.vel.set((Math.random() - 0.5) * 3, 4, (Math.random() - 0.5) * 3);
        f.spin.set(4, 2, 8);
      }
    } else {
      f.vel.y -= GRAVITY * dt;
      m.position.addInPlace(f.vel.scale(dt));
      this.turn(f, f.spin.x * f.t, f.yaw + f.spin.y * f.t, Math.PI / 2 + f.spin.z * f.t);
      m.visibility = Math.max(0, 1 - f.t / 1.2);
      if (f.t >= 1.2) {
        f.phase = "idle";
        m.setEnabled(false);
      }
    }
  }

  private turn(f: Fish, pitch: number, yaw: number, roll: number): void {
    Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, this.tmpQ);
    f.mesh.rotationQuaternion!.copyFrom(this.tmpQ);
  }

  /** Is this car in a leak puddle right now (for the spray)? */
  inPuddle(car: RaceCar): boolean {
    return this.leaks.some((l) => l.inside.has(car));
  }

  dispose(): void {
    this.drips.dispose();
    this.splash.dispose();
    this.fishSplash.dispose();
    for (const l of this.leaks) {
      l.root.dispose(false, false);
      l.stream.dispose(false, false);
    }
    for (const f of this.fish) f.mesh.dispose();
    this.waterMat.dispose();
    this.streamMat.dispose();
    this.streamTex.dispose();
    this.fishMat.dispose();
    this.waves.dispose();
  }
}
