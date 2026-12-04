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
  Vector3,
  type AbstractMesh,
} from "@babylonjs/core";
import { SkyMaterial } from "@babylonjs/materials/sky/skyMaterial";
import type { EnvironmentDef, TimeOfDay, Weather } from "../tracks/TrackDefinitions";
import { WEATHER } from "./Weather";
import type { QualityPreset } from "./Quality";
import { waveNormalTexture } from "./Textures";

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
};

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
  private time = 0;

  constructor(
    readonly scene: Scene,
    env: EnvironmentDef,
    timeOfDay: TimeOfDay,
    readonly quality: QualityPreset,
    weather: Weather = "clear",
  ) {
    // Overcast weather: weaker sun, greyer sky light and fog, denser haze.
    const base = LIGHTING[timeOfDay];
    const wl = WEATHER[weather];
    const grey = new Color3(0.58, 0.61, 0.66).scale(timeOfDay === "sunset" ? 0.75 : 1);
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
    // Must fit inside the camera far plane (corners are ~0.87 x size away).
    this.skybox = MeshBuilder.CreateBox("skyBox", { size: 1400 }, scene);
    this.skybox.material = this.sky;
    this.skybox.infiniteDistance = true;
    this.skybox.isPickable = false;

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
    scene.fogDensity = env.fogDensity * (timeOfDay === "morning" ? 1.4 : 1) * wl.fog;
    scene.fogColor = L.fogColor;
    scene.clearColor = new Color4(L.fogColor.r, L.fogColor.g, L.fogColor.b, 1);
    scene.ambientColor = new Color3(0.1, 0.1, 0.1);

    // ---- Image-based lighting: render the sky once into a cube map
    this.probe = new ReflectionProbe("envProbe", quality.tier === "low" ? 64 : 128, scene, true, true);
    this.probe.renderList!.push(this.skybox);
    this.probe.refreshRate = 0; // RENDER_ONCE
    scene.environmentTexture = this.probe.cubeTexture;
    scene.environmentIntensity = 0.9;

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

  /** Keeps the shadow map around the player and animates the water. */
  update(dt: number, focus: Vector3): void {
    this.time += dt;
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
