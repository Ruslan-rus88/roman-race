import { Color3, Color4, DynamicTexture, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, StandardMaterial, Texture, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import type { RaceCar } from "./RaceSession";

/**
 * Pyramids: rocks fall on the road. A growing shadow with an amber ring
 * marks the spot while a boulder tumbles down in a trail of dust. A car
 * under it when it lands loses a big share of its speed. The boulder then
 * lies on the road for a few seconds: a car that runs into it is bounced
 * up and aside and slowed down. Then it sinks into the sand.
 */

/** Share of the speed lost when a falling rock lands on the car */
export const ROCK_HIT_SLOWDOWN = 0.45;
/** Share of the speed lost running into a boulder on the road */
export const BOULDER_SLOWDOWN = 0.35;
/** Seconds from the warning shadow appearing to the rock hitting the road */
export const ROCK_FALL_TIME = 1.8;
/** Seconds a boulder lies on the road */
export const BOULDER_TIME = 8;
const SINK_TIME = 1.2;
const FALL_FROM = 120;
const ROCKS = 6;

type Phase = "idle" | "falling" | "lying" | "sinking";

interface Drop {
  phase: Phase;
  t: number;
  k: number;
  lat: number;
  /** Boulder radius (m) */
  radius: number;
  root: TransformNode;
  rock: Mesh;
  /** Where the rock comes from (relative to the landing point) */
  from: Vector3;
  spin: Quaternion;
  trail: ParticleSystem;
  marker: Mesh;
  debris: Mesh;
  /** Cars already slowed by this rock */
  hit: Set<RaceCar>;
}

export type RockHit = "direct" | "boulder";

export class FallingRocks {
  /** A car was slowed: hit by a falling rock, or ran into a boulder */
  onHit: (car: RaceCar, how: RockHit) => void = () => undefined;
  /** A rock hit the road at this point */
  onImpact: (point: Vector3) => void = () => undefined;
  private readonly drops: Drop[] = [];
  private readonly rockMat: PBRMaterial;
  private readonly markerMat: StandardMaterial;
  private readonly markerTex: DynamicTexture;
  private readonly debrisMat: StandardMaterial;
  private readonly debrisTex: DynamicTexture;
  private readonly dust: ParticleSystem;
  private readonly dustPos = new Vector3();
  private next = 5;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    private readonly quality: QualityPreset,
    private readonly particleTexture: Texture,
  ) {
    const rock = (this.rockMat = new PBRMaterial("fallingRock", scene));
    rock.albedoColor = Color3.White();
    rock.metallic = 0;
    rock.roughness = 0.95;
    const tm = scene.getMaterialByName("terrainMat") as PBRMaterial | null;
    if (tm?.bumpTexture) rock.bumpTexture = tm.bumpTexture;

    // The warning: a dark shadow inside an amber ring.
    const S = 128;
    const tex = (this.markerTex = new DynamicTexture("rockMarkerTex", { width: S, height: S }, scene, false));
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(40,22,8,0.75)");
    g.addColorStop(0.6, "rgba(40,22,8,0.5)");
    g.addColorStop(0.8, "rgba(255,170,40,0.95)");
    g.addColorStop(0.9, "rgba(255,120,20,0.8)");
    g.addColorStop(1, "rgba(255,120,20,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    tex.hasAlpha = true;
    tex.update();
    const mm = (this.markerMat = new StandardMaterial("rockMarker", scene));
    mm.disableLighting = true;
    mm.diffuseTexture = tex;
    mm.emissiveTexture = tex;
    mm.opacityTexture = tex;
    mm.backFaceCulling = false;
    mm.zOffset = -4;
    mm.disableDepthWrite = true;

    // Where it landed: cracked asphalt and broken stone.
    const dt = (this.debrisTex = new DynamicTexture("rockDebrisTex", { width: S, height: S }, scene, false));
    const c2 = dt.getContext() as unknown as CanvasRenderingContext2D;
    c2.clearRect(0, 0, S, S);
    const g2 = c2.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g2.addColorStop(0, "rgba(170,130,80,0.9)");
    g2.addColorStop(0.55, "rgba(150,115,70,0.6)");
    g2.addColorStop(1, "rgba(150,115,70,0)");
    c2.fillStyle = g2;
    c2.fillRect(0, 0, S, S);
    c2.strokeStyle = "rgba(25,20,15,0.85)";
    c2.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + i * 0.7;
      c2.beginPath();
      let x = S / 2;
      let y = S / 2;
      c2.moveTo(x, y);
      for (let j = 0; j < 5; j++) {
        x += Math.cos(a + Math.sin(i * 5 + j) * 0.7) * 11;
        y += Math.sin(a + Math.sin(i * 5 + j) * 0.7) * 11;
        c2.lineTo(x, y);
      }
      c2.stroke();
    }
    for (let i = 0; i < 40; i++) {
      const a = (i * 2.4) % (Math.PI * 2);
      const r = 12 + ((i * 37) % 44);
      c2.fillStyle = i % 3 ? "rgba(190,150,95,0.95)" : "rgba(120,90,55,0.95)";
      c2.fillRect(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, 3 + (i % 4), 2 + (i % 3));
    }
    dt.hasAlpha = true;
    dt.update();
    const dm = (this.debrisMat = new StandardMaterial("rockDebris", scene));
    dm.diffuseTexture = dt;
    dm.opacityTexture = dt;
    dm.specularColor = Color3.Black();
    dm.backFaceCulling = false;
    dm.zOffset = -3;

    for (let i = 0; i < ROCKS; i++) this.drops.push(this.buildDrop(i));

    // Dust and stone thrown up where a rock lands.
    const d = (this.dust = new ParticleSystem("rockDust", Math.round(500 * quality.particles) + 80, scene));
    d.particleTexture = particleTexture;
    d.emitter = this.dustPos;
    d.minEmitBox = new Vector3(-1.5, 0, -1.5);
    d.maxEmitBox = new Vector3(1.5, 0.6, 1.5);
    d.minSize = 1;
    d.maxSize = 3.2;
    d.minLifeTime = 0.8;
    d.maxLifeTime = 2;
    d.minEmitPower = 3;
    d.maxEmitPower = 9;
    d.direction1 = new Vector3(-1.4, 0.4, -1.4);
    d.direction2 = new Vector3(1.4, 1.6, 1.4);
    d.gravity = new Vector3(0, -2.5, 0);
    d.color1 = new Color4(0.86, 0.72, 0.5, 0.8);
    d.color2 = new Color4(0.74, 0.6, 0.42, 0.65);
    d.colorDead = new Color4(0.8, 0.7, 0.55, 0);
    d.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    d.emitRate = 0;
    d.manualEmitCount = 0;
    d.start();
  }

  private buildDrop(i: number): Drop {
    const scene = this.scene;
    const root = new TransformNode(`rockDrop${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.setEnabled(false);

    // A lumpy sandstone boulder, unit radius, darker in the cracks.
    const rock = MeshBuilder.CreateIcoSphere(`fallingRock${i}`, { radius: 1, subdivisions: 2, updatable: true }, scene);
    const p = rock.getVerticesData(VertexBuffer.PositionKind)!;
    for (let v = 0; v < p.length; v += 3) {
      const k = 0.78 + 0.38 * Math.abs(Math.sin(p[v] * 3.1 + i * 1.3) * Math.cos(p[v + 2] * 2.7 - p[v + 1] * 1.9));
      p[v] *= k * 1.15;
      p[v + 1] *= k * 0.9;
      p[v + 2] *= k;
    }
    rock.updateVerticesData(VertexBuffer.PositionKind, p);
    rock.convertToFlatShadedMesh();
    const q = rock.getVerticesData(VertexBuffer.PositionKind)!;
    const rgba = new Float32Array((q.length / 3) * 4);
    for (let v = 0; v < q.length / 3; v++) {
      const len = Math.hypot(q[v * 3], q[v * 3 + 1], q[v * 3 + 2]);
      const shade = 0.6 + 0.4 * Math.min(1, (len - 0.7) / 0.5);
      rgba.set([0.74 * shade, 0.58 * shade, 0.38 * shade, 1], v * 4);
    }
    rock.setVerticesData(VertexBuffer.ColorKind, rgba);
    rock.material = this.rockMat;
    rock.isPickable = false;
    rock.setEnabled(false);
    rock.rotationQuaternion = new Quaternion();

    const trail = new ParticleSystem(`rockTrail${i}`, Math.round(220 * this.quality.particles) + 40, scene);
    trail.particleTexture = this.particleTexture;
    trail.emitter = rock.position;
    trail.minEmitBox = new Vector3(-0.8, -0.8, -0.8);
    trail.maxEmitBox = new Vector3(0.8, 0.8, 0.8);
    trail.minSize = 0.8;
    trail.maxSize = 2.2;
    trail.minLifeTime = 0.4;
    trail.maxLifeTime = 1.1;
    trail.minEmitPower = 0.2;
    trail.maxEmitPower = 1;
    trail.color1 = new Color4(0.88, 0.75, 0.55, 0.7);
    trail.color2 = new Color4(0.75, 0.62, 0.45, 0.55);
    trail.colorDead = new Color4(0.8, 0.7, 0.55, 0);
    trail.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    trail.emitRate = 0;
    trail.start();

    const marker = MeshBuilder.CreateDisc(`rockMarker${i}`, { radius: 1, tessellation: 32 }, scene);
    marker.rotation.x = Math.PI / 2;
    marker.bakeCurrentTransformIntoVertices();
    marker.material = this.markerMat;
    marker.parent = root;
    marker.position.y = 0.08;
    marker.isPickable = false;

    const debris = MeshBuilder.CreateDisc(`rockDebris${i}`, { radius: 1, tessellation: 24 }, scene);
    debris.rotation.x = Math.PI / 2;
    debris.bakeCurrentTransformIntoVertices();
    debris.material = this.debrisMat;
    debris.parent = root;
    debris.position.y = 0.05;
    debris.isPickable = false;
    return { phase: "idle", t: 0, k: 0, lat: 0, radius: 1.4, root, rock, from: new Vector3(), spin: new Quaternion(), trail, marker, debris, hit: new Set() };
  }

  /** Signed distance along the lap from sample `a` to sample `b` (m), wrapped to the nearest way. */
  private along(a: number, b: number): number {
    const n = this.spline.count;
    let d = (((b - a) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d * this.spline.spacing;
  }

  /** Starts a rock that lands on the road ahead of `car`, a little before it gets there. */
  launch(car: RaceCar, cars: RaceCar[]): void {
    const d = this.drops.find((x) => x.phase === "idle");
    if (!d) return;
    const sp = this.spline;
    const speed = Math.max(12, car.vehicle.absSpeed);
    const lead = Math.max(45, Math.min(180, speed * (ROCK_FALL_TIME + 0.6 + Math.random() * 1.5)));
    const k = (car.state.trackIndex + Math.round(lead / sp.spacing)) % sp.count;
    if (!sp.inRace(k, 60)) return;
    const s = sp.samples[k];
    const radius = 1.1 + Math.random() * 0.7;
    const room = s.width / 2 - radius - 0.5;
    const lat = Math.random() < 0.5 ? Math.max(-room, Math.min(room, car.state.lateral + (Math.random() - 0.5) * 4)) : (Math.random() * 2 - 1) * room;
    if (this.drops.some((o) => o.phase !== "idle" && Math.abs(this.along(o.k, k)) < 20)) return;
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
    d.marker.scaling.setAll(radius * 0.5);
    d.marker.visibility = 1;
    d.debris.setEnabled(false);
    // Down from high up, at a slant from one side of the road.
    const side = Math.random() < 0.5 ? -1 : 1;
    d.from.copyFrom(up.scale(FALL_FROM)).addInPlace(right.scale(side * (25 + Math.random() * 35))).addInPlace(fwd.scale(10 + Math.random() * 40));
    d.rock.setEnabled(true);
    d.rock.scaling.setAll(radius);
    d.rock.position.copyFrom(d.root.position).addInPlace(d.from);
    Quaternion.RotationYawPitchRollToRef(Math.random() * 6, Math.random() * 6, Math.random() * 6, d.rock.rotationQuaternion!);
    d.trail.emitRate = 110 * this.quality.particles + 20;
  }

  /** Slows a car and, running into a boulder, throws it up and away from the rock. */
  private strike(car: RaceCar, d: Drop, how: RockHit): void {
    d.hit.add(car);
    const v = car.vehicle;
    v.hitWater(how === "direct" ? ROCK_HIT_SLOWDOWN : BOULDER_SLOWDOWN);
    if (!car.remote && v.absSpeed > 4) {
      const s = this.spline.sample(d.k);
      const away = Math.sign(car.state.lateral - d.lat) || (Math.random() < 0.5 ? -1 : 1);
      const out = new Vector3(s.right.x, 0, s.right.z).normalize().scaleInPlace(away * Math.min(4, 1 + v.absSpeed * 0.06));
      const up = how === "direct" ? 1.5 : Math.min(5, 2 + v.absSpeed * 0.06);
      v.kick(out.addInPlace(new Vector3(0, up, 0)), new Vector3((Math.random() - 0.5) * 1.5, away * 0.8, (Math.random() - 0.5) * 1.5));
    }
    this.onHit(car, how);
  }

  /** `racing`: rocks only fall once the race is on. `target` gets most of them. */
  update(dt: number, cars: RaceCar[], target: RaceCar, racing: boolean): void {
    if (racing) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 2.8 + Math.random() * 3.4;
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
        const e = Math.min(1, d.t / ROCK_FALL_TIME);
        const f = 1 - e * e;
        d.rock.position.copyFrom(d.root.position).addInPlace(d.from.scale(f));
        d.rock.position.y += d.radius * 0.6;
        Quaternion.RotationYawPitchRollToRef(dt * 1.7, dt * 3.4, dt * 0.8, d.spin);
        d.rock.rotationQuaternion!.multiplyInPlace(d.spin);
        d.marker.scaling.setAll(d.radius * (0.6 + 0.9 * e));
        d.marker.visibility = 0.6 + 0.4 * Math.sin(d.t * (8 + e * 18));
        if (e >= 1) {
          d.phase = "lying";
          d.t = 0;
          d.trail.emitRate = 0;
          d.marker.setEnabled(false);
          d.debris.setEnabled(true);
          d.debris.scaling.setAll(d.radius * 2.2);
          d.debris.visibility = 1;
          this.dustPos.copyFrom(d.root.position);
          this.dust.manualEmitCount = Math.round(120 * this.quality.particles) + 30;
          this.onImpact(d.root.position);
          for (const c of cars) {
            if (c.finished || c.eliminated) continue;
            if (touching(d, c, d.radius + c.def.body.width * 0.5 + 0.6)) this.strike(c, d, "direct");
          }
        }
      } else if (d.phase === "lying") {
        // Settles with a little bounce, half sunk into the road.
        const bounce = Math.max(0, Math.sin(Math.min(1, d.t / 0.35) * Math.PI)) * 0.5 * Math.max(0, 1 - d.t * 2);
        d.rock.position.copyFrom(d.root.position);
        d.rock.position.y += d.radius * 0.55 + bounce;
        for (const c of cars) {
          if (c.finished || c.eliminated || d.hit.has(c)) continue;
          if (touching(d, c, d.radius * 0.9 + c.def.body.width * 0.4)) this.strike(c, d, "boulder");
        }
        if (d.t >= BOULDER_TIME) {
          d.phase = "sinking";
          d.t = 0;
        }
      } else {
        const e = Math.min(1, d.t / SINK_TIME);
        d.rock.position.copyFrom(d.root.position);
        d.rock.position.y += d.radius * (0.55 - 1.7 * e);
        d.debris.visibility = 1 - e;
        if (e >= 1) {
          d.phase = "idle";
          d.rock.setEnabled(false);
          d.root.setEnabled(false);
        }
      }
    }
  }

  dispose(): void {
    for (const d of this.drops) {
      d.trail.dispose();
      d.rock.dispose();
      d.root.dispose(false, false);
    }
    this.dust.dispose();
    this.rockMat.dispose();
    this.markerMat.dispose();
    this.markerTex.dispose();
    this.debrisMat.dispose();
    this.debrisTex.dispose();
  }
}
