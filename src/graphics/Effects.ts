import { Color3, Color4, Mesh, ParticleSystem, PBRMaterial, Scene, Texture, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import type { Vehicle } from "../physics/Vehicle";
import { SURFACES } from "../physics/Surfaces";
import type { QualityPreset } from "./Quality";
import { particleTexture } from "./Textures";

/**
 * Skid marks: one mesh holding a ring buffer of quads. Each wheel extends its
 * own trail while it slides on a surface that leaves marks.
 */
export class SkidMarks {
  private readonly mesh: Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private next = 0;
  private dirty = false;
  private readonly last = new Map<string, { l: Vector3; r: Vector3 } | null>();

  constructor(
    scene: Scene,
    private readonly capacity: number,
  ) {
    this.positions = new Float32Array(capacity * 4 * 3);
    this.colors = new Float32Array(capacity * 4 * 4);
    const indices = new Uint32Array(capacity * 6);
    for (let q = 0; q < capacity; q++) {
      const v = q * 4;
      indices.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], q * 6);
    }
    this.mesh = new Mesh("skidmarks", scene);
    const vd = new VertexData();
    vd.positions = this.positions;
    vd.colors = this.colors;
    vd.indices = indices;
    vd.normals = new Float32Array(capacity * 4 * 3).map((_, i) => (i % 3 === 1 ? 1 : 0));
    vd.applyToMesh(this.mesh, true);
    this.mesh.hasVertexAlpha = true;
    const mat = new PBRMaterial("skidMat", scene);
    mat.albedoColor = new Color3(0.02, 0.02, 0.02);
    mat.metallic = 0;
    mat.roughness = 0.9;
    mat.alpha = 0.99;
    mat.zOffset = -4;
    mat.backFaceCulling = false;
    this.mesh.material = mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
  }

  /** Adds a segment for a wheel. `key` identifies the wheel. */
  add(key: string, center: Vector3, side: Vector3, normal: Vector3, width: number, intensity: number): void {
    const half = side.scale(width / 2);
    const lift = normal.scale(0.02);
    const l = center.subtract(half).addInPlace(lift);
    const r = center.add(half).addInPlace(lift);
    const prev = this.last.get(key);
    this.last.set(key, { l, r });
    if (!prev || Vector3.DistanceSquared(prev.l, l) > 4) return;
    if (Vector3.DistanceSquared(prev.l, l) < 0.04) {
      this.last.set(key, prev);
      return;
    }
    const q = this.next;
    this.next = (this.next + 1) % this.capacity;
    const p = this.positions;
    const o = q * 12;
    p[o] = prev.l.x; p[o + 1] = prev.l.y; p[o + 2] = prev.l.z;
    p[o + 3] = prev.r.x; p[o + 4] = prev.r.y; p[o + 5] = prev.r.z;
    p[o + 6] = l.x; p[o + 7] = l.y; p[o + 8] = l.z;
    p[o + 9] = r.x; p[o + 10] = r.y; p[o + 11] = r.z;
    const a = Math.min(0.85, intensity);
    for (let k = 0; k < 4; k++) {
      const c = q * 16 + k * 4;
      this.colors[c] = 1;
      this.colors[c + 1] = 1;
      this.colors[c + 2] = 1;
      this.colors[c + 3] = a;
    }
    this.dirty = true;
  }

  /** Breaks the trail of a wheel (it stopped sliding). */
  lift(key: string): void {
    this.last.set(key, null);
  }

  flush(): void {
    if (!this.dirty) return;
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, this.positions, false, false);
    this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.colors, false, false);
    this.dirty = false;
  }

  clear(): void {
    this.positions.fill(0);
    this.colors.fill(0);
    this.last.clear();
    this.dirty = true;
    this.flush();
  }

  dispose(): void {
    this.mesh.dispose();
  }
}

/** Tire smoke / dust behind one car. */
export class CarParticles {
  private readonly systems: ParticleSystem[] = [];

