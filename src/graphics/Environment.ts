import type { Material } from "@babylonjs/core";
import {
  CascadedShadowGenerator,
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  ReflectionProbe,
  Scene,
  ShadowGenerator,
  SpotLight,
  StandardMaterial,
  Light,
  Vector3,
  VertexData,
  type AbstractMesh,
} from "@babylonjs/core";
import { SkyMaterial } from "@babylonjs/materials/sky/skyMaterial";
import type { EnvironmentDef, TimeOfDay, Weather } from "../tracks/TrackDefinitions";
import { WEATHER } from "./Weather";
import type { QualityPreset } from "./Quality";
import { waveNormalTexture } from "./Textures";
import { createVolcanoSky } from "./Lava";
import { createUnderwaterSky } from "./Underwater";
import { createSpaceSky } from "./SpaceShaders";
import { createSunsetSky } from "./SkyShaders";
import { SUN_DIR } from "../tracks/SpaceLayout";
import type { ShaderMaterial } from "@babylonjs/core";

interface Lighting {
  elevation: number;
  azimuth: number;
  sunColor: Color3;
  sunIntensity: number;
  skyColor: Color3;
  groundColor: Color3;
  ambient: number;
  fogColor: Color3;
  turbidity: number;
  rayleigh: number;
  exposure: number;
  /** Night: the directional light is the moon and the sky is drawn dark with stars. */
  night?: boolean;
}

const DEG = Math.PI / 180;

export const LIGHTING: Record<TimeOfDay, Lighting> = {
  morning: {
    elevation: 16 * DEG, azimuth: 70 * DEG, sunColor: new Color3(1, 0.86, 0.7), sunIntensity: 3.0,
    skyColor: new Color3(0.6, 0.72, 0.9), groundColor: new Color3(0.3, 0.27, 0.22), ambient: 0.55,
    fogColor: new Color3(0.78, 0.8, 0.82), turbidity: 6, rayleigh: 2, exposure: 1.0,
  },
  noon: {
    elevation: 58 * DEG, azimuth: 160 * DEG, sunColor: new Color3(1, 0.97, 0.92), sunIntensity: 3.4,
    skyColor: new Color3(0.55, 0.7, 0.95), groundColor: new Color3(0.32, 0.3, 0.24), ambient: 0.6,
    fogColor: new Color3(0.72, 0.8, 0.9), turbidity: 4, rayleigh: 1.6, exposure: 0.95,
  },
  sunset: {
    elevation: 5 * DEG, azimuth: 245 * DEG, sunColor: new Color3(1, 0.6, 0.36), sunIntensity: 2.6,
    skyColor: new Color3(0.55, 0.5, 0.65), groundColor: new Color3(0.28, 0.2, 0.16), ambient: 0.5,
    fogColor: new Color3(0.86, 0.62, 0.5), turbidity: 9, rayleigh: 3, exposure: 1.1,
  },
  night: {
    elevation: 38 * DEG, azimuth: 210 * DEG, sunColor: new Color3(0.62, 0.72, 1), sunIntensity: 0.32,
    skyColor: new Color3(0.2, 0.26, 0.42), groundColor: new Color3(0.05, 0.05, 0.06), ambient: 0.32,
    fogColor: new Color3(0.035, 0.05, 0.085), turbidity: 2, rayleigh: 0.5, exposure: 1.25, night: true,
  },
};

/**
 * Inside the volcano (any time of day): a smoky red sky, a weak red "sun"
 * through the ash, and strong orange light from below off the lava.
 */
const VOLCANO_LIGHTING: Lighting = {
  elevation: 55 * DEG, azimuth: 200 * DEG, sunColor: new Color3(1, 0.5, 0.3), sunIntensity: 1.1,
  skyColor: new Color3(0.55, 0.2, 0.1), groundColor: new Color3(1, 0.36, 0.1), ambient: 0.85,
  fogColor: new Color3(0.13, 0.05, 0.03), turbidity: 2, rayleigh: 1, exposure: 1.15,
};

/** Under the sea (any time of day): blue-green light from above, a thick blue haze. */
const OCEAN_LIGHTING: Lighting = {
  elevation: 72 * DEG, azimuth: 150 * DEG, sunColor: new Color3(0.62, 0.92, 1), sunIntensity: 1.7,
  skyColor: new Color3(0.25, 0.62, 0.78), groundColor: new Color3(0.08, 0.22, 0.25), ambient: 0.75,
  fogColor: new Color3(0.03, 0.2, 0.3), turbidity: 2, rayleigh: 1, exposure: 1.1,
};

