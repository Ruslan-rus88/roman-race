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
  // Blue and turquoise, white-hot in the middle with a little warm glow.
  glow.addColorStop(0, "#ffffff");
  glow.addColorStop(0.14, "#ffe2b0");
  glow.addColorStop(0.24, "#ff9a4a");
  glow.addColorStop(0.34, "#7fd0ff");
  glow.addColorStop(0.55, "#2a8cff");
  glow.addColorStop(0.8, "#38e0e8");
  glow.addColorStop(1, "#0b3070");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, S, S);
  // Curved blades: dark, so the glow shows in the gaps between them.
  const blades = 11;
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
  // Stator: thin straight spokes in front of the blades.
  ctx.strokeStyle = "rgba(20, 24, 32, 0.9)";
  ctx.lineWidth = 3;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    ctx.beginPath();
    ctx.moveTo(R + Math.cos(a) * R * 0.2, R + Math.sin(a) * R * 0.2);
    ctx.lineTo(R + Math.cos(a) * R * 0.93, R + Math.sin(a) * R * 0.93);
    ctx.stroke();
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

  // Deep shadow inside the side niches.
  const voidMat = c.mat(`turboVoid_${id}`, new Color3(0.004, 0.005, 0.007), 0, 0.95);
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

    // Side: a deep niche in the body behind the door, the fan glowing at
    // the back of it (flush with the body, facing out), a chrome rim round
    // it and guide ribs at the back of the niche running towards the rear
    // wheel. Nothing stands out of the side.
    const archHalf = f.archR / f.length;
    const n0 = f.tRear + archHalf + 0.005;
    const n1 = n0 + 0.13;
    c.part(buildSurfacePatch(scene, f, `turboNiche_${id}`, n0, n1, 4.3, 7.4, side as 1 | -1, 0.005, 6, 5), voidMat);
    // Raised gold edges along the top and the front of the niche, so its
    // inside reads as set back into the body.
    const edge = (pts: Vector3[]) => c.part(MeshBuilder.CreateTube(`turboNicheEdge_${id}`, { path: pts.map((p) => new Vector3(side * (p.x + 0.012), p.y, p.z)), radius: 0.016, tessellation: 8, cap: Mesh.CAP_ALL }, scene), c.skin);
    const along: Vector3[] = [];
    for (let i = 0; i <= 8; i++) along.push(f.surface(n0 + ((n1 - n0) * i) / 8, 7.4));
    edge(along);
    const down: Vector3[] = [];
    for (let i = 0; i <= 6; i++) down.push(f.surface(n1, 7.4 - (3.1 * i) / 6));
    edge(down);
    const ts = n0 + 0.075;
    const s = 5.9;
    const sp = f.surface(ts, s);
    const dt = f.surface(ts + 0.002, s).subtract(f.surface(ts - 0.002, s));
    const ds = f.surface(ts, s + 0.05).subtract(f.surface(ts, s - 0.05));
    let nrm = Vector3.Cross(ds, dt).normalize();
    if (nrm.x < 0) nrm = nrm.scale(-1);
    // Facing out along the side's normal (yaw π/2 turns +z to +x), tipped up a little with the side.
    const yaw = side * (Math.PI / 2);
    const tip = Math.atan2(nrm.y, nrm.x);
    const sd = 0.31;
    const at = new Vector3(side * (sp.x + nrm.x * 0.006), sp.y + nrm.y * 0.006, sp.z);
    turbine(at, sd, 0.05, yaw, -tip);
    // Guide ribs: three thin gold vanes across the back of the niche.
    for (const k of [0.3, 0.5, 0.7]) {
      const rs = 4.3 + (7.4 - 4.3) * k;
      const r0 = f.surface(n0 + 0.004, rs);
      const r1 = f.surface(n0 + 0.03, rs);
      const rib = MeshBuilder.CreateBox(`turboRib_${id}`, { width: 0.025, height: 0.012, depth: Math.abs(r1.z - r0.z) }, scene);
      rib.position.set(side * ((r0.x + r1.x) / 2 + 0.008), (r0.y + r1.y) / 2, (r0.z + r1.z) / 2);
      c.part(rib, c.skin);
    }
  }

  // Nose: a TS-X badge in the middle over the lower intake.
  const bh0 = f.bottom(1) + 0.215;
  const badgeTex = new DynamicTexture(`turboBadge_${id}`, { width: 192, height: 64 }, scene, true);
  {
    const bx = badgeTex.getContext() as CanvasRenderingContext2D;
    bx.fillStyle = "#0d0e10";
    bx.fillRect(0, 0, 192, 64);
    bx.strokeStyle = "#d4af37";
    bx.lineWidth = 4;
    bx.strokeRect(3, 3, 186, 58);
    bx.fillStyle = "#e8bf4a";
    bx.font = "italic 900 42px Arial, sans-serif";
    bx.textAlign = "center";
    bx.textBaseline = "middle";
    bx.fillText("TS-X", 96, 34);
    badgeTex.update();
  }
  c.own(badgeTex);
  const badgeMat = c.mat(`turboBadge_${id}`, Color3.White(), 0.3, 0.35);
  badgeMat.albedoTexture = badgeTex;
  const badge = MeshBuilder.CreatePlane(`turboBadge_${id}`, { width: 0.15, height: 0.05 }, scene);
  badge.rotation.y = Math.PI; // planes face -z as built
  badge.position.set(0, g + bh0, endFaceZ(f, bh0, 1) + 0.004);
  c.part(badge, badgeMat);

  // Nose: a big black intake in each corner under the headlights, and a
  // splitter end plate under each.
  for (const side of [1, -1] as const) {
    c.part(buildSurfacePatch(scene, f, `turboIntake_${id}`, 0.925, 0.997, 4.1, 7.2, side, 0.006, 6, 5), c.grille);
    const ct = 0.97;
    const fence = MeshBuilder.CreateBox(`turboFence_${id}`, { width: 0.02, height: 0.09, depth: 0.3 }, scene);
    fence.position.set(side * f.halfWidth(ct) * 0.93, g + f.bottom(ct) - 0.03, f.zAt(ct) + 0.02);
    c.part(fence, c.dark);
  }

  // ---- Tail, as in the rear photo: two big turbines side by side in the
  // middle, in a black mesh panel that fills the rear between the lights.
  const rb = f.bottom(0);
  const rTop = f.top(0);
  const face = (h: number) => endFaceZ(f, h, -1);
  const flames: TurboFlame[] = [];
  // Heights on the tail: the black bumper up to `bumperTop`, the turbines
  // over it up to the deck, the lights at the top corners.
  const bumperTop = rb + 0.18;
  const lampTop = f.topAt(0, 1) - 0.035;
  const lampBottom = Math.max(rb + 0.12, lampTop - 0.13);
  const rd = Math.min(0.36, rTop - 0.015 - bumperTop);
  const rh = bumperTop + rd / 2;
  for (const side of [1, -1]) {
    // Set into the tail: the face just behind the mesh, the housing inside the body.
    const pos = new Vector3(side * 0.2, g + rh, face(rh) - 0.012);
    turbine(pos, rd, 0.34, Math.PI, 0);
    flames.push({ pos: pos.add(new Vector3(0, 0, -0.03)), dir: new Vector3(0, 0, -1), size: 0.32, len: 2.4 });
  }
  const rearW = f.halfWidth(0.01) * 2;
  // Planes face -z (backwards) as built.
  const mesh = (w: number, y0: number, y1: number) => {
    const m = MeshBuilder.CreatePlane(`turboMesh_${id}`, { width: w, height: y1 - y0 }, scene);
    m.position.set(0, g + (y0 + y1) / 2, face((y0 + y1) / 2) - 0.004);
    c.part(m, c.grille);
  };
  mesh(rearW * 0.9, bumperTop - 0.01, lampBottom - 0.01);
  mesh(0.74, lampBottom - 0.012, rTop - 0.03);
  // The black bumper: full width, standing out of the tail up to the
  // turbines, with a step down in the middle under them.
  const bumper = MeshBuilder.CreateBox(`turboBumper_${id}`, { width: rearW * 0.95, height: bumperTop - rb + 0.02, depth: 0.1 }, scene);
  bumper.position.set(0, g + (rb + bumperTop) / 2 - 0.01, face(rb + 0.05) - 0.01);
  c.part(bumper, c.dark);
  for (const side of [1, -1]) {
    // Raised outer parts round the exhausts.
    const wing = MeshBuilder.CreateBox(`turboBumperSide_${id}`, { width: rearW * 0.3, height: 0.05, depth: 0.13 }, scene);
    wing.position.set(side * rearW * 0.33, g + bumperTop + 0.02, face(bumperTop) - 0.015);
    c.part(wing, c.dark);
  }
  // Third brake light: a short red strip at the top, under the edge of the deck.
  const bh = rTop - 0.012;
  const brake = MeshBuilder.CreateBox(`turboBrake_${id}`, { width: 0.42, height: 0.018, depth: 0.012 }, scene);
  brake.position.set(0, g + bh, face(bh) - 0.006);
  c.part(brake, c.tail ?? c.led);

  // ---- Engine cover: on each side of the stripes a black vent of long
  // slots running front to back, with gold bridges between them.
  for (const side of [1, -1]) {
    c.part(buildSurfacePatch(scene, f, `turboVent_${id}`, 0.05, 0.29, 12.05, 13.7, side as 1 | -1, 0.003, 8, 4), c.dark);
    for (let k = 0; k < 6; k++) {
      const u = 0.31 + k * 0.075;
      const path: Vector3[] = [];
      for (let i = 0; i <= 8; i++) {
        const t = 0.06 + (0.22 * i) / 8;
        path.push(new Vector3(side * f.edgeX(t) * u, g + f.topAt(t, u) + 0.01, f.zAt(t)));
      }
      c.part(MeshBuilder.CreateTube(`turboSlot_${id}`, { path, radius: 0.009, tessellation: 6, cap: Mesh.CAP_ALL }, scene), c.skin);
    }
  }

  // ---- The big wing: as wide as the car, over the deck, a gold main plane
  // and a flap above its trailing edge, big swept black end plates, on two
  // black posts leaning out a little.
  const b = c.def.body;
  const wt = 0.045;
  const wz = f.zAt(wt) - 0.02;
  const wy = g + f.top(wt) + 0.3;
  const span = b.width * 0.98;
  const main = MeshBuilder.CreateBox(`turboWing_${id}`, { width: span, height: 0.035, depth: 0.38 }, scene);
  main.position.set(0, wy, wz);
  main.rotation.x = -0.1;
  c.part(main, c.skin);
  const flap = MeshBuilder.CreateBox(`turboFlap_${id}`, { width: span * 0.98, height: 0.025, depth: 0.15 }, scene);
  flap.position.set(0, wy + 0.06, wz - 0.2);
  flap.rotation.x = -0.45;
  c.part(flap, c.skin);
  // End plate outline (z, y) round the wing: low at the front, tall and swept at the back.
  const plate: [number, number][] = [[0.22, -0.05], [0.19, 0.04], [-0.08, 0.16], [-0.27, 0.15], [-0.28, -0.08], [0.02, -0.11]];
  for (const side of [1, -1]) {
    // Extruded along z, then turned so the thickness runs along x (shape x = -z).
    const ep = MeshBuilder.ExtrudeShape(`turboPlate_${id}`, {
      shape: plate.map(([z, y]) => new Vector3(-z, y, 0)),
      path: [new Vector3(0, 0, -0.008), new Vector3(0, 0, 0.008)],
      closeShape: true,
      cap: Mesh.CAP_ALL,
    }, scene);
    ep.bakeTransformIntoVertices(Matrix.RotationY(Math.PI / 2).multiply(Matrix.Translation((side * span) / 2, wy, wz)));
    c.part(ep, c.dark);
    // Post from the deck up to the wing's underside, leaning out at the top.
    const px = side * 0.45;
    const baseT = 0.075;
    const baseY = g + f.topAt(baseT, Math.min(1, 0.45 / f.edgeX(baseT)));
    const len = wy - 0.02 - baseY;
    // A slim blade post, leaning out a little.
    const post = MeshBuilder.CreateBox(`turboPost_${id}`, { width: 0.016, height: len, depth: 0.065 }, scene);
    post.position.set(px + side * len * 0.025, baseY + len / 2, (wz + f.zAt(baseT)) / 2);
    post.rotation.z = -side * 0.05;
    post.rotation.x = Math.atan2(f.zAt(baseT) - wz, len) * -1;
    c.part(post, c.dark);
  }
  return flames;
}
