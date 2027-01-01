import { Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Vector3 } from "@babylonjs/core";
import { OPENING_U, type BodyFrame, type Cockpit, type Opening } from "./CarBody";
import { box, tube, type WorkContext } from "./WorkParts";

/**
 * The open places of a built car: a pickup bed, and the cockpit of a car
 * without a roof (windshield, dashboard, seats and a driver). The body mesh
 * has real holes there (BodyFrame.bed, BodyFrame.cockpit); these parts line
 * them.
 */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const ribbon = (c: WorkContext, name: string, rows: Vector3[][], mat: PBRMaterial) =>
  c.part(MeshBuilder.CreateRibbon(`${name}_${c.id}`, { pathArray: rows, sideOrientation: Mesh.DOUBLESIDE }, c.scene), mat);

/** An ellipsoid of this size (full width, height and depth) */
export function blob(c: WorkContext, name: string, pos: Vector3, w: number, h: number, d: number, mat: PBRMaterial): Mesh {
  const m = MeshBuilder.CreateSphere(`${name}_${c.id}`, { diameterX: w, diameterY: h, diameterZ: d, segments: 10 }, c.scene);
  m.position.copyFrom(pos);
  return c.part(m, mat);
}

/** A tube through several points */
export function pipe(c: WorkContext, name: string, path: Vector3[], radius: number, mat: PBRMaterial): Mesh {
  return c.part(MeshBuilder.CreateTube(`${name}_${c.id}`, { path, radius, tessellation: 10, cap: Mesh.CAP_ALL }, c.scene), mat);
}

/** A point of the opening's rim (x to the right) */
const rim = (f: BodyFrame, t: number) => new Vector3(f.edgeX(t) * OPENING_U, f.groundY + f.topAt(t, OPENING_U), f.zAt(t));

/** Floor and walls of an opening, covers over the wheels that reach into it, and a trim round its edge. */
function tub(c: WorkContext, o: Opening, mat: PBRMaterial, trim: PBRMaterial): void {
  const { f } = c;
  const g = f.groundY;
  const n = 14;
  const ts = Array.from({ length: n + 1 }, (_, i) => lerp(o.t0, o.t1, i / n));
  const foot = (t: number, side: number) => new Vector3(side * f.edgeX(t) * OPENING_U * 0.97, g + o.floor, f.zAt(t));
  const edge = (t: number, side: number) => rim(f, t).multiplyByFloats(side, 1, 1);
  for (const side of [1, -1]) ribbon(c, "tubSide", [ts.map((t) => edge(t, side)), ts.map((t) => foot(t, side))], mat);
  ribbon(c, "tubFloor", [ts.map((t) => foot(t, 1)), ts.map((t) => foot(t, -1))], mat);
  for (const t of [o.t0, o.t1]) {
    const us = Array.from({ length: 9 }, (_, i) => -OPENING_U + (2 * OPENING_U * i) / 8);
    ribbon(c, "tubEnd", [us.map((u) => new Vector3(u * f.edgeX(t), g + f.topAt(t, Math.abs(u)), f.zAt(t))), us.map((u) => new Vector3(u * f.edgeX(t) * 0.97, g + o.floor, f.zAt(t)))], mat);
  }
  // Wheel housings: an arch over each wheel, from the wall to just inside the wheel well.
  const R = f.archR + 0.03;
  for (const axle of f.axleTs) {
    const za = f.zAt(axle);
    const z0 = Math.max(za - R, f.zAt(o.t0));
    const z1 = Math.min(za + R, f.zAt(o.t1));
    if (z1 - z0 < 0.02) continue;
    const rows: Vector3[][] = [[], [], []];
    for (let i = 0; i <= 12; i++) {
      const z = lerp(z0, z1, i / 12);
      const t = f.tAtZ(z);
      const arch = f.def.wheelRadius + Math.sqrt(Math.max(0, R * R - (z - za) ** 2));
      const h = Math.max(o.floor, Math.min(arch, f.topAt(t, 1) - 0.09));
      const x = f.wellX(t) - 0.03;
      rows[0].push(new Vector3(x, g + o.floor, z));
      rows[1].push(new Vector3(x, g + h, z));
      rows[2].push(new Vector3(Math.max(x, f.edgeX(t) * OPENING_U), g + h, z));
    }
    if (Math.max(...rows[1].map((p) => p.y)) < g + o.floor + 0.01) continue;
    for (const side of [1, -1]) {
      const at = (r: Vector3[]) => r.map((p) => p.multiplyByFloats(side, 1, 1));
      ribbon(c, "housingSide", [at(rows[0]), at(rows[1])], mat);
      ribbon(c, "housingTop", [at(rows[1]), at(rows[2])], mat);
    }
  }
  const up = new Vector3(0, 0.004, 0);
  const round = [...ts.map((t) => edge(t, 1)), ...[...ts].reverse().map((t) => edge(t, -1))].map((p) => p.add(up));
  pipe(c, "tubTrim", [...round, round[0]], 0.012, trim);
}