/** In space: hard white sunlight from one side, almost no light from anywhere else. */
const SPACE_LIGHTING: Lighting = {
  elevation: Math.asin(SUN_DIR.y / Math.hypot(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z)),
  azimuth: Math.atan2(SUN_DIR.x, SUN_DIR.z),
  sunColor: new Color3(1, 0.96, 0.9), sunIntensity: 3.3,
  skyColor: new Color3(0.32, 0.36, 0.55), groundColor: new Color3(0.1, 0.12, 0.2), ambient: 0.5,
  fogColor: new Color3(0.004, 0.005, 0.014), turbidity: 2, rayleigh: 1, exposure: 1.05,
};

/** Unicorns: a big low sun at sunset, pink light all round, golden haze. */
const SKY_LIGHTING: Lighting = {
  elevation: 7 * DEG, azimuth: 250 * DEG, sunColor: new Color3(1, 0.68, 0.45), sunIntensity: 2.8,
  skyColor: new Color3(0.85, 0.55, 0.75), groundColor: new Color3(0.75, 0.55, 0.65), ambient: 0.7,
  fogColor: new Color3(1, 0.68, 0.6), turbidity: 2, rayleigh: 1, exposure: 1.05,
};

/** How dark it is: 0 in daylight, 1 at night (headlight strength). */
export const DARKNESS: Record<TimeOfDay, number> = { morning: 0, noon: 0, sunset: 0.2, night: 1 };

/** A night sky: a few thousand tiny stars and the moon, one draw call each, at infinite distance. */
function nightSky(scene: Scene, moonDir: Vector3): Mesh[] {
  const R = 600;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    // Upper hemisphere, denser near the zenith band like a faint milky way.
    const y = Math.pow(rnd(), 0.8) * 0.98 + 0.02;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    const c = new Vector3(Math.cos(a) * r, y, Math.sin(a) * r).scale(R);
    const big = rnd();
    const size = big > 0.985 ? 2.2 : big > 0.9 ? 1.4 : 0.9;
    const b = big > 0.985 ? 1 : 0.35 + rnd() * 0.5;
    // A small triangle facing the centre.
    const n = c.normalizeToNew();
    const t1 = Vector3.Cross(n, Math.abs(n.y) > 0.9 ? Vector3.Right() : Vector3.Up()).normalize();
    const t2 = Vector3.Cross(n, t1);
    const base = positions.length / 3;
    for (const [u, v] of [[0, 1], [0.87, -0.5], [-0.87, -0.5]]) {
      const p = c.add(t1.scale(u * size)).add(t2.scale(v * size));
      positions.push(p.x, p.y, p.z);
      const tint = rnd() * 0.15;
      colors.push(b * (1 - tint), b * (1 - tint * 0.4), b, 1);
    }
    indices.push(base, base + 1, base + 2);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.colors = colors;
  vd.indices = indices;
  const stars = new Mesh("stars", scene);
  vd.applyToMesh(stars);
  const mat = new StandardMaterial("starsMat", scene);
  mat.disableLighting = true;
  mat.emissiveColor = Color3.White();
  mat.backFaceCulling = false;
  mat.fogEnabled = false;
  stars.material = mat;
  stars.infiniteDistance = true;
  stars.isPickable = false;
  // Moon: a pale disc with a soft halo.
  const moon = MeshBuilder.CreateDisc("moon", { radius: 14, tessellation: 40 }, scene);
  const mm = new StandardMaterial("moonMat", scene);
  mm.disableLighting = true;
  mm.emissiveColor = new Color3(0.95, 0.95, 0.88);
  mm.fogEnabled = false;
  moon.material = mm;
  moon.position = moonDir.scale(R * 0.95);
  moon.lookAt(Vector3.Zero());
  moon.infiniteDistance = true;
  moon.isPickable = false;
  return [stars, moon];
}

export class Environment {
  readonly sun: DirectionalLight;
  readonly hemi: HemisphericLight;
  readonly skybox: Mesh;
  readonly sky: SkyMaterial;
  sea: Mesh | null = null;
  private seaMat: PBRMaterial | null = null;
  shadows: ShadowGenerator | CascadedShadowGenerator | null = null;
  private probe: ReflectionProbe | null = null;
  readonly lighting: Lighting;
  /** 0 in daylight .. 1 at night */
  readonly darkness: number;
  /** Light that follows the player's car at night (null by day or on the low preset) */
  readonly headlight: SpotLight | null = null;
  /** Volcano / ocean / space: the map's own sky (replaces the daylight sky) */
  readonly volcanoSky: ShaderMaterial | null = null;
  private time = 0;

