import { type BaseTexture, Color3, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { CarDef } from "./CarDefinitions";
import { endFaceZ, type BodyFrame } from "./CarBody";

/**
 * Working machines (tractor, forklift, cement mixer, road roller, fire
 * engine): the extra parts that make them what they are, some of them
 * animated (forks, drum, beacons).
 */
export type WorkKind = "tractor" | "forklift" | "mixer" | "roller" | "firetruck";
export const WORK_KINDS: ReadonlySet<string> = new Set<WorkKind>(["tractor", "forklift", "mixer", "roller", "firetruck"]);

/** Tractor: rear wheels drawn this much bigger than the physical wheel. */
export const TRACTOR_REAR = 1.75;
/** Road roller: the front drum radius relative to the physical wheel. */
export const ROLLER_DRUM = 0.78 / 0.7;

export interface WorkContext {
  scene: Scene;
  def: CarDef;
  f: BodyFrame;
  id: string;
  root: TransformNode;
  /** A static part, merged with the others of its material */
  part: (m: Mesh, mat: PBRMaterial) => Mesh;
  /** A mesh of its own (animated or with an animated material) */
  add: (m: Mesh, mat: PBRMaterial, parent?: TransformNode) => Mesh;
  mat: (name: string, color: Color3 | string, metallic: number, roughness: number) => PBRMaterial;
  /** Plain body colour (follows repaints) */
  skin: PBRMaterial;
  dark: PBRMaterial;
  chrome: PBRMaterial;
  accent: PBRMaterial;
  led: PBRMaterial;
  /** The tail lamps' plain red (lit with them, brighter when braking) */
  tail?: PBRMaterial;
  grille: PBRMaterial;
  /** Runs every frame with the time in seconds */
  animate: (fn: (t: number) => void) => void;
  /** A texture made for this car only (disposed with it) */
  own: (t: BaseTexture) => void;
}

export interface WorkResult {
  /** Road roller: the drum that is drawn instead of the front wheels */
  drum?: { steer: TransformNode; spin: TransformNode };
}

export function buildWorkParts(kind: WorkKind, c: WorkContext): WorkResult {
  switch (kind) {
    case "tractor":
      tractor(c);
      return {};
    case "forklift":
      forklift(c);
      return {};
    case "mixer":
      mixer(c);
      return {};
    case "roller":
      return { drum: roller(c) };
    case "firetruck":
      firetruck(c);
      return {};
  }
}

// ---- Helpers

/** Places a mesh between a and b with its local y axis along a → b. */
function alongY<T extends TransformNode>(m: T, a: Vector3, b: Vector3): T {
  m.position = a.add(b).scale(0.5);
  const dir = b.subtract(a).normalize();
  const axis = Vector3.Cross(Vector3.Up(), dir);
  const ang = Math.acos(Math.max(-1, Math.min(1, dir.y)));
  if (axis.lengthSquared() > 1e-8) m.rotationQuaternion = Quaternion.RotationAxis(axis.normalize(), ang);
  else if (dir.y < 0) m.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), Math.PI);
  return m;
}

export function tube(c: WorkContext, name: string, a: Vector3, b: Vector3, d: number, mat: PBRMaterial, tessellation = 12): Mesh {
  const m = MeshBuilder.CreateCylinder(`${name}_${c.id}`, { diameter: d, height: Vector3.Distance(a, b), tessellation }, c.scene);
  return c.part(alongY(m, a, b), mat);
}

/** A flat bar from a to b: `w` wide along x, `t` thick. */
function bar(c: WorkContext, name: string, a: Vector3, b: Vector3, w: number, t: number, mat: PBRMaterial): Mesh {
  const m = MeshBuilder.CreateBox(`${name}_${c.id}`, { width: w, height: Vector3.Distance(a, b), depth: t }, c.scene);
  return c.part(alongY(m, a, b), mat);
}

export function box(c: WorkContext, name: string, pos: Vector3, w: number, h: number, d: number, mat: PBRMaterial): Mesh {
  const m = MeshBuilder.CreateBox(`${name}_${c.id}`, { width: w, height: h, depth: d }, c.scene);
  m.position.copyFrom(pos);
  return c.part(m, mat);
}

/**
 * Curved mudguard over a wheel: plates along an arc in the y-z plane around
 * (y, z), from angle a0 to a1 (0 = forwards, π/2 = up, π = backwards).
 */