/** The pickup bed and what stands in it. */
export function buildBed(c: WorkContext, kind: "open" | "rollbar" | "spare"): void {
  const { f, def } = c;
  const o = f.bed;
  if (!o) return;
  const g = f.groundY;
  const liner = c.mat(`liner_${c.id}`, new Color3(0.035, 0.036, 0.038), 0.1, 0.85);
  tub(c, o, liner, c.dark);
  const z0 = f.zAt(o.t0);
  const z1 = f.zAt(o.t1);
  const tm = (o.t0 + o.t1) / 2;
  const half = f.edgeX(tm) * OPENING_U;
  for (let k = -2; k <= 2; k++) box(c, "bedRib", new Vector3(k * half * 0.3, g + o.floor + 0.008, (z0 + z1) / 2), 0.05, 0.016, z1 - z0 - 0.06, c.dark);
  if (kind === "rollbar") {
    const z = z1 - Math.min(0.2, (z1 - z0) * 0.3);
    const t = f.tAtZ(z);
    const x = f.edgeX(t) * 0.93;
    const y0 = g + f.topAt(t, 0.93) - 0.02;
    const y1 = g + def.body.cabin.roofHeight + 0.03;
    for (const [dz, k] of [[0, 1], [-0.1, 0.94]]) {
      pipe(c, "rollbar", [new Vector3(-x, y0, z + dz), new Vector3(-x * 0.9, lerp(y0, y1, 0.8 * k), z + dz), new Vector3(-x * 0.78, lerp(y0, y1, k), z + dz), new Vector3(x * 0.78, lerp(y0, y1, k), z + dz), new Vector3(x * 0.9, lerp(y0, y1, 0.8 * k), z + dz), new Vector3(x, y0, z + dz)], 0.03, c.chrome);
    }
    for (const side of [1, -1]) {
      const zb = Math.max(z0 + 0.06, z - (y1 - y0) * 1.2);
      const tb = f.tAtZ(zb);
      tube(c, "rollbarBrace", new Vector3(side * x * 0.88, lerp(y0, y1, 0.78), z - 0.05), new Vector3(side * f.edgeX(tb) * 0.93, g + f.topAt(tb, 0.93) - 0.01, zb), 0.045, c.chrome);
    }
  } else if (kind === "spare") {
    const r = Math.min(def.wheelRadius * 0.95, (z1 - z0) / 2 - 0.05, half - 0.06);
    const w = def.wheelWidth * 0.8;
    const at = new Vector3(0, g + o.floor + w / 2 + 0.02, (z0 + z1) / 2);
    const rubber = c.mat(`spare_${c.id}`, new Color3(0.016, 0.016, 0.017), 0, 0.92);
    const tire = MeshBuilder.CreateLathe(`spareTire_${c.id}`, {
      shape: [[0.62, -0.5], [0.94, -0.5], [1, -0.32], [1, 0.32], [0.94, 0.5], [0.62, 0.5]].map(([x, y]) => new Vector3(x * r, y * w, 0)),
      tessellation: 28, closed: true, sideOrientation: Mesh.DOUBLESIDE,
    }, c.scene);
    tire.position.copyFrom(at);
    c.part(tire, rubber);
    const disc = MeshBuilder.CreateCylinder(`spareRim_${c.id}`, { diameter: r * 1.26, height: w * 0.8, tessellation: 24 }, c.scene);
    disc.position.copyFrom(at);
    c.part(disc, c.mat(`spareRim_${c.id}`, "#7d838b", 0.7, 0.5));
    const nut = MeshBuilder.CreateCylinder(`spareNut_${c.id}`, { diameter: r * 0.3, height: w * 1.05, tessellation: 6 }, c.scene);
    nut.position.copyFrom(at);
    c.part(nut, c.dark);
  }
}

