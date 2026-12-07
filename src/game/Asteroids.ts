import { Color3, Color4, DynamicTexture, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, ShaderMaterial, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { createFireMaterial } from "./Hazards";
import { fireRing } from "./Weapons";
import type { RaceCar } from "./RaceSession";

/**
 * Space: asteroids fall on the road. An orange ring marks the spot while the
 * rock comes down in flames; a car under it when it hits loses a big share
 * of its speed, and the burning crater it leaves for a few seconds slows
 * down every car that drives through it.
 */

/** Share of the speed lost to a direct hit */
export const ASTEROID_HIT_SLOWDOWN = 0.4;
/** Share of the speed lost driving through a burning crater */
export const CRATER_SLOWDOWN = 0.22;
/** Seconds from the warning ring appearing to the rock hitting the road */
export const ASTEROID_FALL_TIME = 1.9;
const FALL_FROM = 140;
const BURN_TIME = 5.5;
const FADE_TIME = 1.5;
const ROCKS = 6;

type Phase = "idle" | "falling" | "burning" | "fading";

interface Drop {
  phase: Phase;
  t: number;
  k: number;
  lat: number;
  radius: number;
  root: TransformNode;
  rock: Mesh;
  rockPos: Vector3;
  /** Where the rock comes from (relative to the impact point) */
  from: Vector3;
  trail: ParticleSystem;
  smoke: ParticleSystem;
  marker: Mesh;
  crater: Mesh;
  flames: Mesh;
  /** Cars already slowed by this crater */
  hit: Set<RaceCar>;
}

export class Asteroids {
  /** A car was slowed: `direct` = the rock hit it, otherwise it drove through the crater */
  onHit: (car: RaceCar, direct: boolean) => void = () => undefined;
  /** A rock hit the road at this point */
  onImpact: (point: Vector3) => void = () => undefined;
  private readonly drops: Drop[] = [];
  private readonly rockMat: PBRMaterial;
  private readonly markerMat: StandardMaterial;
  private readonly markerTex: DynamicTexture;
  private readonly craterMat: StandardMaterial;
  private readonly craterTex: DynamicTexture;
  private readonly fireMat: ShaderMaterial;
  private readonly blast: ParticleSystem;
  private readonly blastPos = new Vector3();
  private clock = 0;
  private next = 5;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    private readonly quality: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    const rock = (this.rockMat = new PBRMaterial("asteroidRock", scene));
    rock.albedoColor = new Color3(0.3, 0.26, 0.23);
    rock.emissiveColor = new Color3(0.55, 0.16, 0.03);
    rock.metallic = 0;
    rock.roughness = 0.9;

    const S = 128;
    const tex = (this.markerTex = new DynamicTexture("asteroidMarkerTex", { width: S, height: S }, scene, false));
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(255,150,30,0.2)");
    g.addColorStop(0.7, "rgba(255,150,30,0.3)");
    g.addColorStop(0.85, "rgba(255,200,60,1)");
    g.addColorStop(1, "rgba(255,90,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    // A cross-hair.
    ctx.strokeStyle = "rgba(255,220,120,0.8)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(S / 2, 18);
    ctx.lineTo(S / 2, S - 18);
    ctx.moveTo(18, S / 2);
    ctx.lineTo(S - 18, S / 2);
    ctx.stroke();
    tex.hasAlpha = true;
    tex.update();
    const mm = (this.markerMat = new StandardMaterial("asteroidMarker", scene));
    mm.disableLighting = true;
    mm.emissiveTexture = tex;
    mm.opacityTexture = tex;
    mm.backFaceCulling = false;
    mm.zOffset = -4;
    mm.disableDepthWrite = true;

    // The crater: scorched black with glowing cracks.
    const ct = (this.craterTex = new DynamicTexture("asteroidCraterTex", { width: S, height: S }, scene, false));
    const c2 = ct.getContext() as unknown as CanvasRenderingContext2D;
    const g2 = c2.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g2.addColorStop(0, "rgba(255,120,20,1)");
    g2.addColorStop(0.25, "rgba(60,20,8,1)");
    g2.addColorStop(0.75, "rgba(20,14,12,0.95)");
    g2.addColorStop(1, "rgba(20,14,12,0)");
    c2.fillStyle = g2;
    c2.fillRect(0, 0, S, S);
    c2.strokeStyle = "rgba(255,140,30,0.9)";
    c2.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + i;
      c2.beginPath();
      c2.moveTo(S / 2, S / 2);
      let x = S / 2;
      let y = S / 2;
      for (let j = 0; j < 4; j++) {
        x += Math.cos(a + Math.sin(i * 7 + j) * 0.6) * 12;
        y += Math.sin(a + Math.sin(i * 7 + j) * 0.6) * 12;
        c2.lineTo(x, y);
      }
      c2.stroke();
    }
    ct.hasAlpha = true;
    ct.update();
    const cm = (this.craterMat = new StandardMaterial("asteroidCrater", scene));
    cm.disableLighting = true;
    cm.diffuseTexture = ct;
    cm.emissiveTexture = ct;
    cm.opacityTexture = ct;
    cm.backFaceCulling = false;
    cm.zOffset = -3;

    this.fireMat = createFireMaterial(scene, quality.tier, "asteroidFire");
    for (let i = 0; i < ROCKS; i++) this.drops.push(this.buildDrop(i));

    const b = (this.blast = new ParticleSystem("asteroidBlast", Math.round(600 * quality.particles) + 100, scene));
    b.particleTexture = particleTexture;
    b.emitter = this.blastPos;
    b.minEmitBox = new Vector3(-1, 0, -1);
    b.maxEmitBox = new Vector3(1, 0.5, 1);
    b.minSize = 0.4;
    b.maxSize = 1.6;
    b.minLifeTime = 0.6;
    b.maxLifeTime = 1.6;
    b.minEmitPower = 6;
    b.maxEmitPower = 16;
    b.direction1 = new Vector3(-1.4, 0.6, -1.4);
    b.direction2 = new Vector3(1.4, 2.4, 1.4);
    b.gravity = new Vector3(0, -6, 0);
    b.color1 = new Color4(1, 0.8, 0.35, 1);
    b.color2 = new Color4(1, 0.4, 0.1, 1);
    b.colorDead = new Color4(0.3, 0.25, 0.25, 0);
    b.blendMode = ParticleSystem.BLENDMODE_ADD;
    b.emitRate = 0;
    b.manualEmitCount = 0;
    b.start();
  }

  private buildDrop(i: number): Drop {
    const scene = this.scene;
    const root = new TransformNode(`asteroidDrop${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.setEnabled(false);

    const rock = MeshBuilder.CreateIcoSphere(`asteroid${i}`, { radius: 1.6, subdivisions: 2, updatable: true }, scene);
    const p = rock.getVerticesData(VertexBuffer.PositionKind)!;
    for (let v = 0; v < p.length; v += 3) {
      const k = 0.75 + 0.45 * Math.abs(Math.sin(p[v] * 3.3 + i) * Math.cos(p[v + 2] * 2.9 - p[v + 1] * 1.7));
      p[v] *= k;
      p[v + 1] *= k;
      p[v + 2] *= k;
    }
    rock.updateVerticesData(VertexBuffer.PositionKind, p);
    rock.convertToFlatShadedMesh();
    rock.material = this.rockMat;
    rock.isPickable = false;
    rock.setEnabled(false);
    rock.rotationQuaternion = new Quaternion();

    const trail = new ParticleSystem(`asteroidTrail${i}`, Math.round(320 * this.quality.particles) + 50, scene);
    trail.particleTexture = this.particleTexture;
    trail.emitter = rock.position;
    trail.minEmitBox = new Vector3(-0.8, -0.8, -0.8);
    trail.maxEmitBox = new Vector3(0.8, 0.8, 0.8);
    trail.minSize = 1;
    trail.maxSize = 2.6;
    trail.minLifeTime = 0.25;
    trail.maxLifeTime = 0.7;
    trail.minEmitPower = 0.2;
    trail.maxEmitPower = 1;
    trail.color1 = new Color4(1, 0.75, 0.3, 1);
    trail.color2 = new Color4(1, 0.35, 0.08, 0.9);
    trail.colorDead = new Color4(0.2, 0.05, 0.02, 0);
    trail.blendMode = ParticleSystem.BLENDMODE_ADD;
    trail.emitRate = 0;
    trail.start();

    const smoke = new ParticleSystem(`asteroidSmoke${i}`, Math.round(160 * this.quality.particles) + 30, scene);
    smoke.particleTexture = this.particleTexture;
    smoke.emitter = rock.position;
    smoke.minSize = 1.5;
    smoke.maxSize = 3.5;
    smoke.minLifeTime = 1;
    smoke.maxLifeTime = 2;
    smoke.minEmitPower = 0.1;
    smoke.maxEmitPower = 0.6;
    smoke.color1 = new Color4(0.35, 0.3, 0.3, 0.55);
    smoke.color2 = new Color4(0.2, 0.18, 0.18, 0.45);
    smoke.colorDead = new Color4(0.1, 0.1, 0.1, 0);
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.emitRate = 0;
    smoke.start();

    const marker = MeshBuilder.CreateDisc(`asteroidMarker${i}`, { radius: 1, tessellation: 32 }, scene);
    marker.rotation.x = Math.PI / 2;
    marker.bakeCurrentTransformIntoVertices();
    marker.material = this.markerMat;
    marker.parent = root;
    marker.position.y = 0.08;
    marker.isPickable = false;

    const crater = MeshBuilder.CreateDisc(`asteroidCrater${i}`, { radius: 1, tessellation: 28 }, scene);
    crater.rotation.x = Math.PI / 2;
    crater.bakeCurrentTransformIntoVertices();
    crater.material = this.craterMat;
    crater.parent = root;
    crater.position.y = 0.05;
    crater.isPickable = false;

    const flames = fireRing(scene, this.fireMat, 0.8, 0.8, 1.4, 0, i * 2.3);
    flames.parent = root;
    flames.isPickable = false;
    return { phase: "idle", t: 0, k: 0, lat: 0, radius: 3, root, rock, rockPos: rock.position, from: new Vector3(), trail, smoke, marker, crater, flames, hit: new Set() };
  }

  /** Signed distance along the lap from sample `a` to sample `b` (m), wrapped to the nearest way. */
  private along(a: number, b: number): number {
    const n = this.spline.count;
    let d = (((b - a) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d * this.spline.spacing;
  }

  /** Starts a rock that lands ahead of `car`, about when it gets there (a bit earlier, so it can steer round). */
  private launch(car: RaceCar, cars: RaceCar[]): void {
    const d = this.drops.find((x) => x.phase === "idle");
    if (!d) return;
    const sp = this.spline;
    const speed = Math.max(12, car.vehicle.absSpeed);
    const lead = Math.max(40, Math.min(180, speed * (ASTEROID_FALL_TIME + 0.4 + Math.random() * 1.5)));
    const k = (car.state.trackIndex + Math.round(lead / sp.spacing)) % sp.count;
    // Only on the race route, away from the start and the finish.
    if (!sp.inRace(k, 40)) return;
    const s = sp.samples[k];
    const radius = 2.6 + Math.random() * 1.2;
    const room = s.width / 2 - radius * 0.5;
    const lat = Math.random() < 0.55 ? Math.max(-room, Math.min(room, car.state.lateral + (Math.random() - 0.5) * 3)) : (Math.random() * 2 - 1) * room;
    if (this.drops.some((o) => o.phase !== "idle" && Math.abs(this.along(o.k, k)) < 16)) return;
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
    d.marker.scaling.setAll(radius * 0.25);
    d.crater.setEnabled(false);
    d.flames.setEnabled(false);
    // In from high up, at a slant from one side.
    const side = Math.random() < 0.5 ? -1 : 1;
    d.from.copyFrom(up.scale(FALL_FROM)).addInPlace(right.scale(side * (30 + Math.random() * 40))).addInPlace(fwd.scale(20 + Math.random() * 40));
    d.rock.setEnabled(true);
    d.rock.scaling.setAll(0.8 + radius * 0.25);
    d.rockPos.copyFrom(d.root.position).addInPlace(d.from);
    d.trail.emitRate = 180 * this.quality.particles + 20;
    d.smoke.emitRate = 40 * this.quality.particles + 8;
  }

  private slow(car: RaceCar, fraction: number, direct: boolean): void {
    car.vehicle.hitWater(fraction);
    this.onHit(car, direct);
  }

  /** `racing`: rocks only fall once the race is on. `target` gets most of them. */
  update(dt: number, cars: RaceCar[], target: RaceCar, racing: boolean): void {
    this.clock += dt;
    this.fireMat.setFloat("time", this.clock);
    if (racing) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 2.4 + Math.random() * 3.2;
        const others = cars.filter((c) => c !== target);
        const who = Math.random() < 0.65 || !others.length ? target : others[Math.floor(Math.random() * others.length)];
        if (!who.finished && !who.eliminated) this.launch(who, cars);
      }
    }
    for (const d of this.drops) {
      if (d.phase === "idle") continue;
      d.t += dt;
      if (d.phase === "falling") {
        const e = Math.min(1, d.t / ASTEROID_FALL_TIME);
        const f = 1 - e * e;
        d.rockPos.copyFrom(d.root.position).addInPlace(d.from.scale(f));
        d.rock.rotationQuaternion!.multiplyInPlace(Quaternion.RotationYawPitchRoll(dt * 2.1, dt * 1.3, dt * 0.7));
        d.marker.scaling.setAll(d.radius * (0.3 + 0.7 * e));
        d.marker.visibility = 0.55 + 0.45 * Math.sin(d.t * (8 + e * 20));
        if (e >= 1) {
          d.phase = "burning";
          d.t = 0;
          d.rock.setEnabled(false);
          d.trail.emitRate = 0;
          d.smoke.emitRate = 0;
          d.marker.setEnabled(false);
          d.crater.setEnabled(true);
          d.crater.scaling.setAll(d.radius);
          d.crater.visibility = 1;
          d.flames.setEnabled(true);
          d.flames.scaling.set(d.radius * 0.9, 1, d.radius * 0.9);
          this.blastPos.copyFrom(d.root.position);
          this.blast.manualEmitCount = Math.round(160 * this.quality.particles) + 30;
          this.onImpact(d.root.position);
          // Cars right under it take the hit.
          for (const c of cars) {
            if (c.finished || c.eliminated) continue;
            const a = this.along(d.k, c.state.trackIndex);
            const l = c.state.lateral - d.lat;
            const r = d.radius + c.def.body.width * 0.5 + 0.8;
            if (a * a + l * l < r * r) {
              d.hit.add(c);
              this.slow(c, ASTEROID_HIT_SLOWDOWN, true);
            }
          }
        }
      } else if (d.phase === "burning") {
        for (const c of cars) {
          if (c.finished || c.eliminated || d.hit.has(c)) continue;
          const a = this.along(d.k, c.state.trackIndex);
          const l = c.state.lateral - d.lat;
          const r = d.radius * 0.85 + c.def.body.width * 0.35;
          if (a * a + l * l < r * r) {
            d.hit.add(c);
            this.slow(c, CRATER_SLOWDOWN, false);
          }
        }
        if (d.t >= BURN_TIME) {
          d.phase = "fading";
          d.t = 0;
          d.flames.setEnabled(false);
        }
      } else {
        const e = Math.min(1, d.t / FADE_TIME);
        d.crater.visibility = 1 - e;
        if (e >= 1) {
          d.phase = "idle";
          d.root.setEnabled(false);
        }
      }
    }
  }

  dispose(): void {
    for (const d of this.drops) {
      d.trail.dispose();
      d.smoke.dispose();
      d.rock.dispose();
      d.root.dispose(false, false);
    }
    this.blast.dispose();
    this.rockMat.dispose();
    this.markerMat.dispose();
    this.markerTex.dispose();
    this.craterMat.dispose();
    this.craterTex.dispose();
    this.fireMat.dispose();
  }
}