function arcGuard(c: WorkContext, x: number, y: number, z: number, radius: number, a0: number, a1: number, width: number, mat: PBRMaterial): void {
  const n = 12;
  const at = (a: number) => new Vector3(x, y + radius * Math.sin(a), z + radius * Math.cos(a));
  for (let k = 0; k < n; k++) bar(c, "guard", at(a0 + ((a1 - a0) * k) / n), at(a0 + ((a1 - a0) * (k + 1)) / n), width, 0.045, mat);
}

/** Merges meshes and adds them as one mesh of their own under `parent`. */
export function addMerged(c: WorkContext, name: string, list: Mesh[], mat: PBRMaterial, parent: TransformNode): Mesh {
  const m = list.length === 1 ? list[0] : Mesh.MergeMeshes(list, true, true)!;
  m.name = `${name}_${c.id}`;
  return c.add(m, mat, parent);
}

/** Rotating beacon: a dome whose glow sweeps on and off. */
export function beacon(c: WorkContext, name: string, pos: Vector3, color: Color3, rate = 7, phase = 0, size = 0.2): void {
  const base = MeshBuilder.CreateCylinder(`${name}Base_${c.id}`, { diameter: size * 1.1, height: 0.05, tessellation: 14 }, c.scene);
  base.position.set(pos.x, pos.y + 0.025, pos.z);
  c.part(base, c.dark);
  const m = c.mat(`${name}_${c.id}`, color, 0, 0.25);
  m.emissiveColor = color.clone();
  const dome = MeshBuilder.CreateCylinder(`${name}_${c.id}`, { diameterTop: size * 0.7, diameterBottom: size * 0.95, height: size * 0.8, tessellation: 14 }, c.scene);
  dome.position.set(pos.x, pos.y + 0.05 + size * 0.4, pos.z);
  c.add(dome, m);
  c.animate((t) => {
    m.emissiveIntensity = 0.35 + 3 * Math.max(0, Math.sin(t * rate + phase)) ** 6;
  });
}

const axles = (def: CarDef) => ({ zF: def.wheelbase * (1 - def.frontWeight), zR: -def.wheelbase * def.frontWeight });

/** Roof slab over the glass house, `over` metres bigger all round. */
export function roofSlab(c: WorkContext, over: number, mat: PBRMaterial): { y: number; x: number; z0: number; z1: number } {
  const { f, def } = c;
  const cab = def.body.cabin;
  const x = f.edgeX((cab.roofStart + cab.roofEnd) / 2) * cab.width + over;
  const z0 = f.zAt(cab.roofStart) - over;
  const z1 = f.zAt(cab.roofEnd) + over;
  const y = f.groundY + cab.roofHeight + 0.035;
  box(c, "roof", new Vector3(0, y, (z0 + z1) / 2), x * 2, 0.07, z1 - z0, mat);
  return { y, x, z0, z1 };
}

