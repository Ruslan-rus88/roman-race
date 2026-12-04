import type { AbstractEngine } from "@babylonjs/core";
import type { QualityTier } from "../save/SaveManager";

export type Tier = Exclude<QualityTier, "auto">;

export interface QualityPreset {
  tier: Tier;
  /** Largest allowed render scale (1 = native CSS pixels * this) */
  maxPixelRatio: number;
  /** Lowest render scale the dynamic resolution may drop to */
  minRenderScale: number;
  shadows: "off" | "basic" | "cascaded";
  shadowMapSize: number;
  terrainResolution: number;
  vegetationScale: number;
  textureSize: number;
  bloom: boolean;
  fxaa: boolean;
  ssao: boolean;
  motionBlur: boolean;
  seaReflections: boolean;
  particles: number;
  skidmarkCapacity: number;
  viewDistance: number;
  opponentsCap: number;
}

export const PRESETS: Record<Tier, QualityPreset> = {
  low: {
    tier: "low", maxPixelRatio: 1, minRenderScale: 0.5, shadows: "off", shadowMapSize: 512, terrainResolution: 110,
    vegetationScale: 0.3, textureSize: 256, bloom: false, fxaa: true, ssao: false, motionBlur: false, seaReflections: false,
    particles: 0.4, skidmarkCapacity: 600, viewDistance: 900, opponentsCap: 4,
  },
  medium: {
    tier: "medium", maxPixelRatio: 1.5, minRenderScale: 0.6, shadows: "basic", shadowMapSize: 1024, terrainResolution: 160,
    vegetationScale: 0.6, textureSize: 512, bloom: true, fxaa: true, ssao: false, motionBlur: false, seaReflections: false,
    particles: 0.7, skidmarkCapacity: 1200, viewDistance: 1300, opponentsCap: 6,
  },
  high: {
    tier: "high", maxPixelRatio: 2, minRenderScale: 0.7, shadows: "cascaded", shadowMapSize: 2048, terrainResolution: 220,
    vegetationScale: 1, textureSize: 1024, bloom: true, fxaa: true, ssao: false, motionBlur: false, seaReflections: true,
    particles: 1, skidmarkCapacity: 2400, viewDistance: 1800, opponentsCap: 7,
  },
  ultra: {
    tier: "ultra", maxPixelRatio: 2, minRenderScale: 0.8, shadows: "cascaded", shadowMapSize: 4096, terrainResolution: 280,
    vegetationScale: 1.4, textureSize: 1024, bloom: true, fxaa: true, ssao: true, motionBlur: true, seaReflections: true,
    particles: 1.2, skidmarkCapacity: 4000, viewDistance: 2200, opponentsCap: 7,
  },
};

export const isMobileDevice = (): boolean =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

/** Picks a starting tier from the device and the GPU name. */
export function detectTier(engine: AbstractEngine): Tier {
  const mobile = isMobileDevice();
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  let gpu = "";
  try {
    const info = (engine as AbstractEngine & { getGlInfo?: () => { renderer: string } }).getGlInfo?.();
    gpu = (info?.renderer ?? "").toLowerCase();
  } catch {
    gpu = "";
  }
  const weakGpu = /mali-[gt][0-9]{2}\b|adreno \(tm\) [3-5]|powervr|intel\(r\) hd graphics [2-5]|swiftshader|llvmpipe/.test(gpu);
  const strongGpu = /rtx|radeon rx|apple m[1-9]|geforce gtx 1[0-9]{3}|arc a/.test(gpu);
  if (mobile) {
    if (weakGpu || cores <= 4 || mem <= 3) return "low";
    return "medium";
  }
  if (weakGpu) return "low";
  if (strongGpu && cores >= 8) return "ultra";
  return "high";
}

/**
 * Dynamic resolution: lowers the render scale when the frame rate drops and
 * raises it again when there is headroom. Targets 60 fps.
 */
export class DynamicResolution {
  scale = 1;
  private acc = 0;
  private frames = 0;
  private cooldown = 0;
  enabled = true;

  constructor(
    private readonly engine: AbstractEngine,
    private preset: QualityPreset,
  ) {
    this.apply();
  }

  setPreset(p: QualityPreset): void {
    this.preset = p;
    this.scale = 1;
    this.apply();
  }

  private apply(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio);
    this.engine.setHardwareScalingLevel(1 / (dpr * this.scale));
  }

  /** Call once per frame with the frame time in ms. */
  update(frameMs: number): void {
    if (!this.enabled) return;
    this.acc += frameMs;
    this.frames++;
    if (this.cooldown > 0) this.cooldown--;
    if (this.frames < 45) return;
    const avg = this.acc / this.frames;
    this.acc = 0;
    this.frames = 0;
    if (this.cooldown > 0) return;
    if (avg > 19 && this.scale > this.preset.minRenderScale) {
      this.scale = Math.max(this.preset.minRenderScale, this.scale - 0.1);
      this.apply();
      this.cooldown = 3;
    } else if (avg < 14.5 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.05);
      this.apply();
      this.cooldown = 6;
    }
  }
}
