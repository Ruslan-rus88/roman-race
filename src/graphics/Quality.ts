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
  /** Metres beyond which cars drop their tiny parts (twice that: small parts too) */
  carDetailDistance: number;
}

export const PRESETS: Record<Tier, QualityPreset> = {
  low: {
    tier: "low", maxPixelRatio: 1, minRenderScale: 0.5, shadows: "off", shadowMapSize: 512, terrainResolution: 110,
    vegetationScale: 0.3, textureSize: 256, bloom: false, fxaa: true, ssao: false, motionBlur: false, seaReflections: false,
    particles: 0.4, skidmarkCapacity: 600, viewDistance: 900, opponentsCap: 4, carDetailDistance: 20,
  },
  medium: {
    tier: "medium", maxPixelRatio: 1.5, minRenderScale: 0.6, shadows: "basic", shadowMapSize: 1024, terrainResolution: 160,
    vegetationScale: 0.6, textureSize: 512, bloom: true, fxaa: true, ssao: false, motionBlur: false, seaReflections: false,
    particles: 0.7, skidmarkCapacity: 1200, viewDistance: 1300, opponentsCap: 6, carDetailDistance: 30,
  },
  high: {
    tier: "high", maxPixelRatio: 2, minRenderScale: 0.7, shadows: "cascaded", shadowMapSize: 2048, terrainResolution: 220,
    vegetationScale: 1, textureSize: 1024, bloom: true, fxaa: true, ssao: false, motionBlur: false, seaReflections: true,
    particles: 1, skidmarkCapacity: 2400, viewDistance: 1800, opponentsCap: 7, carDetailDistance: 45,
  },
  ultra: {
    tier: "ultra", maxPixelRatio: 2, minRenderScale: 0.8, shadows: "cascaded", shadowMapSize: 4096, terrainResolution: 280,
    vegetationScale: 1.4, textureSize: 1024, bloom: true, fxaa: true, ssao: true, motionBlur: true, seaReflections: true,
    particles: 1.2, skidmarkCapacity: 4000, viewDistance: 2200, opponentsCap: 7, carDetailDistance: 70,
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
  // Integrated laptop graphics (Intel UHD/Iris, AMD Radeon "Graphics"/Vega)
  // share memory bandwidth with the CPU: High runs them at 30-40 fps.
  const integrated = !strongGpu && /intel|iris|uhd|radeon(tm) graphics|radeon graphics|vega|mali|adreno/.test(gpu);
  if (mobile) {
    if (weakGpu || cores <= 4 || mem <= 3) return "low";
    return "medium";
  }
  if (weakGpu) return "low";
  if (integrated) return "medium";
  if (strongGpu && cores >= 8) return "ultra";
  return "high";
}

/**
 * Dynamic resolution: picks the render scale that holds 60 fps.
 *
 * Changing the scale reallocates every post-processing buffer, a freeze of
 * up to a second on integrated GPUs. So the scale only changes while the
 * countdown runs (nothing moves yet) or the game is paused. During the race a
 * frame rate that stays low only queues a lower scale for the next of those
 * moments.
 */
export class DynamicResolution {
  scale = 1;
  private samples: number[] = [];
  private settle = 0;
  private calibrating = 0;
  private strikes = 0;
  /** Lower scale wanted during the race, applied at the next safe moment */
  private deferred: number | null = null;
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
    this.deferred = null;
    this.apply();
  }

  /** Start of a race: measure for a couple of seconds, then set the scale once. */
  calibrate(): void {
    this.applyDeferred();
    this.samples = [];
    this.settle = 20;
    this.calibrating = 140;
    this.strikes = 0;
  }

  /** A moment when a freeze goes unnoticed (pause menu): apply a queued change. */
  applyDeferred(): void {
    if (this.deferred === null) return;
    const next = this.deferred;
    this.deferred = null;
    if (Math.abs(next - this.scale) > 0.01) {
      this.scale = next;
      this.apply();
    }
  }

  private apply(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio);
    this.engine.setHardwareScalingLevel(1 / (dpr * this.scale));
    this.samples = [];
    this.settle = 45;
  }

  private median(): number {
    const sorted = this.samples.sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  /** Call once per frame with the frame time in ms. */
  update(frameMs: number): void {
    if (!this.enabled) return;
    if (this.settle > 0) {
      this.settle--;
      return;
    }
    this.samples.push(frameMs);
    if (this.calibrating > 0) {
      if (--this.calibrating > 0) return;
      // GPU time grows with the pixel count (scale²): aim for 14.5 ms.
      const ideal = this.scale * Math.sqrt(14.5 / Math.max(1, this.median()));
      const next = Math.max(this.preset.minRenderScale, Math.min(1, Math.floor(ideal * 10 + 0.25) / 10));
      this.samples = [];
      if (Math.abs(next - this.scale) > 0.01) {
        this.scale = next;
        this.apply();
      }
      return;
    }
    if (this.samples.length < 90) return;
    const median = this.median();
    this.samples = [];
    const current = this.deferred ?? this.scale;
    if (median > 21 && current > this.preset.minRenderScale + 1e-6) {
      if (++this.strikes < 2) return;
      this.strikes = 0;
      this.deferred = Math.max(this.preset.minRenderScale, Math.round((current - 0.1) * 10) / 10);
    } else this.strikes = 0;
  }

  /** Render scales this controller can choose. */
  private levels(): number[] {
    const out: number[] = [];
    for (let k = 1; k >= this.preset.minRenderScale - 1e-6; k = Math.round((k - 0.1) * 100) / 100) out.push(k);
    return out;
  }

  /** Renders once at every level (compiles the size-dependent blur shaders), then restores the scale. */
  prewarm(render: () => void): void {
    const keep = this.scale;
    for (const k of this.levels()) {
      if (k === keep) continue;
      this.scale = k;
      this.apply();
      render();
    }
    this.scale = keep;
    this.apply();
  }
}