// ---- Tractor: giant rear tyres under round mudguards, an exhaust stack,
// front ballast weights and a three-point hitch at the back.
function tractor(c: WorkContext): void {
  const { def, f } = c;
  const g = f.groundY;
  const r = def.wheelRadius;
  const { zF, zR } = axles(def);
  const R = r * TRACTOR_REAR;
  const xw = def.track / 2;
  const tyreW = def.wheelWidth * TRACTOR_REAR;
  for (const side of [1, -1]) {
    // Rear mudguards: wide arcs over the big wheels, a flat step on top.
    arcGuard(c, side * xw, g + R, zR, R + 0.1, 0.1 * Math.PI, 0.93 * Math.PI, tyreW + 0.12, c.skin);
    bar(c, "guardStay", new Vector3(side * f.halfWidth(f.tRear) * 0.9, g + 1.2, zR + 0.2), new Vector3(side * (xw - tyreW * 0.3), g + R + (R + 0.1) * 0.75, zR + 0.25), 0.06, 0.06, c.dark);
    // Front mudguards (they follow the axle, not the steering).
    arcGuard(c, side * xw, g + r, zF, r + 0.08, 0.2 * Math.PI, 0.8 * Math.PI, def.wheelWidth + 0.08, c.skin);
    tube(c, "guardArm", new Vector3(side * (xw - def.wheelWidth / 2 - 0.05), g + r + 0.1, zF), new Vector3(side * (xw - 0.05), g + r + r * 0.95, zF), 0.05, c.dark);
  }
  // Front axle beam with its pivot under the engine.
  tube(c, "frontAxle", new Vector3(-xw + def.wheelWidth / 2, g + r, zF), new Vector3(xw - def.wheelWidth / 2, g + r, zF), 0.15, c.dark);
  box(c, "axlePivot", new Vector3(0, g + r + 0.12, zF), 0.3, 0.3, 0.4, c.dark);
  // Tall radiator grille on the nose and a rack of ballast weights in front of it.
  const gh = f.top(1) - 0.32;
  box(c, "noseGrille", new Vector3(0, g + gh, endFaceZ(f, gh, 1) - 0.01), f.halfWidth(1) * 1.5, 0.42, 0.04, c.grille);
  const wz = f.zAt(1) + 0.2;
  box(c, "weightRack", new Vector3(0, g + 0.62, wz - 0.12), 0.9, 0.12, 0.3, c.dark);
  for (let k = 0; k < 5; k++) box(c, "weight", new Vector3((k - 2) * 0.2, g + 0.9, wz), 0.17, 0.46, 0.34, c.dark);
  tube(c, "weightHandle", new Vector3(-0.45, g + 1.16, wz), new Vector3(0.45, g + 1.16, wz), 0.05, c.accent);
  // Exhaust stack and air intake on the hood, in front of the windscreen.
  const sz = f.zAt(def.body.cabin.end + 0.1);
  const sy = g + f.top(def.body.cabin.end + 0.1);
  tube(c, "stack", new Vector3(0.3, sy - 0.05, sz), new Vector3(0.3, g + 2.75, sz), 0.1, c.dark);
  tube(c, "stackGuard", new Vector3(0.3, sy + 0.35, sz), new Vector3(0.3, sy + 0.85, sz), 0.15, c.chrome);
  tube(c, "stackTip", new Vector3(0.3, g + 2.75, sz), new Vector3(0.3, g + 2.82, sz + 0.07), 0.1, c.dark);
  tube(c, "airIntake", new Vector3(-0.3, sy - 0.05, sz), new Vector3(-0.3, g + 2.2, sz), 0.07, c.dark);
  tube(c, "preCleaner", new Vector3(-0.3, g + 2.2, sz), new Vector3(-0.3, g + 2.36, sz), 0.16, c.chrome);
  // Three-point hitch and drawbar at the back.
  const zb = f.zAt(0);
  for (const side of [1, -1]) {
    tube(c, "lowerLink", new Vector3(side * 0.32, g + 0.75, zb + 0.25), new Vector3(side * 0.42, g + 0.5, zb - 0.45), 0.07, c.dark);
    tube(c, "liftArm", new Vector3(side * 0.3, g + 1.25, zb + 0.15), new Vector3(side * 0.42, g + 0.55, zb - 0.38), 0.05, c.accent);
  }
  tube(c, "topLink", new Vector3(0, g + 1.3, zb + 0.1), new Vector3(0, g + 1.0, zb - 0.45), 0.07, c.accent);
  tube(c, "hitchBar", new Vector3(-0.5, g + 0.5, zb - 0.45), new Vector3(0.5, g + 0.5, zb - 0.45), 0.07, c.dark);
  box(c, "drawbar", new Vector3(0, g + 0.42, zb - 0.2), 0.14, 0.06, 0.5, c.dark);
  // Cab roof, work lights and a beacon.
  const roof = roofSlab(c, 0.08, c.skin);
  for (const side of [1, -1]) box(c, "workLight", new Vector3(side * (roof.x - 0.12), roof.y + 0.03, roof.z1 - 0.02), 0.16, 0.09, 0.06, c.led);
  beacon(c, "beacon", new Vector3(-roof.x + 0.18, roof.y + 0.035, roof.z0 + 0.2), new Color3(1, 0.45, 0.02));
}

