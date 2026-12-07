import { Color3, Effect, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";

/**
 * Space: the sky (stars, the Milky Way, nebulae and the Sun) and the planets,
 * all procedural (3D noise on the sphere, so no texture seams or pinched
 * poles, and sharp however close the camera gets).
 */

const NOISE3 = `
float h3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float n3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 0.0)), h3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(h3(i + vec3(0.0, 0.0, 1.0)), h3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 1.0)), h3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int k = 0; k < 7; k++) {
    if (float(k) >= octaves) break;
    v += a * n3(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return v;
}`;

// ---------------------------------------------------------------- sky
Effect.ShadersStore["spaceSkyVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

Effect.ShadersStore["spaceSkyFragmentShader"] = `
precision highp float;
varying vec3 vDir;
uniform float octaves;
uniform float time;
uniform vec3 sunDir;
/** 0 in deep space .. 1 on the Earth's surface: a blue haze round the horizon */
uniform float haze;
${NOISE3}
vec3 starLayer(vec3 d, float scale, float density, float size) {
  vec3 p = d * scale;
  vec3 c = floor(p);
  float h = h3(c);
  if (h > density) return vec3(0.0);
  vec3 sp = vec3(h3(c + 11.1), h3(c + 23.7), h3(c + 37.3)) * 0.7 + 0.15;
  float dd = length(fract(p) - sp);
  float b = smoothstep(size, 0.0, dd);
  float tw = 0.75 + 0.25 * sin(time * (1.5 + h * 20.0) + h * 60.0);
  float t = h3(c + 5.5);
  vec3 tint = t < 0.2 ? vec3(0.7, 0.8, 1.0) : t > 0.85 ? vec3(1.0, 0.85, 0.65) : vec3(1.0);
  return tint * b * tw;
}
void main() {
  vec3 d = normalize(vDir);
  // The Milky Way: a bright band across the sky, dust lanes through it.
  vec3 bandN = normalize(vec3(0.35, 0.8, -0.5));
  float band = exp(-pow(dot(d, bandN) * 3.2, 2.0));
  float dust = fbm3(d * 6.0);
  float clouds = fbm3(d * 3.0 + 4.0);
  vec3 col = vec3(0.004, 0.005, 0.014);
  col += vec3(0.16, 0.13, 0.2) * band * smoothstep(0.35, 0.75, clouds) * (0.5 + dust);
  col -= vec3(0.05) * band * smoothstep(0.5, 0.7, dust);
  // Nebulae: faint colour clouds.
  float neb = fbm3(d * 2.2 + vec3(7.0, 1.0, 3.0));
  float neb2 = fbm3(d * 2.6 + vec3(2.0, 9.0, 5.0));
  col += vec3(0.32, 0.06, 0.28) * pow(smoothstep(0.5, 0.85, neb), 2.0) * 0.55;
  col += vec3(0.04, 0.16, 0.34) * pow(smoothstep(0.52, 0.86, neb2), 2.0) * 0.6;
  col = max(col, vec3(0.0));
  // Stars: many faint ones, denser in the band, a few bright ones.
  col += starLayer(d, 210.0, 0.16 + 0.3 * band, 0.28) * 0.75;
  col += starLayer(d, 90.0, 0.05, 0.22) * 1.6;
  col += starLayer(d, 36.0, 0.035, 0.16) * 3.0;
  // The Sun: a white disc, a yellow glow and a wide soft corona.
  float sd = max(dot(d, sunDir), 0.0);
  col += vec3(1.0, 0.97, 0.9) * smoothstep(0.99955, 0.9997, sd) * 18.0;
  col += vec3(1.0, 0.82, 0.5) * pow(sd, 700.0) * 3.0;
  col += vec3(1.0, 0.62, 0.3) * pow(sd, 60.0) * 0.35;
  col += vec3(0.9, 0.5, 0.25) * pow(sd, 8.0) * 0.06;
  // Close to the Earth: its atmosphere glows blue round the horizon.
  float hz = haze * exp(-abs(d.y + 0.05) * 6.0);
  col = mix(col, vec3(0.25, 0.5, 0.95), clamp(hz, 0.0, 0.85));
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- planets
Effect.ShadersStore["planetVertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vObj;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vec4 w = world * vec4(position, 1.0);
  vObj = position;
  vWorld = w.xyz;
  vNormal = normalize(mat3(world) * normal);
  gl_Position = viewProjection * w;
}`;

Effect.ShadersStore["planetFragmentShader"] = `
precision highp float;
varying vec3 vObj;
varying vec3 vNormal;
varying vec3 vWorld;
uniform float octaves;
uniform float kind;
uniform float time;
uniform vec3 sunDir;
uniform vec3 cameraPos;
uniform vec3 base;
uniform vec3 accent;
${NOISE3}
float crater(vec3 p, float scale, inout float rim) {
  vec3 q = p * scale;
  vec3 c0 = floor(q - 0.5);
  float pit = 0.0;
  for (int i = 0; i < 8; i++) {
    vec3 c = c0 + vec3(mod(float(i), 2.0), mod(floor(float(i) / 2.0), 2.0), floor(float(i) / 4.0));
    float h = h3(c);
    if (h > 0.55) continue;
    vec3 cp = c + vec3(h3(c + 3.1), h3(c + 7.3), h3(c + 9.7));
    float r = 0.18 + 0.32 * h3(c + 1.3);
    float d = length(q - cp) / r;
    pit = max(pit, 1.0 - smoothstep(0.55, 0.95, d));
    rim = max(rim, smoothstep(0.7, 0.95, d) * (1.0 - smoothstep(0.95, 1.25, d)));
  }
  return pit;
}
void main() {
  vec3 p = normalize(vObj);
  vec3 n = normalize(vNormal);
  vec3 v = normalize(cameraPos - vWorld);
  float ndl = dot(n, sunDir);
  float light = max(ndl, 0.0);
  vec3 col;
  vec3 emit = vec3(0.0);
  float atmo = 0.0;
  vec3 atmoCol = accent;
  if (kind < 0.5) {
    // ---- Earth: oceans, continents, ice, clouds; city lights on the night side.
    vec3 q = p * 2.6 + vec3(0.6 * fbm3(p * 4.0), 0.0, 0.6 * fbm3(p * 4.0 + 5.0));
    float land = fbm3(q);
    // The launch pad stands on land.
    float pad = smoothstep(0.9, 0.97, p.y);
    float isLand = max(smoothstep(0.5, 0.53, land), pad);
    float coast = smoothstep(0.42, 0.5, land) * (1.0 - isLand);
    vec3 sea = mix(vec3(0.01, 0.06, 0.22), vec3(0.03, 0.3, 0.5), coast);
    float dry = smoothstep(0.45, 0.65, fbm3(p * 3.5 + 11.0));
    vec3 ground = mix(vec3(0.1, 0.3, 0.09), vec3(0.55, 0.45, 0.26), dry);
    ground = mix(ground, vec3(0.32, 0.3, 0.26), smoothstep(0.62, 0.72, land));
    ground *= 0.8 + 0.4 * fbm3(p * 60.0);
    float ice = smoothstep(0.82, 0.9, abs(p.z));
    col = mix(sea, ground, isLand);
    col = mix(col, vec3(0.92, 0.95, 1.0), ice);
    float cl = fbm3(p * 4.5 + vec3(time * 0.004, 0.0, time * 0.003));
    float cloud = smoothstep(0.55, 0.78, cl) * (1.0 - pad * 0.85);
    float lit = smoothstep(-0.12, 0.25, ndl);
    float city = step(0.62, n3(p * 220.0)) * step(0.45, n3(p * 40.0)) * isLand * (1.0 - ice);
    emit += vec3(1.0, 0.7, 0.35) * city * (1.0 - lit) * 0.9;
    vec3 r = reflect(-sunDir, n);
    float glint = pow(max(dot(r, v), 0.0), 60.0) * (1.0 - isLand) * (1.0 - cloud);
    col = col * (0.04 + 0.96 * light) + vec3(1.0, 0.9, 0.75) * glint * 0.8;
    col = mix(col, vec3(1.0) * (0.06 + 0.94 * light), cloud * 0.9);
    atmo = 1.0;
    atmoCol = vec3(0.3, 0.58, 1.0);
    gl_FragColor = vec4(col + emit + atmoCol * pow(1.0 - max(dot(n, v), 0.0), 3.0) * (0.15 + lit) * 0.9, 1.0);
    return;
  } else if (kind < 1.5) {
    // ---- Moon: grey dust, dark seas, craters of every size.
    float rim = 0.0;
    float pit = crater(p, 7.0, rim) * 0.6 + crater(p, 23.0, rim) * 0.5 + crater(p, 70.0, rim) * 0.4 + crater(p, 210.0, rim) * 0.3;
    float mare = smoothstep(0.48, 0.6, fbm3(p * 2.2 + 3.0));
    float g = 0.56 + 0.22 * (fbm3(p * 40.0) - 0.5) + 0.12 * (fbm3(p * 400.0) - 0.5);
    g = mix(g, g * 0.6, mare);
    g -= pit * 0.12;
    g += rim * 0.16;
    col = vec3(g) * vec3(1.0, 0.98, 0.95) * (0.05 + 0.95 * light);
  } else if (kind < 2.5) {
    // ---- Mars: rust and dark basalt, a white cap.
    float m = fbm3(p * 3.0);
    col = mix(vec3(0.62, 0.27, 0.12), vec3(0.36, 0.16, 0.09), smoothstep(0.45, 0.65, m));
    col = mix(col, vec3(0.8, 0.5, 0.3), smoothstep(0.6, 0.75, fbm3(p * 7.0 + 2.0)) * 0.5);
    float rim = 0.0;
    col *= 1.0 - crater(p, 18.0, rim) * 0.15;
    col = mix(col, vec3(0.95, 0.93, 0.9), smoothstep(0.88, 0.93, p.y));
    col *= 0.04 + 0.96 * light;
    atmo = 0.35;
    atmoCol = vec3(1.0, 0.55, 0.35);
  } else if (kind < 4.5) {
    // ---- Jupiter / Saturn: bands of cloud, twisted by storms.
    float w = fbm3(p * 4.0 + vec3(0.0, 0.0, time * 0.01)) * 0.25;
    float b = sin((p.y + w) * (kind < 3.5 ? 22.0 : 16.0));
    float b2 = sin((p.y + w * 1.6) * 57.0);
    col = mix(base, accent, 0.5 + 0.5 * b);
    col = mix(col, col * 0.75, 0.5 + 0.5 * b2);
    if (kind < 3.5) {
      // The Great Red Spot.
      vec3 sp = normalize(vec3(0.8, -0.35, 0.5));
      float d = length((p - sp) * vec3(1.0, 2.2, 1.0));
      col = mix(col, vec3(0.75, 0.3, 0.18), smoothstep(0.2, 0.12, d + fbm3(p * 20.0) * 0.05));
    }
    col *= 0.03 + 0.97 * light;
    atmo = 0.4;
  } else if (kind < 5.5) {
    // ---- Neptune: deep blue with bright streaks.
    float w = fbm3(p * 5.0 + vec3(time * 0.01, 0.0, 0.0));
    col = mix(base, accent, smoothstep(0.4, 0.7, w));
    col = mix(col, vec3(0.85, 0.92, 1.0), smoothstep(0.82, 0.95, sin((p.y + w * 0.2) * 30.0)) * 0.5);
    col *= 0.03 + 0.97 * light;
    atmo = 0.8;
  } else {
    // ---- Venus: thick yellow clouds.
    float w = fbm3(p * 3.0 + vec3(0.0, time * 0.008, 0.0));
    col = mix(base, accent, smoothstep(0.35, 0.7, fbm3(p * 5.0 + w * 2.0)));
    col *= 0.03 + 0.97 * light;
    atmo = 0.6;
  }
  float f = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += atmoCol * f * atmo * (0.1 + smoothstep(-0.3, 0.4, ndl)) * 0.8;
  gl_FragColor = vec4(col + emit, 1.0);
}`;

// ---------------------------------------------------------------- rings
Effect.ShadersStore["ringVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vObj;
varying vec3 vWorld;
void main() {
  vec4 w = world * vec4(position, 1.0);
  vObj = position;
  vWorld = w.xyz;
  gl_Position = viewProjection * w;
}`;

Effect.ShadersStore["ringFragmentShader"] = `
precision highp float;
varying vec3 vObj;
varying vec3 vWorld;
uniform float inner;
uniform float outer;
uniform vec3 sunDir;
uniform vec3 centre;
uniform float planetRadius;
float h(float x) { return fract(sin(x * 91.7) * 43758.5453); }
float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h(i), h(i + 1.0), f); }
void main() {
  float r = length(vObj.xz);
  float t = (r - inner) / (outer - inner);
  if (t < 0.0 || t > 1.0) discard;
  float bands = n1(t * 60.0) * 0.6 + n1(t * 180.0) * 0.4;
  float gapA = smoothstep(0.6, 0.62, t) * (1.0 - smoothstep(0.66, 0.68, t));
  float a = (0.25 + 0.75 * bands) * (1.0 - gapA * 0.9) * smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.92, t);
  vec3 col = mix(vec3(0.75, 0.66, 0.5), vec3(0.95, 0.88, 0.72), bands);
  // The planet's shadow across the rings.
  vec3 toP = centre - vWorld;
  float along = dot(toP, sunDir);
  float off = length(toP - sunDir * along);
  float shade = along < 0.0 ? 1.0 : smoothstep(planetRadius * 0.95, planetRadius * 1.02, off);
  gl_FragColor = vec4(col * (0.15 + 0.85 * shade), a * 0.85);
}`;

// ---------------------------------------------------------------- bubble
Effect.ShadersStore["bubbleVertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 world;
uniform mat4 viewProjection;
uniform float time;
uniform float wobble;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vObj;
void main() {
  vec3 q = normalize(position);
  vec3 pos = position * (1.0 + wobble * 0.02 * sin(time * 3.0 + q.y * 5.0) * sin(time * 2.3 + q.x * 4.0 + q.z * 3.0));
  vec4 w = world * vec4(pos, 1.0);
  vWorld = w.xyz;
  vObj = position;
  vNormal = normalize(mat3(world) * normal);
  gl_Position = viewProjection * w;
}`;

