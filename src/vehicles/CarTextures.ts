import { DynamicTexture, Scene, Texture } from "@babylonjs/core";
import type { BodyFrame } from "./CarBody";
import { SEC } from "./CarBody";
import type { CarDef } from "./CarDefinitions";
import { factoryGlass, findGlass } from "./Glass";
import { paintBladeCanopy, paintBladeSides } from "./BladePaint";
import { paintNexusCanopy, paintNexusSides } from "./NexusPaint";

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

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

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
      // Gold Car: a thin gold outline along each stripe.
      if (def.turbo) for (const [a, b] of [[0.5 - 0.053, 0.5 - 0.05], [0.5 - 0.018, 0.5 - 0.015]]) band(0, 1, a, b, "#f6d77c");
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
    } else if (def.body.livery === "flames") {
      // Hot-rod flames licking back from the nose: red edge, orange, yellow core.
      // Tongues from top to bottom: [length (u), height in the panel (-1..1)].
      // Three fat tongues on the sides, five on the hood. [length (u), height (-1..1), thickness]
      const sideTips: [number, number, number][] = [[0.44, 0.48, 0.55], [0.5, -0.08, 0.55], [0.42, -0.62, 0.45]];
      const hoodTips: [number, number, number][] = [[0.3, 0.7, 0.26], [0.42, 0.3, 0.26], [0.5, -0.1, 0.26], [0.4, -0.48, 0.26], [0.27, -0.8, 0.22]];
      const flame = (tips: [number, number, number][], vMid: number, hs: number, u0: number, scale: number, squeeze: number, color: string, outline?: string) => {
        for (const left of [false, true]) {
          const P = (u: number, k: number): [number, number] => [X(u), Y(left ? 1 - (vMid + k * hs * squeeze) : vMid + k * hs * squeeze)];
          ctx.beginPath();
          ctx.moveTo(...P(u0, 0.98));
          for (let i = 0; i < tips.length; i++) {
            const [len, k, th] = tips[i];
            const L = len * scale;
            const next = i + 1 < tips.length ? tips[i + 1][1] : -0.98;
            // Out along the upper edge to the tip (curling up), back along the lower edge to the valley.
            ctx.quadraticCurveTo(...P(u0 - L * 0.6, k + th), ...P(u0 - L, k + th * 0.65));
            ctx.quadraticCurveTo(...P(u0 - L * 0.55, k - th * 0.45), ...P(u0 - L * 0.28, (k + next) / 2 + 0.03));
          }
          ctx.lineTo(...P(u0, -0.98));
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
          if (outline) {
            ctx.lineWidth = 4;
            ctx.lineJoin = "round";
            ctx.strokeStyle = outline;
            ctx.stroke();
          }
        }
      };
      const fire = (tips: [number, number, number][], vMid: number, hs: number, scale: number) => {
        flame(tips, vMid, hs, 0.995, scale, 1, "#ff6d00", "#b71c1c");
        flame(tips, vMid, hs, 0.995, scale * 0.72, 0.8, "#ffa000");
        flame(tips, vMid, hs, 0.995, scale * 0.45, 0.58, "#ffe14d");
      };
      fire(sideTips, (vSideLow + vSideTop) / 2, (vSideTop - vSideLow) / 2, 1);
      // Smaller fire on the hood, up to the cannon.
      fire(hoodTips, (vEdge + 0.5) / 2, (0.5 - vEdge) / 2, 0.42);
    } else if (def.body.livery === "twotone") {
      // Two-tone: the sides below the shoulder in the second colour (the roof too), a light line between.
      band(0, 1, vSideLow, vSideTop - 0.03, o.accent);
      band(0, 1, vSideTop - 0.03, vSideTop - 0.022, "#e9e4d8");
    } else if (def.body.livery === "checker") {
      // A chequered band along the sides and a field of checks on the hood.
      const px = W / 64;
      const py = px * sy;
      const checks = (u0: number, u1: number, v0: number, rows: number) => {
        ctx.fillStyle = o.accent;
        for (const left of [false, true])
          for (let i = Math.floor(X(u0) / px); i * px < X(u1); i++)
            for (let j = 0; j < rows; j++) if ((i + j) % 2 === 0) ctx.fillRect(i * px, left ? Y(1 - v0) + j * py : Y(v0) - (j + 1) * py, px, py);
      };
      checks(0.03, 0.97, vSideLow + 0.004, 3);
      const rows = Math.max(3, Math.floor(((0.5 - vEdge) * 0.62 * H) / py));
      checks(c.end + 0.03, 0.94, 0.5 - (rows * py) / H, rows);
    } else if (def.body.livery === "bolt") {
      // A lightning bolt along each side, outlined, and one on the hood.
      const span = vSideTop - vSideLow;
      const zig = (u0: number, u1: number, v0: number, h: number, grow: number): [number, number][] => {
        const at = (u: number, v: number): [number, number] => [lerp(u0, u1, u), v0 + h * (0.5 + (v - 0.5) * grow)];
        return [at(1.02, 0.55), at(0.68, 0.95), at(0.7, 0.66), at(0.34, 0.9), at(0.38, 0.55), at(-0.04, 0.5), at(0.46, 0.2), at(0.43, 0.48), at(0.78, 0.2), at(0.75, 0.5)];
      };
      poly(zig(0.03, 0.97, vSideLow + 0.01, span, 1.16), "#f4f1ea");
      poly(zig(0.05, 0.95, vSideLow + 0.01, span, 0.9), o.accent);
      poly(zig(c.end + 0.02, 0.96, lerp(vEdge, 0.5, 0.12), (0.5 - vEdge) * 0.6, 1), o.accent);
    } else if (def.body.livery === "camo") {
      // Blots in three shades, the same on every car of this number.
      let s = o.seed * 7919 + 17;
      const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (const color of [shade(o.paint, 0.55), o.accent, shade(o.paint, 1.35)]) {
        ctx.fillStyle = color;
        for (let k = 0; k < 26; k++) {
          const x = rnd() * W;
          const y = rnd() * H;
          const r = W * (0.03 + rnd() * 0.035);
          ctx.beginPath();
          for (let i = 0; i <= 10; i++) {
            const a = (i / 10) * Math.PI * 2;
            const k2 = i === 10 ? 1 : 0.65 + 0.35 * Math.sin(a * 3 + k) + rnd() * 0.25;
            (i ? ctx.lineTo : ctx.moveTo).call(ctx, x + Math.cos(a) * r * 1.5 * k2, y + Math.sin(a) * r * sy * k2);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
    } else if (def.body.livery === "tiger") {
      // Tiger stripes: wedges from the sills and from the middle of the back, leaning backwards.
      const n = 15;
      for (let k = 0; k < n; k++) {
        const u = 0.04 + (k / (n - 1)) * 0.92;
        const w = 0.017 + 0.008 * Math.sin(k * 2.3);
        const reach = 0.55 + 0.25 * Math.sin(k * 1.7);
        const tip = lerp(0.5, vSideLow, reach);
        const mid = lerp(0.5, tip, 0.5);
        poly([[u - w, 0.502], [u + w, 0.502], [u + w * 0.7 - 0.012, mid], [u - 0.035, tip], [u - w * 0.9 - 0.012, mid]], o.accent);
        const low = lerp(vSideLow, 0.5, 0.3 + 0.12 * Math.cos(k * 1.9));
        poly([[u + 0.03 - w * 0.8, vSideLow], [u + 0.03 + w * 0.8, vSideLow], [u + 0.012, low]], o.accent);
      }
    } else if (def.body.livery !== "none") {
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
      if (def.blade || def.nexus) continue; // no handles on their doors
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
    if (def.nexus) {
      paintNexusSides(ctx, W, H, frame, o.paint);
      // Its name on the doors.
      const v = vSideLow + (vSideTop - vSideLow) * 0.8;
      for (const left of [false, true]) sideText(ctx, def.name, X(doorMid + 0.02), Y(left ? 1 - v : v), left, `italic 900 ${Math.round((vSideTop - vSideLow) * H * 0.17)}px Arial, sans-serif`, "#8fc7ff", sy);
    } else if (!def.blade) {
      ctx.beginPath();
      ctx.ellipse(X(frame.tRear + archHalf + 0.03), Y(vSideTop - 0.03), 9, 9 * sy, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else paintBladeSides(ctx, W, H, frame, o.paint);

    // ---- Race number roundels on the doors, a sponsor below them, small
    // sponsor on the rear quarter and the model name on the front fender.
    const sidePx = (vSideTop - vSideLow) * H;
    const rr = Math.min(34, sidePx * 0.3);
    const numV = vSideLow + (vSideTop - vSideLow) * 0.6;
    const lowV = vSideLow + (vSideTop - vSideLow) * 0.15;
    const s1 = SPONSORS[o.seed % SPONSORS.length];
    const s2 = SPONSORS[(o.seed + 3) % SPONSORS.length];
    // The bat car is a night hunter, not a race car: no number or sponsors.
    // The sport car wears its coin badge instead.
    // Gold Car wears its TURBOSPEED lettering instead (see below).
    const decals = def.special !== "bat" && def.special !== "sport" && !def.turbo && def.body.livery !== "none";
    const coin = def.special === "sport";
    for (const left of [false, true]) {
      if (coin) {
        // Gold coin badge with the ¢ sign, behind the door.
        const cx = X(Math.max(doorRear + 0.02, frame.tRear + archHalf * 2.2));
        const cy = Y(left ? 1 - vSideLow - (vSideTop - vSideLow) * 0.55 : vSideLow + (vSideTop - vSideLow) * 0.55);
        const cr = Math.min(46, sidePx * 0.36);
        ctx.fillStyle = "#1a1a1a";
        ctx.beginPath();
        ctx.ellipse(cx, cy, cr + 4, (cr + 4) * sy, 0, 0, Math.PI * 2);
        ctx.fill();
        const gg = ctx.createRadialGradient(cx - cr * 0.3, cy - cr * 0.3 * sy, 2, cx, cy, cr);
        gg.addColorStop(0, "#fff1a8");
        gg.addColorStop(0.6, "#f2b632");
        gg.addColorStop(1, "#b7791f");
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, cr, cr * sy, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#7a4a0a";
        ctx.beginPath();
        ctx.ellipse(cx, cy, cr * 0.78, cr * 0.78 * sy, 0, 0, Math.PI * 2);
        ctx.stroke();
        sideText(ctx, "¢", cx, cy + 2, left, `bold ${Math.round(cr * 1.2)}px Georgia, serif`, "#5a3606", sy);
      }
      if (def.body.livery !== "none") sideText(ctx, coin ? def.name : def.name.toUpperCase(), X(frame.tFront - archHalf * 0.1), Y(left ? 1 - (vSideTop - 0.02) : vSideTop - 0.02), left, "bold 12px Georgia, serif", ink, sy);
      if (def.turbo) {
        // Gold Car: "TURBO" in black and "SPEED" in red across the door,
        // "TS-X" under it, "V12" behind the rear wheel and "PRO GAMING" over it.
        const dir = left ? -1 : 1;
        const span = vSideTop - vSideLow;
        const doorPx = (doorFront - doorRear) * W;
        let px = Math.round(sidePx * 0.4);
        ctx.font = `italic 900 ${px}px Arial, sans-serif`;
        const wAll = ctx.measureText("TURBOSPEED").width;
        if (wAll > doorPx) px = Math.max(8, Math.floor((px * doorPx) / wAll));
        const font = `italic 900 ${px}px Arial, sans-serif`;
        ctx.font = font;
        const wT = ctx.measureText("TURBO").width;
        const wS = ctx.measureText("SPEED").width;
        const x0 = X(doorMid) - (dir * (wT + wS)) / 2;
        const v1 = vSideLow + span * 0.55;
        sideText(ctx, "TURBO", x0 + (dir * wT) / 2, Y(left ? 1 - v1 : v1), left, font, "#141414", sy);
        sideText(ctx, "SPEED", x0 + dir * (wT + wS / 2), Y(left ? 1 - v1 : v1), left, font, "#c8161d", sy);
        const v2 = vSideLow + span * 0.3;
        sideText(ctx, "TS-X", x0 + (dir * wT) / 2, Y(left ? 1 - v2 : v2), left, `italic 900 ${Math.round(px * 0.8)}px Arial, sans-serif`, "#141414", sy);
        const vV = vSideLow + span * 0.45;
        sideText(ctx, "V12", X(frame.tRear - archHalf - 0.035), Y(left ? 1 - vV : vV), left, `italic 900 ${Math.round(px * 0.85)}px Arial, sans-serif`, "#141414", sy);
        sideText(ctx, "PRO GAMING", X(frame.tRear + archHalf * 0.2), Y(left ? 1 - (vSideTop - 0.02) : vSideTop - 0.02), left, "italic bold 13px Arial, sans-serif", "#141414", sy);
        continue;
      }
      if (!decals) continue;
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
      if (def.slogan) {
        // Small lettering under the number, shrunk to fit inside the door.
        const doorPx = (doorFront - doorRear) * W * 0.9;
        let px = Math.min(15, Math.round(sidePx * 0.16));
        ctx.font = `italic bold ${px}px Arial, sans-serif`;
        const w = ctx.measureText(def.slogan).width;
        if (w > doorPx) px = Math.max(7, Math.floor((px * doorPx) / w));
        sideText(ctx, def.slogan, cx, Y(left ? 1 - lowV : lowV), left, `italic bold ${px}px Arial, sans-serif`, ink, sy);
      } else sideText(ctx, s1, cx, Y(left ? 1 - lowV : lowV), left, `italic bold ${Math.round(sidePx * 0.2)}px Arial, sans-serif`, ink, sy);
      sideText(ctx, s2, X(frame.tRear + archHalf * 0.2), Y(left ? 1 - (vSideTop - 0.02) : vSideTop - 0.02), left, "bold 13px Arial, sans-serif", ink, sy);
    }
    // Small number on the nose (reads from the front).
    if (decals) {
    ctx.save();
    ctx.translate(X(0.9), Y(0.5));
    ctx.rotate(Math.PI / 2);
    ctx.font = "bold 26px Arial, sans-serif";
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(o.number), 0, 0);
    ctx.restore();
    }

    // ---- Underside, sills and wheel wells: black (drawn last so nothing spills on them)
    band(0, 1, 0, vr[SEC.sill], "#0b0b0c");
    band(0, 1, vr[SEC.sill], vr[SEC.sideLow] - 0.002, "#161617");
  });
}

/**
 * Cabin shell: painted roof and pillars, tinted glass for the windshield,
 * side and rear windows, black trims and a sun strip.
 */
export function cabinTexture(scene: Scene, def: CarDef, vRight: number[], paint: string, accent: string, tint = factoryGlass(def)): DynamicTexture {
  const W = 512;
  const H = 256;
  const c = def.body.cabin;
  const len = c.end - c.start;
  const uRs = (c.roofStart - c.start) / len;
  const uRe = (c.roofEnd - c.start) / len;
  return texture(scene, `cabin_${def.id}`, W, H, (ctx) => {
    const Y = (v: number) => (1 - v) * H;
    const X = (u: number) => u * W;
    ctx.fillStyle = def.body.livery === "twotone" ? accent : paint;
    ctx.fillRect(0, 0, W, H);
    const glass = ctx.createLinearGradient(0, 0, W, 0);
    const g = findGlass(tint) ?? findGlass(factoryGlass(def))!;
    glass.addColorStop(0, g.edge);
    glass.addColorStop(0.5, g.mid);
    glass.addColorStop(1, g.edge);
    const vRoof = vRight[3];
    if (def.blade) {
      paintBladeCanopy(ctx, W, H, vRoof, glass, paint);
      return;
    }
    if (def.nexus) {
      paintNexusCanopy(ctx, W, H, vRoof, glass, paint);
      return;
    }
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
    ctx.textBaseline = "middle";
    if (def.turbo) {
      // Gold Car: TURBO in white and SPEED in red, as on its windshield.
      ctx.font = "italic 900 22px Arial, sans-serif";
      const a = ctx.measureText("TURBO").width;
      const w = a + ctx.measureText("SPEED").width;
      ctx.textAlign = "left";
      ctx.fillStyle = "#f2f2f2";
      ctx.fillText("TURBO", -w / 2, 0);
      ctx.fillStyle = "#e0262b";
      ctx.fillText("SPEED", -w / 2 + a, 0);
    } else {
      ctx.font = "bold 20px Georgia, serif";
      ctx.fillStyle = "#e3b04b";
      ctx.textAlign = "center";
      ctx.fillText("ROMAN  RACE", 0, 0);
    }
    ctx.restore();
    // Racing stripes over the roof.
    if (def.body.livery === "stripes") {
      ctx.fillStyle = accent;
      for (const [a, b] of [
        [0.5 - 0.05, 0.5 - 0.018],
        [0.5 + 0.018, 0.5 + 0.05],
      ]) {
        ctx.fillRect(X(uRs), Y(b), X(uRe) - X(uRs), Y(a) - Y(b));
        // Gold Car: the stripes' gold outline goes on over the roof.
        if (def.turbo) {
          ctx.fillStyle = "#f6d77c";
          for (const v of [a - 0.003, b]) ctx.fillRect(X(uRs), Y(v + 0.003), X(uRe) - X(uRs), Y(v) - Y(v + 0.003));
          ctx.fillStyle = accent;
        }
      }
    }
  });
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

/** Small sign plate: bold text on a yellow board with a black rim (the sport car's cannon). */
export function signTexture(scene: Scene, text: string): DynamicTexture {
  return texture(scene, `sign_${text}`, 256, 80, (ctx, w, h) => {
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#ffd21f";
    ctx.fillRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = "#111";
    ctx.font = "italic bold 52px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 3);
  });
}

/** Matte carbon fibre: a fine twill weave of dark grey squares (Gold Car's splitter). */
export function carbonTexture(scene: Scene): DynamicTexture {
  const tex = texture(scene, "carbon", 64, 64, (ctx, w, h) => {
    ctx.fillStyle = "#0b0c0e";
    ctx.fillRect(0, 0, w, h);
    const s = 8;
    for (let y = 0; y < h / s; y++)
      for (let x = 0; x < w / s; x++) {
        // Twill: the weave steps one cell sideways every row.
        const light = (x + y) % 4 < 2;
        const g = ctx.createLinearGradient(x * s, y * s, x * s + (light ? s : 0), y * s + (light ? 0 : s));
        g.addColorStop(0, light ? "#24272c" : "#141619");
        g.addColorStop(1, light ? "#16181b" : "#0d0e10");
        ctx.fillStyle = g;
        ctx.fillRect(x * s + 0.5, y * s + 0.5, s - 1, s - 1);
      }
  });
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 8;
  tex.vScale = 2;
  return tex;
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

/**
 * Tire: dark rubber with raised lettering on both sidewalls and tread
 * grooves in the middle. The lathe maps u across the profile (the sidewalls
 * are the two outer bands) and v around the tire.
 */
export function tireTexture(scene: Scene): DynamicTexture {
  return texture(scene, "tireTex", 256, 1024, (ctx, w, h) => {
    ctx.fillStyle = "#2a2a2c";
    ctx.fillRect(0, 0, w, h);
    // Tread: two circumferential grooves and short sipes.
    ctx.fillStyle = "#141415";
    for (const u of [0.42, 0.58]) ctx.fillRect(w * u - 3, 0, 6, h);
    for (let k = 0; k < 96; k++) {
      const y = (k / 96) * h;
      ctx.fillRect(w * 0.3, y, w * 0.09, 3);
      ctx.fillRect(w * 0.61, y + 5, w * 0.09, 3);
    }
    // Sidewall lettering, twice around, on both sidewall bands.
    ctx.fillStyle = "#7a7c80";
    ctx.font = "bold 22px Arial, sans-serif";
    ctx.textBaseline = "middle";
    for (const u of [0.07, 0.93]) {
      ctx.save();
      ctx.translate(w * u, 0);
      ctx.rotate(Math.PI / 2);
      for (const [y, text] of [
        [30, "ROMA CORSA"],
        [300, "CORSA R  245/35 R20"],
        [542, "ROMA CORSA"],
        [812, "SPQR RACING"],
      ] as const) ctx.fillText(text, y, 0);
      ctx.restore();
    }
  });
}

/** Brake disc face: cross-drilled friction ring around a darker hat with bolt holes. */
export function brakeDiscTexture(scene: Scene): DynamicTexture {
  return texture(scene, "brakeDiscTex", 256, 256, (ctx, w) => {
    const c = w / 2;
    ctx.fillStyle = "#2a2b2d";
    ctx.fillRect(0, 0, w, w);
    const ring = ctx.createRadialGradient(c, c, c * 0.5, c, c, c);
    ring.addColorStop(0, "#8e9194");
    ring.addColorStop(0.6, "#b4b7ba");
    ring.addColorStop(1, "#6f7275");
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(c, c, c - 1, 0, Math.PI * 2);
    ctx.fill();
    // Fine machining lines.
    ctx.strokeStyle = "rgba(60,60,64,0.35)";
    ctx.lineWidth = 1;
    for (let r = c * 0.55; r < c; r += 4) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Cross-drilled holes: three staggered rows.
    ctx.fillStyle = "#1a1a1c";
    for (let k = 0; k < 30; k++) {
      for (let row = 0; row < 3; row++) {
        const a = ((k + row * 0.33) / 30) * Math.PI * 2 + row * 0.05;
        const r = c * (0.62 + row * 0.11);
        ctx.beginPath();
        ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Hat with five bolt holes.
    ctx.fillStyle = "#3a3c3f";
    ctx.beginPath();
    ctx.arc(c, c, c * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1c1d1f";
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * c * 0.3, c + Math.sin(a) * c * 0.3, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(c, c, c * 0.14, 0, Math.PI * 2);
    ctx.fill();
  });
}
