import type { Material } from "@babylonjs/core";
import { Color4, DynamicTexture, VertexBuffer, Mesh, MeshBuilder, ParticleSystem, Scene, StandardMaterial, Texture, Vector3, Color3 } from "@babylonjs/core";
import { fbm } from "../core/Noise";
import type { Weather } from "../tracks/TrackDefinitions";
import type { QualityPreset } from "./Quality";

/** How each weather changes light, fog, grip and the sky. */
export interface WeatherLook {
  /** Multiplier on the sun's intensity */
  sun: number;
  /** Multiplier on fog density */
  fog: number;
  /** How far the fog/sky colours move toward overcast grey 0..1 */
  grey: number;
  /** Cloud cover 0..1 and cloud darkness 0..1 */
  clouds: number;
  cloudDark: number;
  /** Road wetness for the tire model 0..1 */
  wetness: number;
  /** Extra grip multiplier (snow) */
  grip: number;
}

export const WEATHER: Record<Weather, WeatherLook> = {
  clear: { sun: 1, fog: 1, grey: 0, clouds: 0.18, cloudDark: 0, wetness: 0, grip: 1 },
  cloudy: { sun: 0.55, fog: 1.4, grey: 0.35, clouds: 0.62, cloudDark: 0.25, wetness: 0, grip: 1 },
  rain: { sun: 0.22, fog: 2.6, grey: 0.75, clouds: 0.95, cloudDark: 0.6, wetness: 1, grip: 1 },
  fog: { sun: 0.35, fog: 6, grey: 0.6, clouds: 0.8, cloudDark: 0.3, wetness: 0.3, grip: 1 },
  snow: { sun: 0.3, fog: 3.2, grey: 0.7, clouds: 0.95, cloudDark: 0.35, wetness: 0.6, grip: 0.88 },
};

export const WEATHER_NAMES: Record<Weather, string> = {
  clear: "Clear",
  cloudy: "Cloudy",
  rain: "Rain",
  fog: "Fog",
  snow: "Snow",
};