Effect.ShadersStore["bubbleFragmentShader"] = `
precision highp float;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vObj;
uniform vec3 cameraPos;
uniform float time;
uniform float flash;
uniform vec3 sunDir;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(cameraPos - vWorld);
  float c = abs(dot(n, v));
  float f = 1.0 - c;
  // Thin-film colours swirling over the surface.
  float swirl = sin(vObj.x * 0.9 + time * 0.7) + sin(vObj.y * 1.3 - time * 0.5) + sin(vObj.z * 1.1 + time * 0.9);
  vec3 film = 0.5 + 0.5 * cos(6.2832 * (f * 1.4 + swirl * 0.12 + time * 0.05 + vec3(0.0, 0.33, 0.67)));
  float spec = pow(max(dot(reflect(-sunDir, n), v), 0.0), 120.0);
  float a = 0.04 + pow(f, 2.6) * 0.6 + spec + flash * 0.45;
  vec3 col = film * (0.45 + f * 0.9) + vec3(spec) + vec3(0.7, 0.9, 1.0) * flash;
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}`;

const octavesFor = (tier: string) => (tier === "low" ? 3 : tier === "medium" ? 4 : tier === "high" ? 5 : 6);

export function createSpaceSky(scene: Scene, tier: string, sunDir: Vector3): ShaderMaterial {
  const mat = new ShaderMaterial("spaceSky", scene, { vertex: "spaceSky", fragment: "spaceSky" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "octaves", "time", "sunDir", "haze"],
  });
  mat.backFaceCulling = false;
  mat.setFloat("octaves", Math.min(4, octavesFor(tier)));
  mat.setFloat("time", 0);
  mat.setFloat("haze", 1);
  mat.setVector3("sunDir", sunDir);
  return mat;
}