// ---- Forklift: a lifting mast in front with forks that go up and down,
// an overhead guard over the seat and a heavy counterweight at the back.
function forklift(c: WorkContext): void {
  const { def, f, scene } = c;
  const g = f.groundY;
  const cab = def.body.cabin;
  const mz = f.zAt(1) + 0.1;
  const MH = 2.3;
  // Outer mast: two channels with cross members, and the tilt cylinders.
  for (const side of [1, -1]) {
    box(c, "mastRail", new Vector3(side * 0.34, g + 0.12 + MH / 2, mz), 0.09, MH, 0.13, c.dark);
    tube(c, "tiltCyl", new Vector3(side * 0.38, g + 0.95, f.zAt(0.88)), new Vector3(side * 0.34, g + 1.15, mz - 0.07), 0.07, c.chrome);
  }
  for (const h of [0.2, 1.3, MH + 0.05]) box(c, "mastCross", new Vector3(0, g + h, mz), 0.78, 0.08, 0.1, c.dark);
  // Inner mast (slides up with the carriage) and the carriage with forks.
  const inner = new TransformNode(`mastInner_${c.id}`, scene);
  inner.parent = c.root;
  const innerParts: Mesh[] = [];
  for (const side of [1, -1]) {
    const rail = MeshBuilder.CreateBox("innerRail", { width: 0.07, height: 2.1, depth: 0.1 }, scene);
    rail.position.set(side * 0.25, g + 0.25 + 1.05, mz + 0.1);
    innerParts.push(rail);
  }
  const innerTop = MeshBuilder.CreateBox("innerTop", { width: 0.6, height: 0.07, depth: 0.09 }, scene);
  innerTop.position.set(0, g + 2.3, mz + 0.1);
  innerParts.push(innerTop);
  addMerged(c, "mastInner", innerParts, c.dark, inner);
  const carriage = new TransformNode(`carriage_${c.id}`, scene);
  carriage.parent = c.root;
  const steel = c.mat(`forks_${c.id}`, new Color3(0.13, 0.13, 0.14), 0.7, 0.45);
  const plate: Mesh[] = [];
  const forks: Mesh[] = [];
  const cz = mz + 0.2;
  const add = (list: Mesh[], w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = MeshBuilder.CreateBox("carriagePart", { width: w, height: h, depth: d }, scene);
    m.position.set(x, g + y, z);
    list.push(m);
  };
  add(plate, 0.98, 0.42, 0.06, 0, 0.42, cz);
  add(plate, 0.98, 0.05, 0.05, 0, 1.38, cz);
  for (let k = 0; k < 6; k++) add(plate, 0.035, 0.75, 0.035, (k / 5 - 0.5) * 0.92, 1.0, cz);
  for (const side of [1, -1]) {
    add(forks, 0.11, 0.55, 0.05, side * 0.27, 0.4, cz + 0.06);
    add(forks, 0.11, 0.045, 1.15, side * 0.27, 0.14, cz + 0.06 + 0.575);
  }
  addMerged(c, "carriage", plate, c.dark, carriage);
  addMerged(c, "forks", forks, steel, carriage);
  // Up and down every few seconds, the inner mast following at half the travel.
  c.animate((t) => {
    const lift = 0.62 * (1 - Math.cos((t * Math.PI * 2) / 7));
    carriage.position.y = lift;
    inner.position.y = lift * 0.5;
  });
  // Overhead guard: four posts and a slatted roof.
  const zf = f.zAt(cab.end + 0.04);
  const zr = f.zAt(cab.start - 0.02);
  const xg = f.halfWidth(0.5) * 0.9;
  const gy = g + cab.roofHeight + 0.12;
  for (const side of [1, -1]) {
    tube(c, "guardPost", new Vector3(side * xg, g + f.top(cab.end + 0.08) - 0.02, f.zAt(cab.end + 0.1)), new Vector3(side * xg, gy, zf), 0.075, c.dark);
    tube(c, "guardPost", new Vector3(side * xg, g + f.top(cab.start - 0.04) - 0.02, zr), new Vector3(side * xg, gy, zr), 0.075, c.dark);
    tube(c, "guardRail", new Vector3(side * xg, gy, zr), new Vector3(side * xg, gy, zf), 0.07, c.dark);
  }
  for (let k = 0; k <= 5; k++) box(c, "guardSlat", new Vector3(0, gy + 0.03, zr + ((zf - zr) * k) / 5), xg * 2 + 0.06, 0.04, 0.07, c.dark);
  for (const side of [1, -1]) box(c, "workLight", new Vector3(side * xg, gy - 0.02, zf + 0.07), 0.12, 0.09, 0.05, c.led);
  // Counterweight: a heavy rounded block across the tail.
  const cw = MeshBuilder.CreateCylinder(`counterweight_${c.id}`, { diameter: 0.55, height: def.body.width * 0.98, tessellation: 20 }, scene);
  cw.rotation.z = Math.PI / 2;
  cw.position.set(0, g + 0.42, f.zAt(0) + 0.06);
  c.part(cw, c.dark);
  beacon(c, "beacon", new Vector3(0, gy + 0.05, zr + 0.12), new Color3(1, 0.45, 0.02), 8);
}

