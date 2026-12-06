import { Color3, Effect, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";

/**
 * Molten lava and the smoky sky of the volcano: procedural shaders, no
 * textures. The lava is a dark crust broken into plates with glowing seams
 * and hot pools between them, carried along by a flow (two-phase flow map,
 * so it moves without ever stretching). Colours go above 1 so the bloom
 * makes it glow.
 */

/** GLSL value noise and fbm (needs a float uniform `octaves`). */
export const NOISE = `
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
    p = p * 2.07 + vec2(3.1, 7.7);
    a *= 0.5;
  }
  return v;
}`;

Effect.ShadersStore["lavaVertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vWorld;
varying vec2 vUV;
void main() {
  vec4 w = world * vec4(position, 1.0);
  vWorld = w.xyz;
  vUV = uv;
  gl_Position = viewProjection * w;
}`;

Effect.ShadersStore["lavaFragmentShader"] = `
precision highp float;
varying vec3 vWorld;
varying vec2 vUV;
uniform float time;
uniform float octaves;
uniform float flowSpeed;
uniform float scale;
uniform float heat;
uniform vec3 cameraPos;
uniform vec3 fogColor;
uniform float fogDensity;
${NOISE}
// 0 = solid black crust, 1 = white-hot.
float lavaHeat(vec2 p) {
  float big = fbm(p * 0.22);
  float n = fbm(p * 0.75 + big * 2.2);
  float crust = smoothstep(0.43, 0.6, n);
  float seam = 1.0 - smoothstep(0.0, 0.06, abs(n - 0.5));
  float h = (1.0 - crust) * 0.85 + seam * 0.55 + (big - 0.5) * 0.35;
  return clamp(h, 0.0, 1.0);
}
void main() {
#ifdef FLOW_UV
  // Rivers and falls: uv.x across, uv.y along the flow (metres).
  vec2 p = vUV * scale;
  vec2 flow = vec2(0.0, flowSpeed * scale);
#else
  // The lake turns slowly round the middle of the crater.
  vec2 p = vWorld.xz * scale;
  vec2 tang = normalize(vec2(-vWorld.z, vWorld.x) + 0.0001);
  vec2 flow = tang * flowSpeed * scale + (vec2(noise(p * 0.05), noise(p * 0.05 + 5.0)) - 0.5) * 0.4 * flowSpeed * scale;
#endif
  float ph = time * 0.12;
  float f0 = fract(ph);
  float f1 = fract(ph + 0.5);
  float w0 = 1.0 - abs(1.0 - 2.0 * f0);
  float cyc = 1.0 / 0.12;
  float h0 = lavaHeat(p - flow * f0 * cyc + vec2(0.37, 0.71) * floor(ph));
  float h1 = lavaHeat(p - flow * f1 * cyc + vec2(0.53, 0.19) * floor(ph + 0.5));
  float h = mix(h1, h0, w0);
  h *= 0.85 + 0.15 * sin(time * 1.7 + p.x * 0.3 + p.y * 0.2);
  h *= heat;
  vec3 col = mix(vec3(0.02, 0.008, 0.006), vec3(0.32, 0.045, 0.01), smoothstep(0.05, 0.4, h));
  col = mix(col, vec3(1.0, 0.28, 0.03) * 1.9, smoothstep(0.35, 0.72, h));
  col = mix(col, vec3(1.0, 0.72, 0.28) * 2.8, smoothstep(0.8, 1.0, h));
  // Smoke between the camera and the lava (hot lava shines through it).
  float d = length(vWorld - cameraPos) * fogDensity * (1.0 - 0.45 * h);
  float f = exp(-d * d);
  gl_FragColor = vec4(mix(fogColor, col, f), 1.0);
}`;

Effect.ShadersStore["volcanoSkyVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

Effect.ShadersStore["volcanoSkyFragmentShader"] = `
precision highp float;
varying vec3 vDir;
uniform float time;
uniform float octaves;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  // Ash clouds on a plane above the crater, lit red from below by the lava.
  vec2 p = d.xz / max(0.08, y + 0.18) * 1.4;
  float c = fbm(p + vec2(time * 0.012, time * 0.007));
  float c2 = fbm(p * 2.3 - vec2(time * 0.02, 0.0));
  vec3 sky = mix(vec3(0.34, 0.07, 0.02), vec3(0.035, 0.02, 0.02), smoothstep(-0.05, 0.55, y));
  float lit = smoothstep(0.75, 0.0, y);
  vec3 cloud = mix(vec3(0.05, 0.03, 0.028), vec3(0.55, 0.15, 0.04), lit * (0.4 + 0.6 * c2));
  vec3 col = mix(sky, cloud, smoothstep(0.32, 0.7, c));
  // Embers of light in the thin parts of the smoke.
  col += vec3(0.25, 0.05, 0.0) * smoothstep(0.62, 0.8, c2) * lit;
  gl_FragColor = vec4(col, 1.0);
}`;

const octavesFor = (tier: string) => (tier === "low" ? 2 : tier === "medium" ? 3 : 4);

export interface LavaOptions {
  /** Flow along uv.y (rivers, falls, pools) instead of round the crater (the lake) */
  alongUv?: boolean;
  /** Metres per second */
  speed?: number;
  /** Size of the crust plates: noise units per metre */
  scale?: number;
}

/**
 * Lava material. Call `updateLava` every frame (time and camera for the smoke).
 * `heat` (1 = molten, 0 = cooled crust) can be set per material.
 */
export function createLavaMaterial(scene: Scene, tier: string, name: string, o: LavaOptions = {}): ShaderMaterial {
  const mat = new ShaderMaterial(name, scene, { vertex: "lava", fragment: "lava" }, {
    attributes: ["position", "uv"],
    uniforms: ["world", "viewProjection", "time", "octaves", "flowSpeed", "scale", "heat", "cameraPos", "fogColor", "fogDensity"],
    defines: o.alongUv ? ["#define FLOW_UV"] : [],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", octavesFor(tier));
  mat.setFloat("flowSpeed", o.speed ?? 0.6);
  mat.setFloat("scale", o.scale ?? 0.35);
  mat.setFloat("heat", 1);
  mat.setFloat("time", 0);
  mat.setVector3("cameraPos", Vector3.Zero());
  mat.setColor3("fogColor", scene.fogColor ?? Color3.Black());
  mat.setFloat("fogDensity", scene.fogDensity ?? 0);
  return mat;
}

export function updateLava(mat: ShaderMaterial, time: number, camera: Vector3): void {
  mat.setFloat("time", time);
  mat.setVector3("cameraPos", camera);
}

/** The sky inside the crater: ash clouds glowing red from below. */
export function createVolcanoSky(scene: Scene, tier: string): ShaderMaterial {
  const mat = new ShaderMaterial("volcanoSky", scene, { vertex: "volcanoSky", fragment: "volcanoSky" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "time", "octaves"],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", octavesFor(tier));
  mat.setFloat("time", 0);
  return mat;
}
