import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, Texture, Vector3 } from "@babylonjs/core";
import { buildSurfacePatch, endFaceZ } from "./CarBody";
import type { WorkContext } from "./WorkParts";

/** Booster flame out of a turbine: where (car coordinates), which way, how wide and long */
export interface TurboFlame {
  pos: Vector3;
  dir: Vector3;
  size: number;
  len: number;
}

/** Turns a second of the turbine fans */
const FAN_SPIN = 3;

/**
 * Glowing jet turbine face: an orange-white core, red and electric-blue rings
 * and dark curved blades in front of them. One texture for every turbine of
 * the car; it turns (wAng) so the fans spin.
 */
function fanTexture(c: WorkContext): DynamicTexture {
  const S = 256;
  const tex = new DynamicTexture(`turboFan_${c.id}`, { width: S, height: S }, c.scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const R = S / 2;
  const glow = ctx.createRadialGradient(R, R, 0, R, R, R);
  glow.addColorStop(0, "#fff6d8");
  glow.addColorStop(0.16, "#ffb347");
  glow.addColorStop(0.3, "#ff4a1f");
  glow.addColorStop(0.42, "#e0307a");
  glow.addColorStop(0.55, "#2f8dff");
  glow.addColorStop(0.85, "#7fd8ff");
  glow.addColorStop(1, "#103a8a");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, S, S);
  // Curved blades: dark, so the glow shows in the gaps between them.
  const blades = 14;
  ctx.fillStyle = "rgba(14, 16, 24, 0.82)";
  for (let k = 0; k < blades; k++) {
    const a = (k / blades) * Math.PI * 2;
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) {
      const r = R * (0.17 + 0.78 * (i / 10));
      const ang = a + (i / 10) * 0.55;
      const p = [R + Math.cos(ang) * r, R + Math.sin(ang) * r];
      i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
    }
    for (let i = 10; i >= 0; i--) {
      const r = R * (0.17 + 0.78 * (i / 10));
      const ang = a + (i / 10) * 0.55 + 0.17 * (1 - i / 20);
      ctx.lineTo(R + Math.cos(ang) * r, R + Math.sin(ang) * r);
    }
    ctx.closePath();
    ctx.fill();
  }
  // Bright rim of the blades' tips and a dark hub ring.
  ctx.lineWidth = 5;
  ctx.strokeStyle = "rgba(170, 230, 255, 0.9)";
  ctx.beginPath();
  ctx.arc(R, R, R * 0.95, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#15171d";
  ctx.beginPath();
  ctx.arc(R, R, R * 0.16, 0, Math.PI * 2);
  ctx.fill();
  tex.update();
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  return tex;
}

/**
 * Gold Car: glowing jet turbines, as in its photos. Two stick up out of the
 * hood in front of the windscreen, one sits behind each door in the side
 * intake (all three pairs face forward), and two fill the tail between the
 * lights; the booster fires flames out of those two.
 */
