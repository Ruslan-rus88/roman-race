import {
  Camera,
  DefaultRenderingPipeline,
  ImageProcessingConfiguration,
  MotionBlurPostProcess,
  SSAO2RenderingPipeline,
  Scene,
} from "@babylonjs/core";
import type { QualityPreset } from "./Quality";

export class PostFX {
  readonly pipeline: DefaultRenderingPipeline | null;
  private ssao: SSAO2RenderingPipeline | null = null;
  private motionBlur: MotionBlurPostProcess | null = null;

  constructor(
    readonly scene: Scene,
    camera: Camera,
    q: QualityPreset,
    exposure: number,
  ) {
    const ip = scene.imageProcessingConfiguration;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = exposure;
    ip.contrast = 1.12;

    if (q.tier === "low") {
      this.pipeline = null;
      return;
    }
    // HDR buffers double the bandwidth of every pass: worth it only on
    // discrete GPUs (High/Ultra). Medium (integrated GPUs) renders in LDR.
    const p = new DefaultRenderingPipeline("post", q.tier !== "medium", scene, [camera]);
    p.samples = 1;
    p.fxaaEnabled = q.fxaa;
    p.bloomEnabled = q.bloom;
    p.bloomThreshold = 0.85;
    p.bloomWeight = 0.22;
    // Bloom is the costliest pass on integrated GPUs: smaller kernel and
    // buffer below Ultra (the glow looks the same at speed).
    p.bloomKernel = q.tier === "ultra" ? 48 : 32;
    p.bloomScale = q.tier === "ultra" ? 0.5 : q.tier === "high" ? 0.4 : 0.3;
    p.sharpenEnabled = q.tier === "ultra";
    p.sharpen.edgeAmount = 0.25;
    p.imageProcessingEnabled = true;
    p.imageProcessing.toneMappingEnabled = true;
    p.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    p.imageProcessing.exposure = exposure;
    p.imageProcessing.contrast = 1.12;
    p.imageProcessing.vignetteEnabled = true;
    p.imageProcessing.vignetteWeight = 1.4;
    p.imageProcessing.vignetteStretch = 0.3;
    p.grainEnabled = q.tier === "ultra";
    p.grain.intensity = 4;
    p.grain.animated = true;
    p.chromaticAberrationEnabled = q.tier === "ultra";
    p.chromaticAberration.aberrationAmount = 8;
    this.pipeline = p;

    if (q.ssao) {
      try {
        const ssao = new SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 0.5 }, [camera]);
        ssao.radius = 1.6;
        ssao.totalStrength = 0.9;
        ssao.samples = 12;
        ssao.maxZ = 120;
        this.ssao = ssao;
      } catch {
        this.ssao = null;
      }
    }
    if (q.motionBlur) {
      this.motionBlur = new MotionBlurPostProcess("motionBlur", scene, 1.0, camera);
      this.motionBlur.motionStrength = 0.35;
      this.motionBlur.motionBlurSamples = 16;
    }
  }

  /** Reduced motion turns the blur off (only exists on tiers that have it). */
  setMotionBlur(on: boolean): void {
    if (this.motionBlur) this.motionBlur.motionStrength = on ? 0.35 : 0;
  }

  dispose(): void {
    this.ssao?.dispose();
    this.motionBlur?.dispose();
    this.pipeline?.dispose();
  }
}