// ---- Cement mixer: a big striped drum that turns all the time, on
// pedestals over the chassis, with a hopper, a chute and a water tank.
function mixer(c: WorkContext): void {
  const { f, scene } = c;
  const g = f.groundY;
  const deck = f.top(0.3);
  const tilt = 0.2;
  const zRear = f.zAt(0.08);
  const zFront = f.zAt(0.66);
  const L = (zFront - zRear) / Math.cos(tilt);
  // Drum outline: radius along the axis (u = 0 at the opening at the back).
  const profile: [number, number][] = [[0, 0.42], [0.1, 0.72], [0.3, 1.06], [0.62, 1.08], [0.84, 0.88], [0.96, 0.5], [1, 0.12]];
  const radiusAt = (u: number) => {
    for (let i = 1; i < profile.length; i++) {
      if (u <= profile[i][0]) {
        const [u0, r0] = profile[i - 1];
        const [u1, r1] = profile[i];
        return r0 + ((r1 - r0) * (u - u0)) / (u1 - u0);
      }
    }
    return profile[profile.length - 1][1];
  };
  const axisY = (u: number) => g + deck + 1.16 + (0.62 - u) * L * Math.sin(tilt);
  const p0 = new Vector3(0, axisY(0), zRear);
  const p1 = new Vector3(0, axisY(1), zFront);
  const axis = new TransformNode(`drumAxis_${c.id}`, scene);
  axis.parent = c.root;
  alongY(axis, p0, p0.add(p1.subtract(p0).normalize()));
  axis.position.copyFrom(p0);
  const spin = new TransformNode(`drumSpin_${c.id}`, scene);
  spin.parent = axis;
  const shape = profile.map(([u, r]) => new Vector3(r, u * L, 0));
  const shell = MeshBuilder.CreateLathe(`drum_${c.id}`, { shape, tessellation: 36, sideOrientation: Mesh.DOUBLESIDE }, scene);
  c.add(shell, c.skin, spin);
  // Two helical stripes in the accent colour, so the turning shows.
  const stripes: Mesh[] = [];
  const n = 110;
  for (const strand of [0, Math.PI]) {
    for (let k = 0; k < n; k++) {
      const u = 0.06 + (0.88 * k) / (n - 1);
      const a = u * Math.PI * 2 * 1.5 + strand;
      const rr = radiusAt(u) + 0.012;
      const s = MeshBuilder.CreateBox("stripe", { width: 0.3, height: 0.16, depth: 0.03 }, scene);
      s.position.set(rr * Math.cos(a), u * L, rr * Math.sin(a));
      s.rotation.y = Math.PI / 2 - a;
      stripes.push(s);
    }
  }
  addMerged(c, "drumStripes", stripes, c.accent, spin);
  const lip = MeshBuilder.CreateTorus(`drumLip_${c.id}`, { diameter: 0.86, thickness: 0.06, tessellation: 24 }, scene);
  c.add(lip, c.chrome, spin);
  c.animate((t) => {
    spin.rotation.y = (t * Math.PI * 2) / 3.2;
  });
  // Pedestals: a tall front frame and a rear roller frame.
  const front = g + axisY(0.95) - 0.45;
  box(c, "frontPedestal", new Vector3(0, (g + deck + front) / 2, zFront - 0.15), 1.3, front - g - deck, 0.3, c.dark);
  const legTop = g + axisY(0.18) - Math.sqrt(Math.max(0.01, radiusAt(0.18) ** 2 - 0.55 ** 2)) - 0.03;
  for (const side of [1, -1]) bar(c, "rearLeg", new Vector3(side * 0.75, g + deck, zRear + 0.75), new Vector3(side * 0.55, legTop, zRear + 0.75), 0.14, 0.2, c.dark);
  // Hopper over the opening, chute under it.
  const hopper = MeshBuilder.CreateCylinder(`hopper_${c.id}`, { diameterTop: 0.95, diameterBottom: 0.36, height: 0.5, tessellation: 4 }, scene);
  hopper.rotation.y = Math.PI / 4;
  hopper.position.set(0, p0.y + 0.55, zRear - 0.18);
  c.part(hopper, c.dark);
  const chute = MeshBuilder.CreateBox(`chute_${c.id}`, { width: 0.4, height: 0.04, depth: 1.15 }, scene);
  chute.rotation.x = -0.5;
  chute.position.set(0, p0.y - 0.62, zRear - 0.55);
  c.part(chute, c.dark);
  for (const side of [1, -1]) {
    const lipS = MeshBuilder.CreateBox(`chuteSide_${c.id}`, { width: 0.03, height: 0.14, depth: 1.15 }, scene);
    lipS.rotation.x = -0.5;
    lipS.position.set(side * 0.2, p0.y - 0.56, zRear - 0.53);
    c.part(lipS, c.dark);
  }
  // Rear ladder up to the hopper.
  const zl = f.zAt(0) - 0.04;
  for (const side of [1, -1]) tube(c, "ladderRail", new Vector3(side * 0.25, g + 0.65, zl), new Vector3(side * 0.25, p0.y + 0.2, zRear - 0.45), 0.05, c.chrome);
  for (let k = 0; k < 6; k++) {
    const u = k / 6;
    const y = g + 0.75 + (p0.y + 0.2 - g - 0.75) * u;
    const z = zl + (zRear - 0.45 - zl) * u;
    tube(c, "ladderRung", new Vector3(-0.25, y, z), new Vector3(0.25, y, z), 0.035, c.chrome);
  }
  // Water tank behind the cab and a fuel tank on the side.
  tube(c, "waterTank", new Vector3(0.72, g + deck, f.zAt(0.69)), new Vector3(0.72, g + deck + 0.9, f.zAt(0.69)), 0.5, c.chrome, 18);
  const fz = (f.zAt(f.tRear) + f.zAt(f.tFront)) / 2 + 0.9;
  const fx = -(f.halfWidth(0.5) - 0.32);
  tube(c, "fuelTank", new Vector3(fx, g + 0.42, fz - 0.5), new Vector3(fx, g + 0.42, fz + 0.5), 0.46, c.chrome, 18);
  const roof = roofSlab(c, 0.03, c.skin);
  beacon(c, "beacon", new Vector3(0, roof.y + 0.035, (roof.z0 + roof.z1) / 2), new Color3(1, 0.45, 0.02));
}