  constructor(
    readonly scene: Scene,
    env: EnvironmentDef,
    timeOfDay: TimeOfDay,
    readonly quality: QualityPreset,
    weather: Weather = "clear",
  ) {
    // Overcast weather: weaker sun, greyer sky light and fog, denser haze.
    const volcanic = env.lavaLevel !== undefined;
    const underwater = env.waterSurface !== undefined;
    const space = !!env.space;
    const skyMap = !!env.sky;
    const base = volcanic ? VOLCANO_LIGHTING : underwater ? OCEAN_LIGHTING : space ? SPACE_LIGHTING : skyMap ? SKY_LIGHTING : LIGHTING[timeOfDay];
    const wl = WEATHER[volcanic || underwater || space || skyMap ? "clear" : weather];
    const grey = new Color3(0.58, 0.61, 0.66).scale(timeOfDay === "sunset" ? 0.75 : timeOfDay === "night" ? 0.12 : 1);
    const L = (this.lighting = {
      ...base,
      sunIntensity: base.sunIntensity * wl.sun,
      skyColor: Color3.Lerp(base.skyColor, grey, wl.grey),
      fogColor: Color3.Lerp(base.fogColor, grey, wl.grey),
      ambient: base.ambient * (1 + 0.25 * wl.grey),
      turbidity: base.turbidity + wl.grey * 14,
      exposure: base.exposure * (1 + 0.15 * wl.grey),
    });
    const sunDir = new Vector3(
      Math.cos(L.elevation) * Math.sin(L.azimuth),
      Math.sin(L.elevation),
      Math.cos(L.elevation) * Math.cos(L.azimuth),
    );

    // ---- Physically based sky (Preetham model)
    this.sky = new SkyMaterial("sky", scene);
    this.sky.backFaceCulling = false;
    this.sky.useSunPosition = true;
    this.sky.sunPosition = sunDir.scale(100);
    this.sky.turbidity = L.turbidity;
    this.sky.rayleigh = L.rayleigh;
    this.sky.luminance = 1 - wl.grey * 0.25;
    this.sky.mieCoefficient = 0.005;
    this.sky.mieDirectionalG = 0.82;
    this.sky.fogEnabled = false;
    if (L.night) {
      // The sun far below the horizon: a deep blue-black sky.
      this.sky.sunPosition = new Vector3(Math.sin(L.azimuth + Math.PI), -0.35, Math.cos(L.azimuth + Math.PI)).scale(100);
      this.sky.luminance = 0.12;
      this.sky.turbidity = 1.2;
      this.sky.rayleigh = 0.6;
    }
    // Must fit inside the camera far plane (corners are ~0.87 x size away).
    this.skybox = MeshBuilder.CreateBox("skyBox", { size: 1400 }, scene);
    this.skybox.material = this.sky;
    this.skybox.infiniteDistance = true;
    this.skybox.isPickable = false;
    this.darkness = DARKNESS[timeOfDay] * (L.night ? 1 : 1 + 0.5 * wl.grey);
    if (volcanic) {
      this.volcanoSky = createVolcanoSky(scene, quality.tier);
      this.skybox.material = this.volcanoSky;
      // Dark enough for the cars to drive with their lights on.
      this.darkness = 0.65;
    }
    if (underwater) {
      this.volcanoSky = createUnderwaterSky(scene, quality.tier, L.fogColor);
      this.skybox.material = this.volcanoSky;
      this.darkness = 0.55;
    }
    if (space) {
      this.volcanoSky = createSpaceSky(scene, quality.tier, sunDir);
      this.skybox.material = this.volcanoSky;
      // Black sky: the cars drive with their lights on.
      this.darkness = 0.5;
    }
    if (skyMap) {
      this.volcanoSky = createSunsetSky(scene, quality.tier, sunDir);
      this.skybox.material = this.volcanoSky;
      this.darkness = 0.1;
    }
    if (L.night) {
      for (const m of nightSky(scene, sunDir)) {
        // Hidden by clouds, fog and snow.
        m.visibility = Math.max(0, 1 - wl.grey * 1.4);
        if (m.visibility === 0) m.setEnabled(false);
      }
    }

    // ---- Lights
    this.sun = new DirectionalLight("sun", sunDir.negate(), scene);
    this.sun.diffuse = L.sunColor;
    this.sun.specular = L.sunColor;
    this.sun.intensity = L.sunIntensity;
    this.hemi = new HemisphericLight("skyLight", new Vector3(0, 1, 0), scene);
    this.hemi.diffuse = L.skyColor;
    this.hemi.groundColor = L.groundColor;
    this.hemi.specular = Color3.Black();
    this.hemi.intensity = L.ambient;

    // ---- Atmosphere
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = env.fogDensity * (timeOfDay === "morning" && !volcanic && !underwater && !space && !skyMap ? 1.4 : 1) * wl.fog;
    scene.fogColor = L.fogColor;
    scene.clearColor = new Color4(L.fogColor.r, L.fogColor.g, L.fogColor.b, 1);
    scene.ambientColor = new Color3(0.1, 0.1, 0.1);

    // ---- The player's headlights: a real light on the road at night. Made
    // now (before the scenery materials are compiled and frozen) so every
    // material includes it; off on the low preset (cars draw a light pool).
    // Also in the dark worlds (volcano, underwater), not only at night. A low
    // exponent spreads the light to the sides instead of a bright centre spot.
    if ((L.night || this.darkness >= 0.5) && quality.tier !== "low") {
      const spot = new SpotLight("headlights", new Vector3(0, 1, 0), new Vector3(0, -0.1, 1), 2.1, 1.6, scene);
      spot.diffuse = new Color3(1, 0.94, 0.84);
      spot.specular = new Color3(0.6, 0.57, 0.5);
      spot.falloffType = Light.FALLOFF_STANDARD;
      spot.range = 170;
      spot.intensity = 0;
      this.headlight = spot;
    }

    // ---- Image-based lighting: render the sky once into a cube map
    this.probe = new ReflectionProbe("envProbe", quality.tier === "low" ? 64 : 128, scene, true, true);
    this.probe.renderList!.push(this.skybox);
    this.probe.refreshRate = 0; // RENDER_ONCE
    scene.environmentTexture = this.probe.cubeTexture;
    scene.environmentIntensity = L.night ? 0.6 : volcanic ? 0.75 : space ? 0.7 : 0.9;

    // ---- Shadows
    if (quality.shadows === "cascaded") {
      const csm = new CascadedShadowGenerator(quality.shadowMapSize, this.sun);
      csm.numCascades = 3;
      csm.lambda = 0.9;
      csm.shadowMaxZ = 260;
      csm.stabilizeCascades = true;
      csm.usePercentageCloserFiltering = true;
      csm.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      csm.depthClamp = true;
      csm.bias = 0.004;
      csm.normalBias = 0.02;
      this.shadows = csm;
    } else if (quality.shadows === "basic") {
      this.sun.autoUpdateExtends = false;
      this.sun.autoCalcShadowZBounds = false;
      this.sun.shadowMinZ = 1;
      this.sun.shadowMaxZ = 500;
      this.sun.orthoLeft = -45;
      this.sun.orthoRight = 45;
      this.sun.orthoTop = 45;
      this.sun.orthoBottom = -45;
      const sg = new ShadowGenerator(quality.shadowMapSize, this.sun);
      sg.usePercentageCloserFiltering = true;
      sg.filteringQuality = ShadowGenerator.QUALITY_LOW;
      sg.bias = 0.002;
      sg.normalBias = 0.02;
      this.shadows = sg;
    }

    // ---- Sea
    if (env.seaLevel !== null) {
      const sea = MeshBuilder.CreateGround("sea", { width: 9000, height: 9000, subdivisions: 2 }, scene);
      sea.position.y = env.seaLevel;
      const m = new PBRMaterial("seaMat", scene);
      m.albedoColor = env.terrain === "antarctic" ? new Color3(0.01, 0.05, 0.09) : new Color3(0.02, 0.12, 0.16);
      m.metallic = 0;
      m.roughness = 0.07;
      m.reflectivityColor = new Color3(0.4, 0.4, 0.4);
      const waves = waveNormalTexture(scene, quality.tier === "low" ? 128 : 256);
      waves.uScale = 600;
      waves.vScale = 600;
      m.bumpTexture = waves;
      m.bumpTexture.level = 0.45;
      m.environmentIntensity = 1.1;
      sea.material = m;
      sea.isPickable = false;
      sea.receiveShadows = false;
      this.sea = sea;
      this.seaMat = m;
    }
  }