  constructor(
    scene: Scene,
    texture: Texture,
    private readonly quality: QualityPreset,
    wheelsTracked: number[],
  ) {
    for (const _ of wheelsTracked) {
      const ps = new ParticleSystem("smoke", Math.round(260 * quality.particles), scene);
      ps.particleTexture = texture;
      ps.emitter = new Vector3();
      ps.minEmitBox = new Vector3(-0.15, 0, -0.15);
      ps.maxEmitBox = new Vector3(0.15, 0.1, 0.15);
      ps.minSize = 0.5;
      ps.maxSize = 1.4;
      ps.minLifeTime = 0.8;
      ps.maxLifeTime = 2.2;
      ps.minEmitPower = 0.3;
      ps.maxEmitPower = 1.4;
      ps.direction1 = new Vector3(-0.6, 0.6, -0.6);
      ps.direction2 = new Vector3(0.6, 1.4, 0.6);
      ps.gravity = new Vector3(0, 0.25, 0);
      ps.addSizeGradient(0, 0.5);
      ps.addSizeGradient(1, 3.2);
      ps.minAngularSpeed = -1;
      ps.maxAngularSpeed = 1;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.emitRate = 0;
      ps.updateSpeed = 1 / 60;
      ps.start();
      this.systems.push(ps);
    }
    this.wheels = wheelsTracked;
  }

  private readonly wheels: number[];

  update(v: Vehicle): void {
    this.wheels.forEach((wi, idx) => {
      const ps = this.systems[idx];
      const w = v.wheels[wi];
      if (!w.grounded || v.absSpeed < 2) {
        ps.emitRate = 0;
        return;
      }
      const surf = SURFACES[w.surface];
      let amount = 0;
      if (surf.particles === "smoke") amount = Math.max(0, w.tire.sliding - 0.25) * 140;
      else if (surf.particles !== "none") amount = Math.min(1, v.absSpeed / 25) * 70 + w.tire.sliding * 50;
      ps.emitRate = amount * this.quality.particles;
      (ps.emitter as Vector3).copyFrom(w.contactPoint);
      const [r, g, b] = surf.particleColor;
      const alpha = surf.particles === "smoke" ? 0.35 : 0.5;
      ps.color1 = new Color4(r, g, b, alpha);
      ps.color2 = new Color4(r * 0.9, g * 0.9, b * 0.9, alpha * 0.7);
      ps.colorDead = new Color4(r, g, b, 0);
    });
  }

  dispose(): void {
    for (const ps of this.systems) ps.dispose();
  }
}

/** Shared burst system for impact sparks. */
export class Sparks {
  private readonly ps: ParticleSystem;
  private readonly at = new Vector3();

  constructor(scene: Scene, texture: Texture) {
    const ps = new ParticleSystem("sparks", 300, scene);
    ps.particleTexture = texture;
    ps.emitter = this.at;
    ps.minSize = 0.04;
    ps.maxSize = 0.12;
    ps.minLifeTime = 0.2;
    ps.maxLifeTime = 0.6;
    ps.minEmitPower = 3;
    ps.maxEmitPower = 9;
    ps.direction1 = new Vector3(-1, 0.2, -1);
    ps.direction2 = new Vector3(1, 1.5, 1);
    ps.gravity = new Vector3(0, -9.8, 0);
    ps.color1 = new Color4(1, 0.8, 0.3, 1);
    ps.color2 = new Color4(1, 0.5, 0.1, 1);
    ps.colorDead = new Color4(0.6, 0.1, 0, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.emitRate = 0;
    ps.manualEmitCount = 0;
    ps.start();
    this.ps = ps;
  }

  burst(point: Vector3, strength: number): void {
    this.at.copyFrom(point);
    this.ps.manualEmitCount = Math.min(80, Math.round(10 + strength * 0.004));
  }

  dispose(): void {
    this.ps.dispose();
  }
}

export function createParticleTexture(scene: Scene): Texture {
  return particleTexture(scene);
}