export function buildTurboParts(c: WorkContext): TurboFlame[] {
  const { scene, f, id } = c;
  const g = f.groundY;
  const fan = c.mat(`turboGlow_${id}`, Color3.Black(), 0, 0.5);
  const tex = fanTexture(c);
  c.own(tex);
  fan.emissiveTexture = tex;
  fan.emissiveColor = Color3.White();
  fan.emissiveIntensity = 2.3;
  c.animate((t) => (tex.wAng = (t * FAN_SPIN * Math.PI * 2) % (Math.PI * 2)));

  /** A body-coloured shell turned round its axis (+z, ahead of z = 0 is the face): radius r(s) at z = z0 - s * len */
  const lathe = (name: string, r: (s: number) => number, z0: number, len: number) => {
    const shape: Vector3[] = [];
    for (let i = 0; i <= 24; i++) shape.push(new Vector3(r(i / 24), z0 - (i / 24) * len, 0));
    return MeshBuilder.CreateLathe(`${name}_${id}`, { shape, tessellation: 32 }, scene);
  };

  /**
   * One turbine: a gold housing along its axis, a chrome lip, the spinning
   * fan face and a dark nose cone. `at` is the centre of the face, `yaw` 0
   * faces forward (+z) and π backwards, `pitch` tilts the face down.
   * `fairing`: instead of a plain can, a smooth nacelle that tapers back into
   * the body, on a low wide swell that blends it in; `sunk` is how far the
   * axis sits above the body surface (m). The body is below the turbine
   * (-y) as built: `roll` turns it round its axis for a body to one side.
   */
  const turbine = (at: Vector3, d: number, len: number, yaw: number, pitch: number, fairing?: { sunk: number }, roll = 0) => {
    // Built facing +z with the face at z = 0, then turned and moved into place.
    const place = Matrix.RotationYawPitchRoll(yaw, pitch, roll).multiply(Matrix.Translation(at.x, at.y, at.z));
    const piece = (m: Mesh, local: Matrix) => {
      m.bakeTransformIntoVertices(local.multiply(place));
      return m;
    };
    const alongZ = Matrix.RotationX(Math.PI / 2);
    if (fairing) {
      // Lathe shells are built round y: scaled (x wide, z high), then laid along z.
      const R = d * 0.53;
      const shell = Matrix.Scaling(1.06, 1, 0.94).multiply(alongZ);
      c.part(piece(lathe("turboNacelle", (s) => R * (s < 0.12 ? 1 : Math.cos(((s - 0.12) / 0.88) * Math.PI * 0.5) ** 0.7), 0, len), shell), c.skin);
      const Rf = R * 1.8;
      const swell = (s: number) => Rf * Math.sin(Math.min(1, s / 0.22) * Math.PI * 0.5) * (s < 0.3 ? 1 : Math.cos(((s - 0.3) / 0.7) * Math.PI * 0.5) ** 0.8);
      c.part(piece(lathe("turboSwell", swell, 0.05, len * 1.25), Matrix.Scaling(1, 1, 0.3).multiply(alongZ).multiply(Matrix.Translation(0, -fairing.sunk - 0.012, 0))), c.skin);
    } else c.part(piece(MeshBuilder.CreateCylinder(`turboCase_${id}`, { diameter: d, height: len, tessellation: 24 }, scene), alongZ.multiply(Matrix.Translation(0, 0, -len / 2))), c.skin);
    c.part(piece(MeshBuilder.CreateTorus(`turboLip_${id}`, { diameter: d * 0.9, thickness: d * 0.13, tessellation: 28 }, scene), alongZ), c.chrome);
    // The disc faces -z as built: turned round to face +z.
    c.part(piece(MeshBuilder.CreateDisc(`turboFan_${id}`, { radius: d * 0.41, tessellation: 28 }, scene), Matrix.RotationY(Math.PI).multiply(Matrix.Translation(0, 0, 0.006))), fan);
    c.part(piece(MeshBuilder.CreateCylinder(`turboCone_${id}`, { diameterTop: 0, diameterBottom: d * 0.24, height: d * 0.2, tessellation: 16 }, scene), alongZ.multiply(Matrix.Translation(0, 0, d * 0.1))), c.dark);
  };

  for (const side of [1, -1]) {
    // Hood: on both sides of the stripes, half sunk in, tilted with the hood.
    const th = 0.83;
    const u = 0.5;
    const hx = f.edgeX(th) * u;
    const run = f.length * 0.06;
    const slope = Math.atan2(f.topAt(th - 0.03, u) - f.topAt(th + 0.03, u), run);
    const hd = 0.3;
    // A smooth nacelle, its tail dipping a little more than the hood so it
    // runs down into it towards the windscreen.
    const sunk = hd * 0.12;
    turbine(new Vector3(side * hx, g + f.topAt(th, u) + sunk, f.zAt(th) + 0.12), hd, 0.8, 0, slope - 0.07, { sunk });

    // Side: behind the door, in front of the rear wheel.
    const ts = f.tRear + f.archR / f.length + 0.07;
    const sp = f.surface(ts, 6);
    // The same smooth nacelle, lying against the side (rolled a quarter turn
    // so the body is inwards), short so it ends before the rear wheel, and
    // turned out a little so its tail runs into the side.
    const sd = 0.3;
    const sideSunk = sd * 0.12;
    turbine(new Vector3(side * (Math.abs(sp.x) + sideSunk), sp.y, sp.z + 0.2), sd, 0.4, side * 0.12, 0, { sunk: sideSunk }, -side * Math.PI * 0.5);
  }

  // Nose: a big black intake in each corner under the headlights, and a
  // splitter end plate under each.
  for (const side of [1, -1] as const) {
    c.part(buildSurfacePatch(scene, f, `turboIntake_${id}`, 0.925, 0.997, 4.1, 7.2, side, 0.006, 6, 5), c.grille);
    const ct = 0.97;
    const fence = MeshBuilder.CreateBox(`turboFence_${id}`, { width: 0.02, height: 0.09, depth: 0.3 }, scene);
    fence.position.set(side * f.halfWidth(ct) * 0.93, g + f.bottom(ct) - 0.03, f.zAt(ct) + 0.02);
    c.part(fence, c.dark);
  }

  // Tail: two big turbines facing back, low between the tail lights.
  const flames: TurboFlame[] = [];
  const rd = 0.3;
  const rh = f.bottom(0) + 0.2;
  const rz = endFaceZ(f, rh, -1) - 0.04;
  for (const side of [1, -1]) {
    const pos = new Vector3(side * 0.27, g + rh, rz);
    turbine(pos, rd, 0.34, Math.PI, 0);
    flames.push({ pos: pos.add(new Vector3(0, 0, -0.03)), dir: new Vector3(0, 0, -1), size: 0.3, len: 2.3 });
  }
  return flames;
}
