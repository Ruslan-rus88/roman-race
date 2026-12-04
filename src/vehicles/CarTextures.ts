import { DynamicTexture, Scene, Texture } from "@babylonjs/core";
import type { BodyFrame } from "./CarBody";
import { SEC } from "./CarBody";
import type { CarDef } from "./CarDefinitions";

type Ctx = CanvasRenderingContext2D;

const SPONSORS = ["AQUILA", "VESUVIO", "MARE NOSTRUM", "CENTURIA", "LUPA OIL", "ROMA CORSE", "VIA APPIA", "FORUM"];

function texture(scene: Scene, name: string, w: number, h: number, draw: (ctx: Ctx, w: number, h: number) => void, mipmaps = true): DynamicTexture {
  const tex = new DynamicTexture(name, { width: w, height: h }, scene, mipmaps);
  const ctx = tex.getContext() as unknown as Ctx;
  draw(ctx, w, h);
  tex.update(true);
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

/** Shades a hex colour: k < 1 darker, k > 1 lighter. */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k)));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

/** Light paints get dark stickers and vice versa. */
function contrast(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const l = 0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255);
  return l > 150 ? "#141414" : "#f4f1ea";
}

/**
 * Draws text so it reads correctly on the car. The body texture's v runs up
 * the right side and down the left side, so the left half is drawn rotated
 * by 180°.
 */