/** One seat: cushion, back and headrest. `y` is the top of the cushion, `z` the seat back. */
function seat(c: WorkContext, x: number, y: number, z: number, leather: PBRMaterial): void {
  const tilt = (m: Mesh, py: number, pz: number, a: number) => {
    m.position.set(x, py, pz);
    m.rotation.x = a;
    c.part(m, leather);
  };
  const piece = (w: number, h: number, d: number) => MeshBuilder.CreateSphere(`seat_${c.id}`, { diameterX: w, diameterY: h, diameterZ: d, segments: 8 }, c.scene);
  box(c, "seatBase", new Vector3(x, y - 0.06, z + 0.26), 0.44, 0.1, 0.46, leather);
  tilt(MeshBuilder.CreateBox(`seatBack_${c.id}`, { width: 0.44, height: 0.52, depth: 0.1 }, c.scene), y + 0.25, z - 0.03, -0.16);
  for (const s of [1, -1]) {
    const wing = piece(0.09, 0.5, 0.16);
    wing.position.set(x + s * 0.21, y + 0.24, z + 0.02);
    wing.rotation.x = -0.16;
    c.part(wing, leather);
  }
  tilt(piece(0.28, 0.19, 0.13), y + 0.6, z - 0.09, -0.16);
}

/** The driver: racing overall, gloves on the wheel, a helmet in the car's second colour. */
function driver(c: WorkContext, x: number, y: number, z: number, wheel: Vector3, interior: PBRMaterial): void {
  const suit = c.mat(`suit_${c.id}`, "#d9d4c8", 0, 0.85);
  const body = MeshBuilder.CreateSphere(`driver_${c.id}`, { diameterX: 0.44, diameterY: 0.64, diameterZ: 0.3, segments: 10 }, c.scene);
  body.position.set(x, y + 0.27, z + 0.14);
  body.rotation.x = -0.12;
  c.part(body, suit);
  blob(c, "helmet", new Vector3(x, y + 0.7, z + 0.14), 0.27, 0.29, 0.31, c.accent);
  blob(c, "visor", new Vector3(x, y + 0.715, z + 0.205), 0.235, 0.12, 0.215, interior);
  for (const s of [1, -1]) {
    const shoulder = new Vector3(x + s * 0.2, y + 0.46, z + 0.12);
    const elbow = new Vector3(x + s * 0.26, y + 0.26, z + 0.34);
    const hand = wheel.add(new Vector3(s * 0.15, 0.06, -0.01));
    pipe(c, "arm", [shoulder, elbow, hand], 0.052, suit);
    blob(c, "glove", hand, 0.1, 0.1, 0.1, interior);
    pipe(c, "leg", [new Vector3(x + s * 0.1, y + 0.05, z + 0.15), new Vector3(x + s * 0.13, y + 0.16, z + 0.5), new Vector3(x + s * 0.12, y - 0.08, z + 0.85)], 0.075, suit);
  }
}