export const PLANET_KIND = { earth: 0, moon: 1, mars: 2, jupiter: 3, saturn: 4, neptune: 5, venus: 6 } as const;

/** A planet's surface. Set "cameraPos" and "time" every frame. */
export function createPlanetMaterial(scene: Scene, name: string, tier: string, kind: keyof typeof PLANET_KIND, sunDir: Vector3, base = Color3.Gray(), accent = Color3.White()): ShaderMaterial {
  const mat = new ShaderMaterial(name, scene, { vertex: "planet", fragment: "planet" }, {
    attributes: ["position", "normal"],
    uniforms: ["world", "viewProjection", "octaves", "kind", "time", "sunDir", "cameraPos", "base", "accent"],
  });
  mat.setFloat("octaves", octavesFor(tier) + (kind === "earth" || kind === "moon" ? 1 : 0));
  mat.setFloat("kind", PLANET_KIND[kind]);
  mat.setFloat("time", 0);
  mat.setVector3("sunDir", sunDir);
  mat.setVector3("cameraPos", Vector3.Zero());
  mat.setColor3("base", base);
  mat.setColor3("accent", accent);
  return mat;
}

/** Saturn's rings: a flat disc (in the mesh's x/z plane) from `inner` to `outer` m. */
export function createRingMaterial(scene: Scene, inner: number, outer: number, sunDir: Vector3, centre: Vector3, planetRadius: number): ShaderMaterial {
  const mat = new ShaderMaterial("saturnRings", scene, { vertex: "ring", fragment: "ring" }, {
    attributes: ["position"],
    uniforms: ["world", "viewProjection", "inner", "outer", "sunDir", "centre", "planetRadius"],
    needAlphaBlending: true,
  });
  mat.backFaceCulling = false;
  mat.setFloat("inner", inner);
  mat.setFloat("outer", outer);
  mat.setVector3("sunDir", sunDir);
  mat.setVector3("centre", centre);
  mat.setFloat("planetRadius", planetRadius);
  return mat;
}

/** The bubble that carries the cars back to the Earth. Set "cameraPos", "time" and "flash" every frame. */
export function createBubbleMaterial(scene: Scene, name: string, sunDir: Vector3): ShaderMaterial {
  const mat = new ShaderMaterial(name, scene, { vertex: "bubble", fragment: "bubble" }, {
    attributes: ["position", "normal"],
    uniforms: ["world", "viewProjection", "cameraPos", "time", "flash", "sunDir", "wobble"],
    needAlphaBlending: true,
  });
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.setVector3("cameraPos", Vector3.Zero());
  mat.setFloat("time", 0);
  mat.setFloat("flash", 0);
  mat.setFloat("wobble", 1);
  mat.setVector3("sunDir", sunDir);
  return mat;
}
