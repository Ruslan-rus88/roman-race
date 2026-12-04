import { DynamicTexture, Scene, Texture } from "@babylonjs/core";
import { fbm, mulberry32, valueNoise } from "../core/Noise";

/**
 * Procedural textures drawn on a canvas at startup: no downloads needed.
 * Each generator returns an albedo map and (optionally) a normal map derived
 * from a height field with a Sobel filter.
 */

type Rgb = [number, number, number];

function makeTexture(scene: Scene, name: string, size: number, pixels: Uint8ClampedArray, srgb = true): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  img.data.set(pixels);
  ctx.putImageData(img, 0, 0);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  tex.gammaSpace = srgb;
  return tex;
}

/** Tileable normal map from a height field (values 0..1). */
function normalFromHeight(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const h = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x - 1, y) - h(x - 1, y + 1)) * strength;
      const dy = (h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x, y - 1) - h(x + 1, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out[i] = (-dx / len) * 127.5 + 127.5;
      out[i + 1] = (-dy / len) * 127.5 + 127.5;
      out[i + 2] = (1 / len) * 127.5 + 127.5;
      out[i + 3] = 255;
    }
  }
  return out;
}

export interface TextureSet {
  albedo: DynamicTexture;
  normal?: DynamicTexture;
}

/** Asphalt with aggregate speckles, darker tire-worn band and white edge lines. Covers the full road width (u) x one road width (v). */
export function asphaltTexture(scene: Scene, size = 512): TextureSet {
  const rnd = mulberry32(7);
  const px = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const period = 32;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = fbm((x / size) * period, (y / size) * period, 4, 3, period);
      const fine = valueNoise(x * 0.9, y * 0.9, 11);
      let g = 0.2 + n * 0.09 + (fine - 0.5) * 0.06;
      if (rnd() < 0.05) g += 0.06 + rnd() * 0.08; // light aggregate stones
      // Darker rubbered-in band where cars drive.
      const band = Math.exp(-(((u - 0.5) / 0.22) ** 2));
      g *= 1 - band * 0.18;
      let r = g;
      let gg = g;
      let b = g * 1.04;
      // White edge lines.
      if ((u > 0.035 && u < 0.055) || (u > 0.945 && u < 0.965)) {
        const wear = 0.85 + fbm(x * 0.05, y * 0.05, 2, 9) * 0.15;
        r = gg = b = 0.82 * wear;
      }
      const i = (y * size + x) * 4;
      px[i] = r * 255;
      px[i + 1] = gg * 255;
      px[i + 2] = b * 255;
      px[i + 3] = 255;
      height[y * size + x] = n * 0.6 + fine * 0.4;
    }
  }
  return {
    albedo: makeTexture(scene, "asphalt", size, px),
    normal: makeTexture(scene, "asphaltN", size, normalFromHeight(height, size, 2.2), false),
  };
}

/**
 * Hard race ice: pale blue with clear, deeper-blue patches, a web of fine
 * cracks, frost blown along the edges and blue painted edge lines.
 * Tileable along the road (v); u runs across it.
 */
export function iceRoadTexture(scene: Scene, size = 512): TextureSet {
  const px = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const period = 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const fx = (x / size) * period;
      const fy = (y / size) * period;
      const n = fbm(fx, fy, 4, 41, period);
      const clear = Math.min(1, Math.max(0, (0.42 - fbm(fx * 0.5, fy * 0.5, 3, 43, period / 2)) * 5));
      // Cracks: thin lines where two noise fields cross their middle value.
      const c1 = Math.abs(fbm(fx * 1.25, fy * 1.25, 3, 47, period * 1.25) - 0.5);
      const c2 = Math.abs(fbm(fx * 2.5, fy * 2.5, 2, 53, period * 2.5) - 0.5);
      const crack = Math.max(Math.max(0, 1 - c1 / 0.012), Math.max(0, 1 - c2 / 0.008) * 0.6);
      let r = 0.74 + n * 0.12;
      let g = 0.84 + n * 0.09;
      let b = 0.93 + n * 0.06;
      // Clear ice shows the dark water-blue depth below.
      r += (0.42 - r) * clear * 0.7;
      g += (0.6 - g) * clear * 0.7;
      b += (0.78 - b) * clear * 0.7;
      // Polished racing line: slightly smoother and darker in the middle.
      const band = Math.exp(-(((u - 0.5) / 0.25) ** 2));
      r *= 1 - band * 0.06;
      g *= 1 - band * 0.04;
      // Frost and powder snow blown along both edges.
      const edge = Math.max(0, 1 - Math.min(u, 1 - u) / 0.12) * (0.6 + valueNoise(x * 0.08, y * 0.02, 59) * 0.4);
      r += (0.97 - r) * edge;
      g += (0.98 - g) * edge;
      b += (1.0 - b) * edge;
      r *= 1 - crack * 0.35;
      g *= 1 - crack * 0.25;
      b *= 1 - crack * 0.12;
      // Blue painted edge lines.
      if ((u > 0.035 && u < 0.055) || (u > 0.945 && u < 0.965)) {
        const wear = 0.8 + fbm(x * 0.05, y * 0.05, 2, 9) * 0.2;
        r = 0.12 * wear + 0.2;
        g = 0.32 * wear + 0.15;
        b = 0.72 * wear + 0.1;
      }
      const i = (y * size + x) * 4;
      px[i] = Math.min(1, r) * 255;
      px[i + 1] = Math.min(1, g) * 255;
      px[i + 2] = Math.min(1, b) * 255;
      px[i + 3] = 255;
      height[y * size + x] = n * 0.5 - crack * 0.5 + edge * 0.3;
    }
  }
  return {
    albedo: makeTexture(scene, "iceRoad", size, px),
    normal: makeTexture(scene, "iceRoadN", size, normalFromHeight(height, size, 1.6), false),
  };
}