  get sunDirection(): Vector3 {
    return this.sun.direction;
  }

  addShadowCaster(mesh: AbstractMesh, includeChildren = true): void {
    if (!this.shadows) return;
    if (this.shadows instanceof CascadedShadowGenerator) this.shadows.addShadowCaster(mesh, includeChildren);
    else this.shadows.addShadowCaster(mesh, includeChildren);
  }

  /** Materials changed every frame: these must not be frozen. */
  get animatedMaterials(): Material[] {
    return [this.sky, ...(this.seaMat ? [this.seaMat] : []), ...(this.volcanoSky ? [this.volcanoSky] : [])];
  }

  /** Keeps the shadow map around the player and animates the water. */
  update(dt: number, focus: Vector3): void {
    this.time += dt;
    this.volcanoSky?.setFloat("time", this.time);
    if (this.seaMat?.bumpTexture) {
      const t = this.seaMat.bumpTexture as unknown as { uOffset: number; vOffset: number };
      t.uOffset = this.time * 0.004;
      t.vOffset = this.time * 0.0025;
    }
    if (this.shadows && !(this.shadows instanceof CascadedShadowGenerator)) {
      this.sun.position.copyFrom(focus.subtract(this.sun.direction.scale(200)));
    }
  }

  dispose(): void {
    this.probe?.dispose();
  }
}
