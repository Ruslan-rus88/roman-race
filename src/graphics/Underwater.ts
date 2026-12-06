import { Color3, Effect, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";
import { NOISE } from "./Lava";

/**
 * Under the sea: the "sky" seen from the sea bed (deep blue all round, the
 * bright circle of the surface overhead) and the surface itself, a rippling
 * sheet of light. Procedural shaders, no textures.
 */

Effect.ShadersStore["underwaterSkyVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

Effect.ShadersStore["underwaterSkyFragmentShader"] = `
precision highp float;
varying vec3 vDir;
uniform float time;
uniform float octaves;
uniform vec3 fogColor;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 deep = vec3(0.004, 0.035, 0.06);
  vec3 col = mix(deep, fogColor, smoothstep(-0.5, 0.0, y));
  col = mix(col, fogColor * 1.6 + vec3(0.0, 0.05, 0.06), smoothstep(0.0, 0.6, y));
  // Snell's window: the surface, bright and wobbling, straight overhead.
  // (Mostly hidden by the surface mesh: only worked out where it can show.)
  if (y > 0.55) {
    vec2 p = d.xz / max(0.2, y) * 3.0;
    float r = fbm(p + vec2(time * 0.15, time * 0.1)) + 0.5 * fbm(p * 2.5 - time * 0.2);
    float win = smoothstep(0.62, 0.8, y + (r - 0.7) * 0.08);
    col = mix(col, vec3(0.55, 0.9, 1.0) * (0.9 + r * 0.5), win);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

Effect.ShadersStore["waterSurfaceVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vWorld;
void main() {
  vec4 w = world * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = viewProjection * w;
}`;

Effect.ShadersStore["waterSurfaceFragmentShader"] = `
precision highp float;
varying vec3 vWorld;
uniform float time;
uniform float octaves;
uniform vec3 cameraPos;
uniform vec3 fogColor;
uniform float fogDensity;
${NOISE}
void main() {
  vec2 p = vWorld.xz * 0.05;
  float n = fbm(p + vec2(time * 0.08, time * 0.05));
  float m = fbm(p * 2.7 - vec2(time * 0.12, -time * 0.07) + n);
  // Bright lines where the waves focus the sunlight.
  float caustic = pow(1.0 - abs(m - 0.5) * 2.0, 6.0);
  vec3 col = mix(vec3(0.12, 0.45, 0.58), vec3(0.55, 0.92, 1.0), n) + vec3(0.6, 0.9, 1.0) * caustic * 0.9;
  float d = length(vWorld - cameraPos) * fogDensity * 0.55;
  gl_FragColor = vec4(mix(fogColor * 1.5, col * 1.3, exp(-d * d)), 1.0);
}`;

const octavesFor = (tier: string) => (tier === "low" || tier === "medium" ? 2 : 3);

/** The view up and around from the sea bed. */
export function createUnderwaterSky(scene: Scene, tier: string, fog: Color3): ShaderMaterial {
  const mat = new ShaderMaterial("underwaterSky", scene, { vertex: "underwaterSky", fragment: "underwaterSky" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "time", "octaves", "fogColor"],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", octavesFor(tier));
  mat.setFloat("time", 0);
  mat.setColor3("fogColor", fog);
  return mat;
}

/** The water surface seen from below. Set "time" and "cameraPos" every frame. */
export function createWaterSurface(scene: Scene, tier: string): ShaderMaterial {
  const mat = new ShaderMaterial("waterSurface", scene, { vertex: "waterSurface", fragment: "waterSurface" }, {
    attributes: ["position"],
    uniforms: ["world", "viewProjection", "time", "octaves", "cameraPos", "fogColor", "fogDensity"],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", octavesFor(tier));
  mat.setFloat("time", 0);
  mat.setVector3("cameraPos", Vector3.Zero());
  mat.setColor3("fogColor", scene.fogColor ?? Color3.Black());
  mat.setFloat("fogDensity", scene.fogDensity ?? 0);
  return mat;
}