/** Cockpit, seats, driver, windshield and what is behind the seats. `glass` is see-through. */
export function buildCockpit(c: WorkContext, glass: PBRMaterial): void {
  const { f, def, scene, id } = c;
  const o = f.cockpit as Cockpit;
  const k = def.body.cabin;
  const g = f.groundY;
  const interior = c.mat(`interior_${id}`, new Color3(0.02, 0.021, 0.024), 0.05, 0.6);
  const leather = c.mat(`leather_${id}`, "#6e3f22", 0, 0.55);
  tub(c, o, interior, c.dark);
  const roofY = g + k.roofHeight;
  const zDash = f.zAt(o.t1);
  const belt = (z: number) => g + f.top(f.tAtZ(z));
  const sx = Math.min(0.38, f.edgeX(f.tAtZ(o.backs[0])) * OPENING_U * 0.5);

  // Seats, and the driver on the left.
  o.backs.forEach((z) => {
    const y = Math.max(g + o.floor + 0.12, belt(z) - 0.42);
    for (const side of [1, -1]) seat(c, side * sx, y, z, leather);
  });
  const z = o.backs[0];
  const y = Math.max(g + o.floor + 0.12, belt(z) - 0.42);
  const hub = new Vector3(-sx, y + 0.34, Math.min(z + 0.6, zDash - 0.08));
  const wheel = MeshBuilder.CreateTorus(`steering_${id}`, { diameter: 0.34, thickness: 0.03, tessellation: 24 }, scene);
  wheel.rotation.x = -Math.PI / 2 + 0.4;
  wheel.position.copyFrom(hub);
  c.part(wheel, c.dark);
  tube(c, "column", hub, new Vector3(-sx, hub.y - 0.06, zDash + 0.02), 0.04, c.dark);
  driver(c, -sx, y, z, hub, interior);
  // Dashboard: a rounded roll under the windshield.
  const dashW = f.edgeX(o.t1) * OPENING_U * 1.94;
  blob(c, "dash", new Vector3(0, g + f.top(o.t1) - 0.06, zDash - 0.06), dashW, 0.2, 0.36, interior);

  if (k.open === "cage") {
    cage(c, o);
    return;
  }

  // ---- Windshield: curved glass in a frame
  const cols = 12;
  const low = Math.min(0.995, k.end);
  const xb = f.edgeX(low) * k.width;
  const xt = xb * (k.open === "speedster" ? 0.9 : 0.84);
  const pane = (s: number) =>
    Array.from({ length: cols + 1 }, (_, i) => {
      const v = -1 + (2 * i) / cols;
      const x = v * lerp(xb, xt, s);
      const zz = lerp(f.zAt(low) - 0.2 * v * v, f.zAt(k.roofEnd) - 0.12 * v * v, s);
      const t = f.tAtZ(zz);
      const base = f.topAt(t, Math.min(1, Math.abs(x) / f.edgeX(t))) - 0.01;
      return new Vector3(x, g + lerp(base, k.roofHeight - 0.05 * v * v, s), zz);
    });
  const rows = [0, 0.33, 0.66, 1].map(pane);
  ribbon(c, "windshield", rows, glass);
  const frame = k.open === "speedster" ? c.chrome : c.dark;
  const r = k.open === "speedster" ? 0.011 : 0.019;
  pipe(c, "screenTop", rows[3], r, frame);
  pipe(c, "screenBase", rows[0], r, c.dark);
  for (const e of [0, cols]) pipe(c, "screenPost", rows.map((row) => row[e]), r, frame);

  const last = o.backs[o.backs.length - 1];
  if (k.open === "speedster") {
    // A fairing behind each head, running out into the rear deck.
    const len = Math.max(0.5, Math.min(1.25, last - f.zAt(0.06)));
    for (const side of [1, -1]) {
      const shape: Vector3[] = [];
      for (let i = 0; i <= 16; i++) {
        const s = i / 16;
        shape.push(new Vector3(0.19 * (s < 0.12 ? Math.sqrt(1 - ((0.12 - s) / 0.12) ** 2) : Math.cos(((s - 0.12) / 0.88) * Math.PI * 0.5) ** 0.75), -s * len, 0));
      }
      const hump = MeshBuilder.CreateLathe(`hump_${id}`, { shape, tessellation: 24 }, scene);
      const zh = last - 0.1;
      const yh = belt(zh - 0.2) - 0.02;
      const drop = Math.atan2(belt(zh - len * 0.2) - belt(Math.max(f.zAt(0.01), zh - len)), len * 0.8);
      hump.bakeTransformIntoVertices(
        Matrix.RotationX(Math.PI / 2).multiply(Matrix.Scaling(1, (roofY - yh) / 0.19, 1)).multiply(Matrix.RotationX(-drop)).multiply(Matrix.Translation(side * sx, yh, zh)),
      );
      c.part(hump, c.skin);
    }
    return;
  }
  // ---- Convertible: a chrome hoop behind each seat and the folded roof
  for (const side of [1, -1]) {
    const y0 = belt(o.hoopZ) - 0.06;
    const top = Math.max(y0 + 0.2, roofY - 0.03);
    const path = Array.from({ length: 13 }, (_, i) => {
      const a = (i / 12) * Math.PI;
      return new Vector3(side * sx - 0.19 * Math.cos(a) * (0.9 + 0.1 * Math.abs(Math.cos(a))), lerp(y0, top, Math.sin(a) ** 0.55), o.hoopZ + 0.02 - 0.05 * Math.sin(a));
    });
    pipe(c, "hoop", path, 0.021, c.chrome);
  }
  const fabric = c.mat(`softTop_${id}`, new Color3(0.03, 0.028, 0.027), 0, 0.95);
  const zf = Math.max(f.zAt(0.06), f.zAt(o.t0) - 0.08);
  const tf = f.tAtZ(zf);
  for (const [dz, h, w] of [[0.05, 0.17, 1.62], [-0.07, 0.14, 1.56], [-0.18, 0.1, 1.46]]) blob(c, "softTop", new Vector3(0, g + f.top(tf) + 0.02, zf + dz), f.edgeX(tf) * w, h, 0.2, fabric);
}

