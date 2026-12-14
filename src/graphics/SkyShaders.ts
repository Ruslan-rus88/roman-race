import { Effect, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";

/**
 * Unicorns: the sunset sky. A big sun on the horizon in a sky going from
 * gold through pink to violet, wisps of cloud lit from below, a rainbow
 * opposite the sun (at 42°, red outside, as a real one) and a sea of pink
 * clouds far below the road. All procedural, at infinite distance.
 */

Effect.ShadersStore["sunsetSkyVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

Effect.ShadersStore["sunsetSkyFragmentShader"] = `
precision highp float;
varying vec3 vDir;
uniform float octaves;
uniform float time;
uniform vec3 sunDir;
float h2(vec2 p) {
  p = fract(p * vec2(0.3183099, 0.3678794) + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * (p.x + p.y));
}
float n2(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int k = 0; k < 6; k++) {
    if (float(k) >= octaves) break;
    v += a * n2(p);
    p = p * 2.05 + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}
vec3 spectrum(float x) {
  // x: 0 = violet (inside) .. 1 = red (outside)
  vec3 c = vec3(0.0);
  c += vec3(0.65, 0.3, 1.0) * smoothstep(0.0, 0.12, x) * (1.0 - smoothstep(0.12, 0.28, x));
  c += vec3(0.25, 0.45, 1.0) * smoothstep(0.12, 0.26, x) * (1.0 - smoothstep(0.26, 0.42, x));
  c += vec3(0.25, 0.9, 0.35) * smoothstep(0.28, 0.42, x) * (1.0 - smoothstep(0.42, 0.58, x));
  c += vec3(1.0, 0.92, 0.2) * smoothstep(0.44, 0.58, x) * (1.0 - smoothstep(0.58, 0.72, x));
  c += vec3(1.0, 0.55, 0.12) * smoothstep(0.6, 0.72, x) * (1.0 - smoothstep(0.72, 0.86, x));
  c += vec3(1.0, 0.18, 0.18) * smoothstep(0.74, 0.86, x) * (1.0 - smoothstep(0.92, 1.0, x));
  return c;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 s = normalize(sunDir);
  float sd = dot(d, s);
  float h = d.y;
  float toSun = 0.5 + 0.5 * dot(normalize(vec3(d.x, 0.0, d.z) + 1e-4), normalize(vec3(s.x, 0.0, s.z) + 1e-4));
  vec3 col;
  if (h >= 0.0) {
    // Gold at the horizon, pink, then violet at the top; warmer towards the sun.
    vec3 horizon = mix(vec3(1.0, 0.55, 0.45), vec3(1.0, 0.72, 0.32), toSun);
    vec3 mid = mix(vec3(0.86, 0.42, 0.68), vec3(1.0, 0.48, 0.5), toSun * toSun);
    vec3 top = vec3(0.3, 0.2, 0.55);
    col = mix(horizon, mid, smoothstep(0.0, 0.22, h));
    col = mix(col, top, smoothstep(0.18, 0.85, h));
    // Long wisps of cloud, lit pink and gold from below.
    vec2 cp = d.xz / (h + 0.12) * 1.4;
    float w = fbm2(cp * vec2(0.6, 2.2) + vec2(time * 0.01, 0.0));
    float wisp = smoothstep(0.52, 0.8, w) * smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.45, 0.8, h));
    vec3 lit = mix(vec3(1.0, 0.55, 0.65), vec3(1.0, 0.8, 0.45), toSun);
    col = mix(col, lit * 1.15, wisp * 0.7);
  } else {
    // The sea of clouds far below: bumpy tops, bright on the sun side.
    float dn = max(-h, 0.015);
    vec2 cp = d.xz / dn * 0.9;
    float c = fbm2(cp + vec2(time * 0.006, time * 0.004));
    float c2 = fbm2(cp * 3.1 + 5.0);
    float top = c * 0.75 + c2 * 0.25;
    vec3 shade = vec3(0.62, 0.45, 0.68);
    vec3 bright = mix(vec3(1.0, 0.78, 0.86), vec3(1.0, 0.82, 0.6), toSun);
    col = mix(shade, bright, smoothstep(0.35, 0.75, top));
    // Haze to the horizon.
    vec3 haze = mix(vec3(1.0, 0.62, 0.55), vec3(1.0, 0.74, 0.4), toSun);
    col = mix(col, haze, 1.0 - smoothstep(0.0, 0.25, dn));
  }
  // The sun: a soft glow and a big golden disc.
  col += vec3(1.0, 0.55, 0.25) * pow(max(sd, 0.0), 6.0) * 0.55;
  col += vec3(1.0, 0.7, 0.35) * pow(max(sd, 0.0), 60.0) * 0.8;
  float disc = smoothstep(0.9975, 0.9985, sd);
  col = mix(col, vec3(1.0, 0.86, 0.55) * 1.6, disc);
  // The rainbow round the anti-sun point, 40.5°..42.5°, above the clouds.
  float ang = degrees(acos(clamp(-sd, -1.0, 1.0)));
  float x = (ang - 40.3) / 2.6;
  if (x > 0.0 && x < 1.0) {
    float fade = smoothstep(-0.02, 0.06, h) * (1.0 - 0.4 * smoothstep(0.3, 0.7, h));
    col = mix(col, col + spectrum(x) * 0.75, 0.7 * fade);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSunsetSky(scene: Scene, tier: string, sunDir: Vector3): ShaderMaterial {
  const mat = new ShaderMaterial("sunsetSky", scene, { vertex: "sunsetSky", fragment: "sunsetSky" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "octaves", "time", "sunDir"],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", tier === "low" ? 3 : tier === "medium" ? 4 : 5);
  mat.setFloat("time", 0);
  mat.setVector3("sunDir", sunDir);
  return mat;
}