function sideText(ctx: Ctx, text: string, x: number, y: number, leftSide: boolean, font: string, color: string, sy = 1): void {
  ctx.save();
  ctx.translate(x, y);
  if (leftSide) ctx.rotate(Math.PI);
  ctx.scale(1, sy);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export interface LiveryOptions {
  paint: string;
  accent: string;
  number: number;
  seed: number;
}

/**
 * Paint + livery for the body shell: u (x) runs rear → front, v around the
 * section (right side in the lower half of the canvas, left side upper half).
 */
export function liveryTexture(scene: Scene, frame: BodyFrame, def: CarDef, o: LiveryOptions): DynamicTexture {
  const W = 1024;
  const H = 1024;
  const vr = frame.vRight;
  // Canvas pixels are not square on the car: sy = vertical / horizontal scale
  // so that circles and lettering keep their shape.
  const sy = (H / 2 / frame.halfPerimeter) / (W / frame.length);
  const c = def.body.cabin;
  return texture(scene, `livery_${def.id}_${o.number}`, W, H, (ctx) => {
    // Canvas y of a texture v (DynamicTexture flips Y).
    const Y = (v: number) => (1 - v) * H;
    const X = (u: number) => u * W;
    // Fill a band [v0, v1] on the right side and its mirror on the left side.
    const band = (u0: number, u1: number, v0: number, v1: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(X(u0), Y(v1), X(u1) - X(u0), Y(v0) - Y(v1));
      ctx.fillRect(X(u0), Y(1 - v0), X(u1) - X(u0), Y(1 - v1) - Y(1 - v0));
    };
    const poly = (pts: [number, number][], color: string) => {
      for (const left of [false, true]) {
        ctx.beginPath();
        pts.forEach(([u, v], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, X(u), Y(left ? 1 - v : v)));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }
    };

    // Base paint with a soft vertical gradient (darker lower sides).
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, shade(o.paint, 0.78));
    g.addColorStop(0.3, o.paint);
    g.addColorStop(0.5, shade(o.paint, 1.06));
    g.addColorStop(0.7, o.paint);
    g.addColorStop(1, shade(o.paint, 0.78));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const vSideLow = vr[SEC.sideLow];
    const vSideTop = vr[SEC.sideTop];
    const vEdge = vr[SEC.topEdge];
    const archHalf = frame.archR / frame.length;
    const doorFront = frame.tFront - archHalf - 0.035;
    const doorRear = Math.max(frame.tRear + archHalf + 0.06, (c.start + c.roofStart) / 2 + 0.06);
    const doorMid = (doorFront + doorRear) / 2;
    const ink = contrast(o.paint);

    // ---- Livery graphics
    if (def.body.livery === "stripes") {
      // Twin racing stripes over the top, carried on over the roof by the cabin texture.
      band(0, 1, 0.5 - 0.05, 0.5 - 0.018, o.accent);
      band(0, 1, 0.5 - 0.012, 0.5 - 0.004, shade(o.accent, 0.6));
      // Thin side pinstripe at shoulder height.
      band(0.06, 0.95, vSideTop - 0.02, vSideTop - 0.012, o.accent);
    } else if (def.body.livery === "slash") {
      // A bold diagonal slash behind the front wheel sweeping back over the doors.
      poly(
        [
          [doorFront + 0.02, vSideLow],
          [doorFront + 0.1, vSideLow],
          [doorRear - 0.05, vSideTop],
          [doorRear - 0.16, vSideTop],
        ],
        o.accent,
      );
      band(0.02, doorFront - 0.03, vSideLow + 0.005, vSideLow + 0.03, o.accent);
    } else {
      // Rally style: lower side band + a hood stripe.
      band(0.03, 0.97, vSideLow, vSideLow + (vSideTop - vSideLow) * 0.32, o.accent);
      band(0.03, 0.97, vSideLow + (vSideTop - vSideLow) * 0.34, vSideLow + (vSideTop - vSideLow) * 0.38, shade(o.accent, 0.6));
      band(c.end, 0.99, 0.5 - 0.09, 0.5, o.accent);
    }

    // ---- Panel gaps (door, hood, boot) and door handles
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 2;
    for (const left of [false, true]) {
      const y0 = Y(left ? 1 - (vSideLow + 0.006) : vSideLow + 0.006);
      const y1 = Y(left ? 1 - vEdge : vEdge);
      ctx.beginPath();
      ctx.moveTo(X(doorFront), y0);
      ctx.lineTo(X(doorFront), y1);
      ctx.moveTo(X(doorRear), y0);
      ctx.lineTo(X(doorRear) + (left ? 1 : -1) * 0, y1);
      ctx.stroke();
      // Handle
      const hv = vSideTop - 0.035;
      ctx.fillStyle = "rgba(10,10,10,0.75)";
      const hx = X(doorRear - 0.055);
      ctx.fillRect(hx, Math.min(Y(left ? 1 - hv : hv), Y(left ? 1 - hv - 0.012 : hv + 0.012)), X(0.04), Math.abs(Y(hv) - Y(hv + 0.012)));
    }
    // Hood and boot shut lines across the top.
    ctx.beginPath();
    for (const u of [0.035, c.end + 0.02, 0.955]) {
      ctx.moveTo(X(u), Y(vEdge));
      ctx.lineTo(X(u), Y(1 - vEdge));
    }
    ctx.stroke();
    // Fuel filler cap on the right rear quarter.
    ctx.beginPath();
    ctx.ellipse(X(frame.tRear + archHalf + 0.03), Y(vSideTop - 0.03), 9, 9 * sy, 0, 0, Math.PI * 2);
    ctx.stroke();

    // ---- Race number roundels on the doors, a sponsor below them, small
    // sponsor on the rear quarter and the model name on the front fender.
    const sidePx = (vSideTop - vSideLow) * H;
    const rr = Math.min(34, sidePx * 0.3);
    const numV = vSideLow + (vSideTop - vSideLow) * 0.6;
    const lowV = vSideLow + (vSideTop - vSideLow) * 0.15;
    const s1 = SPONSORS[o.seed % SPONSORS.length];
    const s2 = SPONSORS[(o.seed + 3) % SPONSORS.length];
    for (const left of [false, true]) {
      const cx = X(doorMid);
      const cy = Y(left ? 1 - numV : numV);
      ctx.fillStyle = "#f6f3ec";
      ctx.beginPath();
      ctx.ellipse(cx, cy, rr, rr * sy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = o.accent;
      ctx.stroke();
      sideText(ctx, String(o.number), cx, cy + 1, left, `bold ${Math.round(rr * 1.25)}px Arial, sans-serif`, "#111", sy);
      sideText(ctx, s1, cx, Y(left ? 1 - lowV : lowV), left, `italic bold ${Math.round(sidePx * 0.2)}px Arial, sans-serif`, ink, sy);
      sideText(ctx, s2, X(frame.tRear + archHalf * 0.2), Y(left ? 1 - (vSideTop - 0.02) : vSideTop - 0.02), left, "bold 13px Arial, sans-serif", ink, sy);
      sideText(ctx, def.name.toUpperCase(), X(frame.tFront - archHalf * 0.1), Y(left ? 1 - (vSideTop - 0.02) : vSideTop - 0.02), left, "bold 12px Georgia, serif", ink, sy);
    }
    // Small number on the nose (reads from the front).
    ctx.save();
    ctx.translate(X(0.9), Y(0.5));
    ctx.rotate(Math.PI / 2);
    ctx.font = "bold 26px Arial, sans-serif";
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(o.number), 0, 0);
    ctx.restore();

    // ---- Underside, sills and wheel wells: black (drawn last so nothing spills on them)
    band(0, 1, 0, vr[SEC.sill], "#0b0b0c");
    band(0, 1, vr[SEC.sill], vr[SEC.sideLow] - 0.002, "#161617");
  });
}