/** Tileable cloud texture: white with alpha from fractal noise. */
function cloudTexture(scene: Scene, cover: number, dark: number): DynamicTexture {
  const w = 512;
  const h = 256;
  const tex = new DynamicTexture("clouds", { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(w, h);
  const threshold = 1 - cover;
  for (let y = 0; y < h; y++) {
    // Fewer clouds straight overhead looks odd on a dome: keep the density even.
    for (let x = 0; x < w; x++) {
      const n = fbm((x / w) * 8, (y / h) * 4, 5, 911, 8);
      const a = Math.max(0, Math.min(1, (n - threshold * 0.75) / 0.22));
      const shade = 255 * (1 - dark * 0.55 - (1 - n) * 0.2);
      const i = (y * w + x) * 4;
      img.data[i] = shade;
      img.data[i + 1] = shade;
      img.data[i + 2] = shade * 1.02;
      img.data[i + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update(true);
  tex.hasAlpha = true;
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  return tex;
}

function streakTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture("rainStreak", { width: 16, height: 64 }, scene, false);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.5, "rgba(230,236,245,0.9)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.clearRect(0, 0, 16, 64);
  ctx.fillStyle = g;
  ctx.fillRect(6, 0, 4, 64);
  tex.update(true);
  tex.hasAlpha = true;
  return tex;
}

/** Cloud dome and precipitation that follows the camera. */
export class WeatherFx {
  readonly look: WeatherLook;
  private readonly dome: Mesh;
  private readonly particles: ParticleSystem | null = null;
  private readonly emitter = new Vector3();
  private readonly cloudTex: DynamicTexture;
  private time = 0;

  constructor(
    readonly scene: Scene,
    readonly weather: Weather,
    quality: QualityPreset,
    particleTexture: Texture,
    skyTint: Color3,
    /** Cloud brightness (dark at night) */
    cloudLight = 1,
  ) {
    const look = (this.look = WEATHER[weather]);
    // ---- Cloud dome (drawn right after the sky, never fogged)
    this.cloudTex = cloudTexture(scene, look.clouds, look.cloudDark);
    const mat = new StandardMaterial("cloudMat", scene);
    mat.diffuseTexture = this.cloudTex;
    mat.opacityTexture = this.cloudTex;
    mat.emissiveColor = new Color3(0.92, 0.92, 0.95).multiply(skyTint.scale(0.35).add(new Color3(0.65, 0.65, 0.65))).scale(cloudLight);
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    mat.useAlphaFromDiffuseTexture = true;
    // Inside the sky box (half-size 700 m). Clouds fade out toward the horizon.
    this.dome = MeshBuilder.CreateSphere("cloudDome", { diameter: 1300, segments: 24, slice: 0.5, sideOrientation: Mesh.BACKSIDE }, scene);
    this.dome.scaling.y = 0.28;
    const pos = this.dome.getVerticesData(VertexBuffer.PositionKind)!;
    const cols: number[] = [];
    for (let i = 0; i < pos.length; i += 3) {
      const f = Math.max(0, Math.min(1, pos[i + 1] / 650 / 0.35));
      cols.push(1, 1, 1, f * f * (3 - 2 * f));
    }
    this.dome.setVerticesData(VertexBuffer.ColorKind, cols);
    this.dome.hasVertexAlpha = true;
    this.dome.material = mat;
    this.dome.infiniteDistance = true;
    this.dome.isPickable = false;
    this.dome.alphaIndex = 0;
    this.dome.applyFog = false;

    // ---- Precipitation
    if (weather === "rain" || weather === "snow") {
      const rain = weather === "rain";
      const scale = quality.tier === "low" ? 0.35 : quality.tier === "medium" ? 0.6 : 1;
      const ps = new ParticleSystem(rain ? "rain" : "snow", Math.round((rain ? 6000 : 4000) * scale), scene);
      ps.particleTexture = rain ? streakTexture(scene) : particleTexture;
      ps.emitter = this.emitter;
      ps.minEmitBox = new Vector3(-28, rain ? 0 : -4, -28);
      ps.maxEmitBox = new Vector3(28, rain ? 6 : 10, 28);
      if (rain) {
        ps.direction1 = new Vector3(-0.08, -1, -0.04);
        ps.direction2 = new Vector3(0.08, -1, 0.04);
        ps.minEmitPower = 20;
        ps.maxEmitPower = 26;
        ps.minLifeTime = 0.75;
        ps.maxLifeTime = 1.0;
        ps.minSize = 0.035;
        ps.maxSize = 0.05;
        ps.minScaleY = 14;
        ps.maxScaleY = 20;
        ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
        ps.color1 = new Color4(0.75, 0.78, 0.85, 0.45);
        ps.color2 = new Color4(0.85, 0.88, 0.95, 0.3);
        ps.emitRate = 5200 * scale;
      } else {
        ps.direction1 = new Vector3(-0.6, -1, -0.4);
        ps.direction2 = new Vector3(0.6, -1, 0.4);
        ps.minEmitPower = 1.5;
        ps.maxEmitPower = 2.6;
        ps.minLifeTime = 5;
        ps.maxLifeTime = 7;
        ps.minSize = 0.06;
        ps.maxSize = 0.13;
        ps.color1 = new Color4(1, 1, 1, 0.9);
        ps.color2 = new Color4(0.9, 0.92, 1, 0.7);
        ps.emitRate = 700 * scale;
      }
      ps.colorDead = new Color4(1, 1, 1, 0);
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.updateSpeed = 1 / 60;
      ps.preWarmCycles = rain ? 60 : 300;
      ps.preWarmStepOffset = 1;
      ps.start();
      this.particles = ps;
    }
  }

  /** Materials changed every frame (drifting clouds): these must not be frozen. */
  get animatedMaterials(): Material[] {
    return this.dome.material ? [this.dome.material] : [];
  }

  /** Keeps the rain/snow around the viewer and drifts the clouds. */
  /** No clouds (worlds with a sky of their own: inside the volcano, under the sea). */
  hideClouds(): void {
    this.dome.setEnabled(false);
  }

  update(dt: number, cameraPos: Vector3, forward: Vector3): void {
    this.time += dt;
    this.emitter.set(cameraPos.x + forward.x * 10, cameraPos.y + (this.weather === "rain" ? 14 : 6), cameraPos.z + forward.z * 10);
    this.cloudTex.uOffset = this.time * 0.0012;
  }

  dispose(): void {
    this.particles?.dispose();
    this.dome.dispose();
  }
}