// ---- Road roller: a steel drum in place of the front wheels, held in a
// steering yoke; a canopy over the operator.
function roller(c: WorkContext): { steer: TransformNode; spin: TransformNode } {
  const { def, f, scene } = c;
  const g = f.groundY;
  const r = def.wheelRadius;
  const { zF } = axles(def);
  const R = r * ROLLER_DRUM;
  const W = def.track + def.wheelWidth * 0.5;
  const steer = new TransformNode(`drumSteer_${c.id}`, scene);
  steer.parent = c.root;
  steer.position.set(0, g + r, zF);
  const spin = new TransformNode(`drumSpinR_${c.id}`, scene);
  spin.parent = steer;
  spin.position.y = R - r;
  const drumSteel = c.mat(`drumSteel_${c.id}`, new Color3(0.42, 0.43, 0.45), 0.85, 0.38);
  const drum = MeshBuilder.CreateCylinder(`drum_${c.id}`, { diameter: R * 2, height: W, tessellation: 44 }, scene);
  drum.rotation.z = Math.PI / 2;
  c.add(drum, drumSteel, spin);
  // End rings, hub and spokes so the rolling shows.
  const ends: Mesh[] = [];
  for (const side of [1, -1]) {
    const ring = MeshBuilder.CreateTorus("drumRing", { diameter: R * 2 - 0.08, thickness: 0.07, tessellation: 36 }, scene);
    ring.rotation.z = Math.PI / 2;
    ring.position.x = side * (W / 2 + 0.005);
    ends.push(ring);
    const hub = MeshBuilder.CreateCylinder("drumHub", { diameter: 0.42, height: 0.08, tessellation: 18 }, scene);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = side * (W / 2 + 0.03);
    ends.push(hub);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const sp = MeshBuilder.CreateBox("drumSpoke", { width: 0.03, height: R * 0.75, depth: 0.08 }, scene);
      sp.position.set(side * (W / 2 + 0.012), Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5);
      sp.rotation.x = a;
      ends.push(sp);
    }
  }
  addMerged(c, "drumEnds", ends, c.dark, spin);
  // Yoke: side plates, a beam over the drum, scraper bars front and back.
  const yoke: Mesh[] = [];
  const top = R - r + R + 0.12;
  for (const side of [1, -1]) {
    const y0 = R - r + 0.25;
    const plate = MeshBuilder.CreateBox("yokePlate", { width: 0.08, height: top - y0, depth: 0.5 }, scene);
    plate.position.set(side * (W / 2 + 0.1), (top + y0) / 2, 0);
    const arm = MeshBuilder.CreateBox("yokeArm", { width: 0.08, height: 0.32, depth: 0.16 }, scene);
    arm.position.set(side * (W / 2 + 0.1), R - r + 0.12, 0);
    yoke.push(arm);
    yoke.push(plate);
  }
  const beam = MeshBuilder.CreateBox("yokeBeam", { width: W + 0.28, height: 0.16, depth: 0.55 }, scene);
  beam.position.y = top;
  yoke.push(beam);
  addMerged(c, "yoke", yoke, c.skin, steer);
  const scrapers: Mesh[] = [];
  for (const end of [1, -1]) {
    const s = MeshBuilder.CreateBox("scraper", { width: W, height: 0.05, depth: 0.06 }, scene);
    s.position.set(0, -r + 0.12, end * (R + 0.06));
    scrapers.push(s);
  }
  const spray = MeshBuilder.CreateCylinder("sprayBar", { diameter: 0.05, height: W, tessellation: 8 }, scene);
  spray.rotation.z = Math.PI / 2;
  spray.position.set(0, R - r + R * 0.75, R * 0.75);
  scrapers.push(spray);
  addMerged(c, "scrapers", scrapers, c.dark, steer);
  // Canopy on four posts over the cab.
  const cab = def.body.cabin;
  const roof = roofSlab(c, 0.14, c.skin);
  for (const side of [1, -1]) {
    for (const t of [cab.start - 0.01, cab.end + 0.01]) {
      const z = f.zAt(t);
      tube(c, "ropsPost", new Vector3(side * (roof.x - 0.07), g + f.top(t) - 0.03, z), new Vector3(side * (roof.x - 0.07), roof.y, z), 0.08, c.dark);
    }
  }
  // Engine grille on the tail, a step and a beacon.
  const gh = f.top(0) - 0.4;
  box(c, "tailGrille", new Vector3(0, g + gh, endFaceZ(f, gh, -1) - 0.012), f.halfWidth(0) * 1.3, 0.4, 0.03, c.grille);
  beacon(c, "beacon", new Vector3(0, roof.y + 0.035, (roof.z0 + roof.z1) / 2), new Color3(1, 0.45, 0.02));
  return { steer, spin };
}