/**
 * Cabin shell: painted roof and pillars, tinted glass for the windshield,
 * side and rear windows, black trims and a sun strip.
 */
export function cabinTexture(scene: Scene, def: CarDef, vRight: number[], paint: string, accent: string): DynamicTexture {
  const W = 512;
  const H = 256;
  const c = def.body.cabin;
  const len = c.end - c.start;
  const uRs = (c.roofStart - c.start) / len;
  const uRe = (c.roofEnd - c.start) / len;
  return texture(scene, `cabin_${def.id}`, W, H, (ctx) => {
    const Y = (v: number) => (1 - v) * H;
    const X = (u: number) => u * W;
    ctx.fillStyle = paint;
    ctx.fillRect(0, 0, W, H);
    const glass = ctx.createLinearGradient(0, 0, W, 0);
    glass.addColorStop(0, "#0b1016");
    glass.addColorStop(0.5, "#141c25");
    glass.addColorStop(1, "#0b1016");
    const vRoof = vRight[3];
    const poly = (pts: [number, number][], color: string | CanvasGradient, mirror = true) => {
      for (const left of mirror ? [false, true] : [false]) {
        ctx.beginPath();
        pts.forEach(([u, v], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, X(u), Y(left ? 1 - v : v)));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }
    };
    // Black trim first (slightly larger), then the glass inside it.
    const trim = 0.012;
    const sideWin: [number, number][] = [
      [Math.max(0.04, uRs * 0.55), 0.02],
      [Math.min(0.97, uRe + (1 - uRe) * 0.62), 0.02],
      [uRe + 0.02, vRoof - 0.01],
      [Math.max(0.05, uRs - 0.04), vRoof - 0.01],
    ];
    poly(sideWin.map(([u, v]) => [u + (u > 0.5 ? trim : -trim), v === 0.02 ? 0 : v + trim]), "#050505");
    poly(sideWin, glass);
    // B-pillar (black) splitting the side glass.
    const bU = uRs + (uRe - uRs) * 0.62;
    poly(
      [
        [bU, 0],
        [bU + 0.035, 0],
        [bU + 0.03, vRoof],
        [bU - 0.005, vRoof],
      ],
      "#070707",
    );
    // Windshield over the front part of the roof line, rear window at the back.
    ctx.fillStyle = "#050505";
    ctx.fillRect(X(uRe - 0.03), Y(1 - vRoof + 0.005), X(1) - X(uRe - 0.03), Y(vRoof - 0.005) - Y(1 - vRoof + 0.005));
    ctx.fillStyle = glass;
    ctx.fillRect(X(uRe), Y(1 - vRoof - 0.01), X(0.985) - X(uRe), Y(vRoof + 0.01) - Y(1 - vRoof - 0.01));
    ctx.fillStyle = "#050505";
    ctx.fillRect(X(0), Y(1 - vRoof + 0.01), X(uRs + 0.03), Y(vRoof - 0.01) - Y(1 - vRoof + 0.01));
    ctx.fillStyle = glass;
    ctx.fillRect(X(0.015), Y(1 - vRoof - 0.02), X(uRs) - X(0.015), Y(vRoof + 0.02) - Y(1 - vRoof - 0.02));
    // Sun strip at the top of the windshield.
    ctx.fillStyle = "#0a0a0a";
    ctx.fillRect(X(uRe), Y(1 - vRoof - 0.01), X(0.06), Y(vRoof + 0.01) - Y(1 - vRoof - 0.01));
    ctx.save();
    ctx.translate(X(uRe + 0.03), H / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.font = "bold 20px Georgia, serif";
    ctx.fillStyle = "#e3b04b";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ROMAN  RACE", 0, 0);
    ctx.restore();
    // Racing stripes over the roof.
    if (def.body.livery === "stripes") {
      ctx.fillStyle = accent;
      for (const [a, b] of [
        [0.5 - 0.05, 0.5 - 0.018],
        [0.5 + 0.018, 0.5 + 0.05],
      ]) {
        ctx.fillRect(X(uRs), Y(b), X(uRe) - X(uRs), Y(a) - Y(b));
      }
    }
  });
}

/** Swept LED headlight: dark housing, projectors and a daytime-running-light strip. */
export function headlightTextures(scene: Scene): { albedo: DynamicTexture; emissive: DynamicTexture } {
  const W = 256;
  const H = 128;
  // u along the car (rear → front), v from the side (0) up to the hood edge (1).
  const draw = (ctx: Ctx, lit: boolean) => {
    ctx.fillStyle = lit ? "#000" : "#151719";
    ctx.fillRect(0, 0, W, H);
    if (!lit) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#3a3f45");
      g.addColorStop(1, "#0d0f11");
      ctx.fillStyle = g;
      ctx.fillRect(6, 6, W - 12, H - 12);
    }
    // Projector lenses
    for (const [x, r] of [
      [W * 0.62, 20],
      [W * 0.84, 17],
    ]) {
      const g = ctx.createRadialGradient(x, H * 0.5, 2, x, H * 0.5, r);
      g.addColorStop(0, lit ? "#ffffff" : "#f4f6ff");
      g.addColorStop(0.6, lit ? "#aac4ff" : "#9aa7b8");
      g.addColorStop(1, lit ? "#000" : "#2a2f35");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, H * 0.5, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // LED strip along the lower edge, turning up at the front (an "L").
    ctx.fillStyle = lit ? "#ffffff" : "#e9eef7";
    ctx.fillRect(W * 0.18, H * 0.12, W * 0.78, 9);
    ctx.fillRect(W * 0.94, H * 0.12, 9, H * 0.7);
  };
  return {
    albedo: texture(scene, "headlightAlbedo", W, H, (ctx) => draw(ctx, false)),
    emissive: texture(scene, "headlightEmissive", W, H, (ctx) => draw(ctx, true)),
  };
}

/** Tail light: red lens with horizontal LED bars. */
export function taillightTextures(scene: Scene): { albedo: DynamicTexture; emissive: DynamicTexture } {
  const W = 256;
  const H = 128;
  const draw = (ctx: Ctx, lit: boolean) => {
    ctx.fillStyle = lit ? "#000" : "#2a0505";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = lit ? "#5a0000" : "#6d0b0b";
    ctx.fillRect(4, 4, W - 8, H - 8);
    ctx.fillStyle = lit ? "#ff2a1a" : "#c4231a";
    for (let k = 0; k < 4; k++) ctx.fillRect(W * 0.05, H * (0.18 + k * 0.18), W * 0.8, H * 0.08);
    // Amber indicator and white reversing light at the inner end.
    ctx.fillStyle = lit ? "#000" : "#d98a1a";
    ctx.fillRect(W * 0.88, H * 0.15, W * 0.09, H * 0.32);
    ctx.fillStyle = lit ? "#000" : "#e8e8e8";
    ctx.fillRect(W * 0.88, H * 0.55, W * 0.09, H * 0.28);
  };
  return {
    albedo: texture(scene, "taillightAlbedo", W, H, (ctx) => draw(ctx, false)),
    emissive: texture(scene, "taillightEmissive", W, H, (ctx) => draw(ctx, true)),
  };
}

/** License plate in an invented "Roman" format. */
export function plateTexture(scene: Scene, text: string): DynamicTexture {
  return texture(scene, `plate_${text}`, 256, 56, (ctx, w, h) => {
    // The box faces show the texture turned by 180°: draw it turned.
    ctx.translate(w, h);
    ctx.rotate(Math.PI);
    ctx.fillStyle = "#f5f3ea";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = "#6b1d1d";
    ctx.fillRect(4, 4, 34, h - 8);
    ctx.fillStyle = "#e3b04b";
    ctx.font = "bold 13px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("RR", 21, h / 2);
    ctx.fillStyle = "#111";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText(text, 38 + (w - 42) / 2, h / 2 + 2);
  });
}

/** Honeycomb mesh for grilles and intakes. */
export function grilleTexture(scene: Scene): DynamicTexture {
  const tex = texture(scene, "grille", 128, 128, (ctx, w, h) => {
    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#2c2e30";
    ctx.lineWidth = 3;
    const r = 10;
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 8; col++) {
        const cx = col * r * 1.75 + (row % 2) * r * 0.87;
        const cy = row * r * 1.5;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k + Math.PI / 6;
          (k ? ctx.lineTo : ctx.moveTo).call(ctx, cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  });
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  return tex;
}

/** Hood vent slats. */
export function ventTexture(scene: Scene): DynamicTexture {
  return texture(scene, "vent", 128, 64, (ctx, w, h) => {
    ctx.fillStyle = "#0a0a0a";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#2a2c2e";
    for (let k = 0; k < 7; k++) ctx.fillRect(8 + k * 17, 6, 6, h - 12);
  });
}
