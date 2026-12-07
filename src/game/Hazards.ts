import { Color3, Color4, Constants, Effect, Mesh, ParticleSystem, PBRMaterial, Scene, ShaderMaterial, Texture, Vector3, VertexData } from "@babylonjs/core";
import type { TrackSpline, TrackSample } from "../tracks/TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { waveNormalTexture } from "../graphics/Textures";

/**
 * Track hazards and show pieces:
 * - a fire section: walls of flame along both road sides and burning arches
 *   over the road (from one side, over the top, down to the other side);
 * - puddles: small spots that only splash, and full-width ones that also
 *   take 20 % of a car's speed.
 * The flames are a procedural shader on a few strips (no particles), so they
 * cost little even on weak devices.
 */

export interface Puddle {
  /** First and last spline sample it covers */
  k0: number;
  k1: number;
  /** Lateral centre (m, + = right) and half width */
  lat: number;
  halfWidth: number;
  /** Covers the whole road: slows cars down */
  full: boolean;
}

/** Share of the speed a full-width puddle takes */
export const PUDDLE_SLOWDOWN = 0.2;

const FIRE_LENGTH = 66;
const ARCH_GAP = 13;
const SIDE_FLAME_HEIGHT = 2.4;

/** Small deterministic RNG (a track always has the same layout). */
function rng(seed: string): () => number {
  let h = 2166136261 ^ 0x5bd1e995;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

const v3 = (p: { x: number; y: number; z: number }) => new Vector3(p.x, p.y, p.z);

// ---- Fire shader: scrolling fractal noise shaped into flame tongues.
// uv.x runs along the strip (in metres / 1.6), uv.y from the base (0) to the tips (1).
Effect.ShadersStore["fireVertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
void main() {
  vUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;
Effect.ShadersStore["fireFragmentShader"] = `
precision highp float;
varying vec2 vUV;
uniform float time;
uniform float octaves;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int k = 0; k < 4; k++) {
    if (float(k) >= octaves) break;
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
void main() {
  float y = vUV.y;
  vec2 p = vec2(vUV.x * 2.2, y * 1.6 - time * 2.4);
  float n = fbm(p + vec2(0.0, fbm(p * 0.7 + time * 0.3) * 0.8));
  // Tongues: tall in some places, short in others, flickering.
  float tongue = 0.55 + 0.45 * noise(vec2(vUV.x * 1.3, time * 0.9));
  float heat = (1.0 - y / tongue) * 1.25 + (n - 0.5) * 1.3;
  heat *= smoothstep(0.0, 0.08, y);
  heat = clamp(heat, 0.0, 1.0);
  if (heat < 0.02) discard;
  vec3 col = mix(vec3(0.5, 0.03, 0.0), vec3(1.0, 0.32, 0.02), smoothstep(0.05, 0.5, heat));
  col = mix(col, vec3(1.0, 0.7, 0.2), smoothstep(0.55, 0.9, heat));
  col = mix(col, vec3(1.0, 0.92, 0.65), smoothstep(0.93, 1.0, heat));
  gl_FragColor = vec4(col * 1.1, smoothstep(0.0, 0.4, heat) * 0.9);
}`;

/**
 * Additive flame material. Meshes give it uv.x along the strip (metres / 1.6)
 * and uv.y from the base (0) to the tips (1); set "time" every frame.
 */
export function createFireMaterial(scene: Scene, tier: string, name = "fireMat"): ShaderMaterial {
  const mat = new ShaderMaterial(name, scene, { vertex: "fire", fragment: "fire" }, {
    attributes: ["position", "uv"],
    uniforms: ["worldViewProjection", "time", "octaves"],
    needAlphaBlending: true,
  });
  mat.backFaceCulling = false;
  mat.alphaMode = Constants.ALPHA_ADD;
  mat.disableDepthWrite = true;
  mat.setFloat("octaves", tier === "low" ? 2 : tier === "medium" ? 3 : 4);
  mat.setFloat("time", 0);
  return mat;
}

export class Hazards {
  readonly puddles: Puddle[] = [];
  /** Spline samples where the fire section starts and ends (-1 = none) */
  readonly fireK0: number = -1;
  readonly fireK1: number = -1;
  private readonly meshes: Mesh[] = [];
  private readonly fireMat: ShaderMaterial | null = null;
  private readonly waterMat: PBRMaterial;
  private readonly waves: Texture;
  private readonly splash: ParticleSystem;
  /** Splash points waiting to be emitted this frame */
  private readonly splashQueue: Vector3[] = [];
  private splashNext = 0;
  private clock = 0;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    seed: string,
    used: [number, number][],
    quality: QualityPreset,
    particleTexture: Texture,
    /** Puddles of water (none inside the volcano) */
    water = true,
    /** The fire section (none under the sea) */
    fire = true,
  ) {
    const n = spline.count;
    const rand = rng(seed);
    const S = (k: number) => spline.sample(((k % n) + n) % n);
    const turn = (k: number) => {
      const a = S(k);
      const b = S(k + 8);
      return (b.tangent.x - a.tangent.x) * a.right.x + (b.tangent.z - a.tangent.z) * a.right.z;
    };
    const first = spline.startIndex + Math.round(60 / spline.spacing);
    const last = n - Math.round(120 / spline.spacing);
    const free = (k0: number, k1: number) => used.every(([a, b]) => k1 < a || k0 > b);

    // ---- Fire section on a straight, as far from the start as possible.
    const fireLen = Math.round(FIRE_LENGTH / spline.spacing);
    let best = -1;
    let bestScore = -Infinity;
    for (let k = first; k < last - fireLen; k += 2) {
      if (!free(k - 4, k + fireLen + 4)) continue;
      let maxTurn = 0;
      for (let j = 0; j < fireLen; j += 2) maxTurn = Math.max(maxTurn, Math.abs(turn(k + j)));
      if (maxTurn > 0.12) continue;
      const score = -maxTurn * 4 - Math.abs(k - n / 2) / n;
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    if (best >= 0 && fire) {
      this.fireK0 = best;
      this.fireK1 = best + fireLen;
      used.push([best - 4, best + fireLen + 4]);
      this.fireMat = createFireMaterial(scene, quality.tier);
      this.buildFire(S, best, fireLen);
    }

    // ---- Puddles: two across the whole road, four small spots.
    const place = (full: boolean, count: number) => {
      const len = Math.round((full ? 10 : 5 + rand() * 3) / spline.spacing);
      for (let tries = 0; tries < 400 && count > 0; tries++) {
        const k = first + Math.floor(rand() * (last - first - len));
        if (!free(k - 3, k + len + 3)) continue;
        if (this.puddles.some((p) => Math.abs(p.k0 - k) < 60 / spline.spacing)) continue;
        const w = S(k).width;
        const halfWidth = full ? w / 2 + 0.4 : 1.6 + rand() * 1.2;
        const lat = full ? 0 : (rand() - 0.5) * (w - 2 * halfWidth);
        this.puddles.push({ k0: k, k1: k + len, lat, halfWidth, full });
        used.push([k - 3, k + len + 3]);
        count--;
      }
    };
    if (water) {
      place(true, 2);
      place(false, 4);
    }

    this.waves = waveNormalTexture(scene, quality.tier === "low" ? 128 : 256);
    this.waves.uScale = this.waves.vScale = 0.35;
    const wm = (this.waterMat = new PBRMaterial("puddleMat", scene));
    wm.albedoColor = new Color3(0.02, 0.03, 0.04);
    wm.metallic = 0;
    wm.roughness = 0.04;
    wm.alpha = 0.9;
    wm.bumpTexture = this.waves;
    wm.bumpTexture.level = 0.35;
    wm.environmentIntensity = 1.1;
    wm.zOffset = -3;
    wm.backFaceCulling = false;
    for (const p of this.puddles) this.buildPuddle(S, p, rand);

    // ---- Splashes: one shared particle system, emitted at queued points.
    const ps = new ParticleSystem("splash", Math.round(1600 * quality.particles) + 200, scene);
    ps.particleTexture = particleTexture;
    ps.emitter = Vector3.Zero();
    // Droplets stretched along their flight, thrown up and out from the tires.
    ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    ps.minSize = 0.05;
    ps.maxSize = 0.11;
    ps.minScaleY = 2.5;
    ps.maxScaleY = 5;
    ps.minLifeTime = 0.3;
    ps.maxLifeTime = 0.75;
    ps.minEmitPower = 3.5;
    ps.maxEmitPower = 9;
    ps.direction1 = new Vector3(-1.3, 1.0, -1.3);
    ps.direction2 = new Vector3(1.3, 2.4, 1.3);
    ps.gravity = new Vector3(0, -11, 0);
    ps.color1 = new Color4(0.9, 0.95, 1, 0.55);
    ps.color2 = new Color4(0.7, 0.8, 0.9, 0.4);
    ps.colorDead = new Color4(0.75, 0.85, 0.95, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.emitRate = 0;
    ps.manualEmitCount = 0;
    ps.startPositionFunction = (_m, pos) => {
      const q = this.splashQueue;
      if (!q.length) return;
      const p = q[this.splashNext++ % q.length];
      pos.set(p.x + (Math.random() - 0.5) * 0.4, p.y + 0.05, p.z + (Math.random() - 0.5) * 0.4);
    };
    ps.start();
    this.splash = ps;
    this.splashScale = quality.particles;
  }

  private readonly splashScale: number;

  /** Burning arches and flame walls along the fire section. */
  private buildFire(S: (k: number) => TrackSample, k0: number, len: number): void {
    const mat = this.fireMat!;
    // Flame walls on both sides, just off the road edge.
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let dist = 0;
      for (let j = 0; j <= len; j++) {
        const s = S(k0 + j);
        const base = v3(s.pos).add(v3(s.right).scale(side * (s.width / 2 + 0.9)));
        const up = v3(s.up);
        for (const h of [0, 1]) {
          const p = base.add(up.scale(h * SIDE_FLAME_HEIGHT - 0.15 * (1 - h)));
          pos.push(p.x, p.y, p.z);
          uv.push(dist / 1.6, h);
        }
        dist += this.spline.spacing;
        if (j < len) {
          const a = j * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      this.addMesh(`fireWall${side}`, pos, uv, idx, mat);
    }
    // Arches across the road: a radial band (seen face-on when driving
    // through) and a band along the road (seen from the side).
    const arches = Math.max(2, Math.floor((len * this.spline.spacing) / ARCH_GAP));
    for (let a = 0; a < arches; a++) {
      const s = S(k0 + Math.round(((a + 0.5) / arches) * len));
      const centre = v3(s.pos);
      const right = v3(s.right);
      const up = v3(s.up);
      const fwd = v3(s.tangent);
      const R = s.width / 2 + 1.2;
      const steps = 40;
      const arcLen = Math.PI * R;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const ring = (i: number) => {
        const t = (i / steps) * Math.PI;
        return { dir: right.scale(Math.cos(t)).add(up.scale(Math.sin(t))), u: (arcLen * i) / steps / 1.6 };
      };
      // Radial band: flames from radius R - 0.3 outward to R + 2.6.
      for (let i = 0; i <= steps; i++) {
        const { dir, u } = ring(i);
        for (const h of [0, 1]) {
          const p = centre.add(dir.scale(R - 0.3 + h * 2.9));
          pos.push(p.x, p.y, p.z);
          uv.push(u, h);
        }
      }
      for (let i = 0; i < steps; i++) {
        const b = i * 2;
        idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
      // Bands along the road, forward and back from the ring line.
      for (const d of [-1, 1]) {
        const o = pos.length / 3;
        for (let i = 0; i <= steps; i++) {
          const { dir, u } = ring(i);
          for (const h of [0, 1]) {
            const p = centre.add(dir.scale(R + 0.2)).add(fwd.scale(d * h * 1.6));
            pos.push(p.x, p.y, p.z);
            uv.push(u + 7.3 * (d + 1), h);
          }
        }
        for (let i = 0; i < steps; i++) {
          const b = o + i * 2;
          idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      }
      this.addMesh(`fireArch${a}`, pos, uv, idx, mat);
    }
  }

  /** A puddle following the road surface, with a wavy outline and soft edges. */
  private buildPuddle(S: (k: number) => TrackSample, p: Puddle, rand: () => number): void {
    const len = p.k1 - p.k0;
    const cols = 10;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const colors: number[] = [];
    const wobble = [rand(), rand(), rand()];
    for (let j = 0; j <= len; j++) {
      const s = S(p.k0 + j);
      const t = len ? j / len : 0.5;
      // Rounded ends (full-width puddles stay straight across, small spots are blobs).
      const shape = p.full ? 1 : Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
      const hw = p.halfWidth * Math.max(0.15, shape) * (1 + 0.12 * Math.sin(t * 9 + wobble[0] * 6));
      for (let c = 0; c <= cols; c++) {
        const f = (c / cols) * 2 - 1;
        const lat = p.lat + f * hw;
        const q = v3(s.pos).add(v3(s.right).scale(lat)).add(v3(s.up).scale(0.03));
        pos.push(q.x, q.y, q.z);
        uv.push(q.x, q.z);
        // Fade at the edges and the ends.
        const edge = Math.min(1, (1 - Math.abs(f)) * 4) * Math.min(1, Math.min(t, 1 - t) * (p.full ? 6 : 3) + (p.full ? 0 : 0.2));
        colors.push(1, 1, 1, Math.max(0, Math.min(1, edge)));
      }
    }
    const w = cols + 1;
    for (let j = 0; j < len; j++) {
      for (let c = 0; c < cols; c++) {
        const a = j * w + c;
        idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    }
    const m = this.addMesh(`puddle`, pos, uv, idx, this.waterMat, colors);
    m.hasVertexAlpha = true;
  }

  private addMesh(name: string, pos: number[], uv: number[], idx: number[], mat: ShaderMaterial | PBRMaterial, colors?: number[]): Mesh {
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    vd.uvs = uv;
    vd.indices = idx;
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    // Puddles face up whatever the winding came out as.
    if (normals[1] < 0) for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];
    vd.normals = normals;
    if (colors) vd.colors = colors;
    vd.applyToMesh(m);
    m.material = mat;
    m.isPickable = false;
    m.freezeWorldMatrix();
    this.meshes.push(m);
    return m;
  }

  /** Puddle under a car at this spline sample and lateral offset, if any. */
  puddleAt(index: number, lateral: number): Puddle | null {
    const n = this.spline.count;
    for (const p of this.puddles) {
      const d = (((index - p.k0) % n) + n) % n;
      if (d <= p.k1 - p.k0 && Math.abs(lateral - p.lat) < p.halfWidth) return p;
    }
    return null;
  }

  /** Is this spline sample inside the fire section? */
  inFire(index: number): boolean {
    if (this.fireK0 < 0) return false;
    const n = this.spline.count;
    const d = (((index - this.fireK0) % n) + n) % n;
    return d <= this.fireK1 - this.fireK0;
  }

  /** Water thrown up at a wheel (world position): `amount` particles at full speed, fewer when slow. */
  splashAt(point: Vector3, speed: number, amount: number): void {
    if (speed < 3) return;
    const count = Math.round(Math.min(1, speed / 30) * amount * this.splashScale);
    if (count <= 0) return;
    this.splashQueue.push(point.clone());
    this.splash.manualEmitCount = Math.min(500, Math.max(0, this.splash.manualEmitCount) + count);
  }

  update(dt: number): void {
    this.clock += dt;
    this.fireMat?.setFloat("time", this.clock);
    const w = this.waves as unknown as { uOffset: number; vOffset: number };
    w.uOffset = this.clock * 0.02;
    w.vOffset = this.clock * 0.013;
    // Points are read while the particles are created (during the render).
    if (this.splash.manualEmitCount <= 0) {
      this.splashQueue.length = 0;
      this.splashNext = 0;
    }
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    this.fireMat?.dispose();
    this.waterMat.dispose();
    this.waves.dispose();
    this.splash.dispose();
  }
}