// ---- Fire engine: equipment lockers with roller shutters, a turntable
// ladder on the roof, red and blue flashing lights, a hose reel.
function firetruck(c: WorkContext): void {
  const { def, f, scene } = c;
  const g = f.groundY;
  const cab = def.body.cabin;
  const deck = f.top(0.3);
  const alu = c.mat(`alu_${c.id}`, new Color3(0.72, 0.73, 0.75), 0.9, 0.32);
  const { zF, zR } = axles(def);
  const archR = def.wheelRadius + 0.07;
  // Lockers between and around the wheel openings, below the cab line.
  const zEnd = f.zAt(cab.start) - 0.12;
  const spans: [number, number][] = [
    [f.zAt(0) + 0.12, zR - archR - 0.1],
    [zR + archR + 0.1, Math.min(zEnd, zF - archR - 0.1)],
  ];
  for (const side of [1, -1]) {
    for (const [z0, z1] of spans) {
      if (z1 - z0 < 0.4) continue;
      const t = f.tAtZ((z0 + z1) / 2);
      const x = side * (f.halfWidth(t) * 0.985 + 0.012);
      const y0 = 0.85;
      const y1 = deck - 0.2;
      box(c, "shutter", new Vector3(x, g + (y0 + y1) / 2, (z0 + z1) / 2), 0.02, y1 - y0, z1 - z0 - 0.06, alu);
      for (let k = 1; k < 10; k++) box(c, "shutterLine", new Vector3(x + side * 0.011, g + y0 + ((y1 - y0) * k) / 10, (z0 + z1) / 2), 0.01, 0.012, z1 - z0 - 0.08, c.dark);
      box(c, "shutterHandle", new Vector3(x + side * 0.02, g + y0 + 0.07, (z0 + z1) / 2), 0.03, 0.04, Math.min(0.6, (z1 - z0) * 0.5), c.chrome);
      box(c, "step", new Vector3(side * (f.halfWidth(t) + 0.05), g + 0.6, (z0 + z1) / 2), 0.2, 0.04, z1 - z0 - 0.1, alu);
    }
  }
  // Turntable at the back of the roof and the ladder lying forwards over the cab.
  const ly = g + Math.max(deck + 0.75, cab.roofHeight + 0.18);
  const tz = f.zAt(0.12);
  tube(c, "turntable", new Vector3(0, g + deck, tz), new Vector3(0, g + deck + 0.28, tz), 1.35, c.dark, 24);
  box(c, "ladderPivot", new Vector3(0, (g + deck + 0.28 + ly) / 2, tz), 1.0, ly - g - deck - 0.28, 0.7, c.skin);
  const lz0 = tz - 0.4;
  const lz1 = f.zAt(cab.roofEnd) - 0.35;
  for (const [half, dy, z1] of [[0.44, 0, lz1], [0.36, 0.17, lz1 - 0.8]] as const) {
    for (const side of [1, -1]) box(c, "ladderRail", new Vector3(side * half, ly + dy + 0.1, (lz0 + z1) / 2), 0.05, 0.13, z1 - lz0, alu);
    const n = Math.floor((z1 - lz0) / 0.32);
    for (let k = 0; k <= n; k++) box(c, "ladderRung", new Vector3(0, ly + dy + 0.08, lz0 + 0.12 + k * 0.3), half * 2, 0.035, 0.035, c.dark);
  }
  box(c, "ladderRest", new Vector3(0, (g + cab.roofHeight + ly) / 2 + 0.03, lz1 - 0.3), 0.5, ly - g - cab.roofHeight, 0.12, c.dark);
  // Hose reel on the back and a chrome bumper in front.
  const rz = f.zAt(0) - 0.22;
  tube(c, "hoseReel", new Vector3(-0.42, g + 1.15, rz), new Vector3(0.42, g + 1.15, rz), 0.6, c.skin, 20);
  tube(c, "hose", new Vector3(-0.36, g + 1.15, rz), new Vector3(0.36, g + 1.15, rz), 0.66, c.dark, 20);
  for (const side of [1, -1]) tube(c, "reelArm", new Vector3(side * 0.45, g + 1.15, rz), new Vector3(side * 0.45, g + 1.3, rz + 0.22), 0.06, c.chrome);
  box(c, "bumper", new Vector3(0, g + 0.62, f.zAt(1) + 0.06), def.body.width * 1.02, 0.26, 0.16, c.chrome);
  // Light bar on the cab roof, beacons on the rear corners: red and blue in turn.
  const red = c.mat(`flashRed_${c.id}`, new Color3(1, 0.05, 0.04), 0, 0.25);
  red.emissiveColor = new Color3(1, 0.04, 0.03);
  const blue = c.mat(`flashBlue_${c.id}`, new Color3(0.08, 0.25, 1), 0, 0.25);
  blue.emissiveColor = new Color3(0.06, 0.25, 1);
  const by = g + cab.roofHeight + 0.07;
  const bz = f.zAt(cab.roofEnd) + 0.05;
  box(c, "lightBar", new Vector3(0, by, bz), 1.7, 0.08, 0.26, c.dark);
  const lamp = (x: number, y: number, z: number, w: number, mat: PBRMaterial) => {
    const m = MeshBuilder.CreateBox(`flash_${c.id}`, { width: w, height: 0.11, depth: 0.22 }, scene);
    m.position.set(x, y, z);
    c.add(m, mat);
  };
  for (let k = 0; k < 4; k++) lamp((k - 1.5) * 0.41, by + 0.08, bz, 0.37, k % 2 === 0 ? red : blue);
  const rearY = g + deck + 0.08;
  for (const side of [1, -1]) lamp(side * (f.halfWidth(0.02) - 0.15), rearY, f.zAt(0.02), 0.2, side > 0 ? red : blue);
  c.animate((t) => {
    // Double flashes: red, then blue.
    const p = (t * 1.6) % 1;
    const flash = (q: number) => (q >= 0 && q < 0.5 && (q * 8) % 1 < 0.55 ? 3.2 : 0.15);
    red.emissiveIntensity = flash(p);
    blue.emissiveIntensity = flash(p - 0.5);
  });
}