/** Tileable grass / ground detail. */
export function grassTexture(scene: Scene, base: Rgb, size = 256): TextureSet {
  const px = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const period = 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm((x / size) * period, (y / size) * period, 5, 21, period);
      const blades = valueNoise(x * 1.7, y * 0.6, 5);
      const k = 0.75 + n * 0.45 + (blades - 0.5) * 0.18;
      const i = (y * size + x) * 4;
      px[i] = base[0] * k * 255;
      px[i + 1] = base[1] * (k + 0.05) * 255;
      px[i + 2] = base[2] * k * 255;
      px[i + 3] = 255;
      height[y * size + x] = n * 0.7 + blades * 0.3;
    }
  }
  return {
    albedo: makeTexture(scene, "grass", size, px),
    normal: makeTexture(scene, "grassN", size, normalFromHeight(height, size, 1.5), false),
  };
}

/** Grayscale detail texture (multiplied with terrain vertex colors). */
export function detailTexture(scene: Scene, size = 256): TextureSet {
  const px = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const period = 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm((x / size) * period, (y / size) * period, 5, 41, period);
      const k = 0.78 + n * 0.4;
      const i = (y * size + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = k * 255;
      px[i + 3] = 255;
      height[y * size + x] = n;
    }
  }
  return {
    albedo: makeTexture(scene, "detail", size, px),
    normal: makeTexture(scene, "detailN", size, normalFromHeight(height, size, 2.5), false),
  };
}

/** Red and white curb stripes along v. */
export function curbTexture(scene: Scene, size = 128): TextureSet {
  const px = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const red = Math.floor((y / size) * 2) % 2 === 0;
    for (let x = 0; x < size; x++) {
      const n = valueNoise(x * 0.3, y * 0.3, 3) * 0.08;
      const i = (y * size + x) * 4;
      const c: Rgb = red ? [0.72, 0.08, 0.06] : [0.9, 0.9, 0.88];
      px[i] = (c[0] - n) * 255;
      px[i + 1] = (c[1] - n) * 255;
      px[i + 2] = (c[2] - n) * 255;
      px[i + 3] = 255;
      // Ridged profile across the curb.
      height[y * size + x] = Math.sin((x / size) * Math.PI) * 0.5 + n;
    }
  }
  return {
    albedo: makeTexture(scene, "curb", size, px),
    normal: makeTexture(scene, "curbN", size, normalFromHeight(height, size, 1), false),
  };
}

/** Rolling waves for the sea: sum of tileable sines -> normal map. */
export function waveNormalTexture(scene: Scene, size = 256): DynamicTexture {
  const height = new Float32Array(size * size);
  const waves = [
    [3, 1, 0.5],
    [1, 4, 0.35],
    [5, -2, 0.25],
    [-7, 5, 0.15],
    [9, 11, 0.08],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let h = 0;
      for (const [kx, ky, a] of waves) h += Math.sin(((kx * x + ky * y) / size) * Math.PI * 2) * a;
      h += (fbm((x / size) * 16, (y / size) * 16, 3, 77, 16) - 0.5) * 0.4;
      height[y * size + x] = h * 0.5 + 0.5;
    }
  }
  return makeTexture(scene, "waves", size, normalFromHeight(height, size, 3), false);
}

/** Soft round sprite for smoke and dust particles. */
export function particleTexture(scene: Scene, size = 64): DynamicTexture {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const d = Math.min(1, Math.hypot(dx, dy) * 2);
      const n = fbm(x * 0.12, y * 0.12, 3, 5);
      const a = Math.max(0, (1 - d * d) * (0.6 + n * 0.6));
      const i = (y * size + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.min(255, a * 255);
    }
  }
  const t = makeTexture(scene, "particle", size, px);
  t.hasAlpha = true;
  return t;
}

/** Banner with text, e.g. for the start gantry. */
export function bannerTexture(scene: Scene, text: string, width = 1024, height = 128): DynamicTexture {
  const tex = new DynamicTexture("banner", { width, height }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, "#5a0f0a");
  grad.addColorStop(1, "#2a0604");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#d9a441";
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, width - 12, height - 12);
  ctx.fillStyle = "#f3d48a";
  ctx.font = `bold ${Math.round(height * 0.62)}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, height / 2 + 4);
  tex.update(true);
  return tex;
}