/** Buggy: a cage of tubes over the seats. */
function cage(c: WorkContext, o: Cockpit): void {
  const { f, def } = c;
  const g = f.groundY;
  const k = def.body.cabin;
  const d = 0.055;
  const on = (t: number, u: number, side: number) => new Vector3(side * f.edgeX(t) * u, g + f.topAt(t, u) - 0.02, f.zAt(t));
  const roof = (z: number, side: number) => new Vector3(side * f.edgeX(f.tAtZ(z)) * k.width * 0.8, g + k.roofHeight, z);
  const tB = f.tAtZ(o.hoopZ);
  const zA = f.zAt(k.roofEnd);
  const tC = Math.max(0.05, f.tAtZ(o.hoopZ - 0.7));
  const at = (side: number) => ({ a0: on(k.end, k.width, side), a1: roof(zA, side), b0: on(tB, 0.92, side), b1: roof(o.hoopZ, side), c0: on(tC, 0.8, side) });
  const [R, L] = [at(1), at(-1)];
  const bar = (a: Vector3, b: Vector3, w = d) => tube(c, "cage", a, b, w, c.accent);
  for (const s of [R, L]) {
    pipe(c, "cageSide", [s.a0, s.a1, s.b1, s.c0], d / 2, c.accent);
    bar(s.b0, s.b1);
    for (const p of [s.a1, s.b1]) blob(c, "cageJoint", p, d * 1.3, d * 1.3, d * 1.3, c.accent);
  }
  bar(R.a1, L.a1);
  bar(R.b1, L.b1);
  bar(R.b1, L.b0, 0.04);
  bar(R.a1, L.b1, 0.04);
  bar(L.a1, R.b1, 0.04);
  bar(R.b1, L.c0, 0.04);
  bar(L.b1, R.c0, 0.04);
  // A low wind deflector where the windshield would be.
  const mid = Vector3.Lerp(R.a0, R.a1, 0.3);
  const midL = Vector3.Lerp(L.a0, L.a1, 0.3);
  bar(mid, midL, 0.03);
}
