import { Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Scene, Vector3, VertexData } from "@babylonjs/core";
import type { CarKit } from "./CarDefinitions";
import { endFaceZ, sideXAt } from "./CarBody";
import { signTexture } from "./CarTextures";
import { blob, pipe } from "./OpenParts";
import { turbines, type TurboFlame } from "./TurboParts";
import { beacon, box, tube, type WorkContext } from "./WorkParts";

/**
 * The parts a player bolts onto a built car: body kits, hood scoops and
 * blowers, roof racks, bull bars, fins, jets, exhausts and big wings. They
 * place themselves on any body from its lines (BodyFrame).
 */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** A flat-shaded solid out of triangles, all turned to face away from `centre`. */
function solid(scene: Scene, name: string, tris: [Vector3, Vector3, Vector3][], centre: Vector3): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  for (const [a, b, c] of tris) {
    const n = Vector3.Cross(a.subtract(b), c.subtract(b));
    const out = a.add(b).add(c).scale(1 / 3).subtract(centre);
    const i = positions.length / 3;
    for (const p of Vector3.Dot(n, out) >= 0 ? [a, b, c] : [a, c, b]) {
      positions.push(p.x, p.y, p.z);
      uvs.push(p.z, p.y);
    }
    indices.push(i, i + 1, i + 2);
  }
  const vd = new VertexData();
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  Object.assign(vd, { positions, indices, normals, uvs });
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/** A solid with this outline seen from the side (convex: [z, y, half width there]), as wide as each corner says. */
export function prism(scene: Scene, name: string, pts: [number, number, number][]): Mesh {
  const P = (k: number, side: number) => new Vector3(side * pts[k % pts.length][2], pts[k % pts.length][1], pts[k % pts.length][0]);
  const mid = pts.reduce((a, p) => a.add(new Vector3(0, p[1], p[0])), Vector3.Zero()).scale(1 / pts.length);
  const tris: [Vector3, Vector3, Vector3][] = [];
  for (let k = 0; k < pts.length; k++) {
    for (const s of [1, -1]) tris.push([P(k, s), P(k + 1, s), mid.add(new Vector3(s * (pts.reduce((a, p) => a + p[2], 0) / pts.length), 0, 0))]);
    tris.push([P(k, 1), P(k + 1, 1), P(k + 1, -1)], [P(k, 1), P(k + 1, -1), P(k, -1)]);
  }
  return solid(scene, name, tris, mid);
}

/**
 * A flat fin with some thickness from a polygon in the z-y plane (star-shaped
 * around its first point), flat-shaded: shark fins.
 */
export function finMesh(scene: Scene, name: string, pts: [number, number][], thickness: number): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => {
    const i = positions.length / 3;
    positions.push(...a, ...b, ...c);
    indices.push(i, i + 1, i + 2);
  };
  const h = thickness / 2;
  // Thinner towards the edges away from the root.
  const P = (k: number, side: number) => {
    const [z, y] = pts[k];
    const taper = k === 0 ? 1 : 0.35;
    return [side * h * taper, y, z];
  };
  for (let k = 1; k < pts.length - 1; k++) {
    tri(P(0, 1), P(k, 1), P(k + 1, 1));
    tri(P(0, -1), P(k + 1, -1), P(k, -1));
  }
  for (let k = 0; k < pts.length; k++) {
    const n = (k + 1) % pts.length;
    tri(P(k, 1), P(k, -1), P(n, -1));
    tri(P(k, 1), P(n, -1), P(n, 1));
  }
  return fromTriangles(scene, name, positions, indices);
}

/**
 * A thin bat-wing membrane in the z-y plane: a straight leading edge from
 * `front` to `tip`, and a trailing edge from `rear` to `tip` cut into
 * `scallops` arcs (the gaps between a bat's finger bones). Drawn two-sided.
 */
export function batWingMesh(scene: Scene, name: string, front: [number, number], rear: [number, number], tip: [number, number], scallops: number, depth: number): Mesh {
  const n = scallops * 8;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const lz = front[0] + (tip[0] - front[0]) * s;
    const ly = front[1] + (tip[1] - front[1]) * s;
    // Trailing edge: straight line rear → tip, pulled towards the leading
    // edge in arcs that vanish at the root and at the tip.
    let tz = rear[0] + (tip[0] - rear[0]) * s;
    let ty = rear[1] + (tip[1] - rear[1]) * s;
    const cut = Math.abs(Math.sin(s * scallops * Math.PI)) * depth * Math.sin(s * Math.PI);
    tz += (lz - tz) * cut;
    ty += (ly - ty) * cut;
    positions.push(0, ly, lz, 0, ty, tz);
    if (i < n) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return fromTriangles(scene, name, positions, indices);
}

function fromTriangles(scene: Scene, name: string, positions: number[], indices: number[]): Mesh {
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  // (Texture coordinates only so that it can be merged with the other parts.)
  Object.assign(vd, { positions, indices, normals, uvs: new Array((positions.length / 3) * 2).fill(0) });
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/** Cartoon eyes on the nose and a toothy grin under it. */
export function sharkFace(c: WorkContext): void {
  const { scene, id, f } = c;
  const g = f.groundY;
  const glossy = (name: string, color: Color3, metallic: number, roughness: number) => {
    const m = c.mat(`${name}_${id}`, color, metallic, roughness);
    m.clearCoat.isEnabled = true;
    m.clearCoat.intensity = 1;
    m.clearCoat.roughness = 0.04;
    return m;
  };
  const white = glossy("teeth", new Color3(0.95, 0.95, 0.92), 0, 0.3);
  const black = glossy("pupil", new Color3(0.005, 0.005, 0.006), 0.1, 0.08);
  const mouth = c.mat(`mouth_${id}`, new Color3(0.35, 0.03, 0.05), 0, 0.6);
  for (const side of [1, -1] as const) {
    // Big cartoon eye on the nose.
    const te = 0.875;
    const ep = f.surface(te, 9.2);
    const eye = MeshBuilder.CreateSphere(`eye_${id}`, { diameter: 0.17, segments: 12 }, scene);
    eye.position.set(side * (Math.abs(ep.x) - 0.02), ep.y, ep.z);
    c.part(eye, white);
    const pupil = MeshBuilder.CreateSphere(`pupilB_${id}`, { diameter: 0.095, segments: 10 }, scene);
    pupil.position.set(side * (Math.abs(ep.x) + 0.055), ep.y + 0.01, ep.z + 0.02);
    c.part(pupil, black);
    const glint = MeshBuilder.CreateSphere(`glint_${id}`, { diameter: 0.03, segments: 6 }, scene);
    glint.position.set(side * (Math.abs(ep.x) + 0.1), ep.y + 0.035, ep.z + 0.04);
    c.part(glint, c.led);
  }
  // The grin: a dark red mouth under the nose with two rows of teeth.
  const mt = 0.975;
  const mh = f.bottom(mt) + 0.11;
  const mz = endFaceZ(f, mh, 1) - 0.05;
  const mw = f.halfWidth(mt) * 1.55;
  box(c, "mouth", new Vector3(0, g + mh, mz), mw, 0.11, 0.12, mouth);
  const nTeeth = 9;
  for (let k = 0; k < nTeeth; k++) {
    const x = (k / (nTeeth - 1) - 0.5) * mw * 0.92;
    const curve = (x / mw) ** 2 * 0.1;
    for (const row of [1, -1]) {
      const tooth = MeshBuilder.CreateCylinder(`tooth_${id}`, { diameterTop: 0, diameterBottom: 0.045, height: 0.055, tessellation: 4 }, scene);
      if (row > 0) tooth.rotation.x = Math.PI; // upper row points down
      tooth.position.set(x, g + mh + row * 0.03 + curve, mz + 0.062);
      c.part(tooth, white);
    }
  }
}

/** A cannon on the hood at station t: a turret with a long barrel. Returns its muzzle (car coordinates). */
export function cannon(c: WorkContext, t: number, signText?: string): Vector3 {
  const { scene, id, f } = c;
  const gun = c.mat(`cannon_${id}`, new Color3(0.06, 0.06, 0.07), 0.85, 0.32);
  const z = f.zAt(t);
  const y = f.groundY + f.top(t);
  // Turret ring and the mount block on it.
  const ring = MeshBuilder.CreateCylinder(`cannonRing_${id}`, { diameter: 0.5, height: 0.08, tessellation: 24 }, scene);
  ring.position.set(0, y + 0.03, z);
  c.part(ring, c.dark);
  box(c, "cannonMount", new Vector3(0, y + 0.17, z + 0.02), 0.26, 0.22, 0.6, gun);
  // Barrel: tilted up a little, reaching past the nose; reinforcing rings and a muzzle brake.
  const tilt = 0.1;
  const len = 1.45;
  const by = y + 0.2;
  const along = (d: number) => new Vector3(0, by + Math.sin(tilt) * d, z + 0.1 + Math.cos(tilt) * d);
  const barrel = MeshBuilder.CreateCylinder(`cannonBarrel_${id}`, { diameterTop: 0.13, diameterBottom: 0.17, height: len, tessellation: 20 }, scene);
  barrel.rotation.x = Math.PI / 2 - tilt;
  barrel.position.copyFrom(along(len / 2));
  c.part(barrel, gun);
  for (const [d, dia] of [[0.32, 0.2], [0.75, 0.18]] as const) {
    const band = MeshBuilder.CreateTorus(`cannonBand_${id}`, { diameter: dia, thickness: 0.035, tessellation: 20 }, scene);
    band.rotation.x = Math.PI / 2 - tilt;
    band.position.copyFrom(along(d));
    c.part(band, c.chrome);
  }
  const brake = MeshBuilder.CreateCylinder(`cannonMuzzle_${id}`, { diameter: 0.21, height: 0.2, tessellation: 20 }, scene);
  brake.rotation.x = Math.PI / 2 - tilt;
  brake.position.copyFrom(along(len - 0.06));
  c.part(brake, c.chrome);
  const bore = MeshBuilder.CreateDisc(`cannonBore_${id}`, { radius: 0.07, tessellation: 16 }, scene);
  bore.rotation.x = -tilt + Math.PI; // facing forward
  bore.position.copyFrom(along(len + 0.045));
  c.part(bore, c.dark);
  if (signText) {
    // Sign boards on both sides of the mount, readable from either side.
    const sign = litSign(c, signText, 0.18);
    for (const side of [1, -1]) {
      const board = MeshBuilder.CreatePlane(`cannonSign_${id}`, { width: 0.56, height: 0.175 }, scene);
      board.rotation.y = -side * Math.PI / 2;
      board.position.set(side * 0.135, y + 0.19, z + 0.02);
      c.part(board, sign);
    }
  }
  return along(len + 0.1);
}

function litSign(c: WorkContext, text: string, glow: number): PBRMaterial {
  const m = c.mat(`sign_${c.id}`, Color3.White(), 0, 0.45);
  m.albedoTexture = signTexture(c.scene, text);
  m.emissiveTexture = m.albedoTexture;
  m.emissiveColor = new Color3(glow, glow, glow);
  c.own(m.albedoTexture);
  return m;
}

// ---- Placing

/** Pitch that lays a part on the hood or the deck at station t (rad; nose down is positive). */
function slopeAt(c: WorkContext, t: number): number {
  const d = 0.03;
  const [a, b] = [Math.max(0, t - d), Math.min(1, t + d)];
  return Math.atan2(c.f.top(a) - c.f.top(b), (b - a) * c.f.length);
}

/** Puts a mesh built round the origin (y up, z forward) on the body's centre line at station t. */
function onTop(c: WorkContext, m: Mesh, t: number, mat: PBRMaterial, x = 0, up = 0): void {
  m.bakeTransformIntoVertices(Matrix.RotationX(slopeAt(c, t)).multiply(Matrix.Translation(x, c.f.groundY + c.f.topAt(t, Math.abs(x) / c.f.edgeX(t)) + up, c.f.zAt(t))));
  c.part(m, mat);
}

/** An air scoop: open at the front, running out flat at the back. Sits on y = 0, its middle at z = 0. */
function scoop(c: WorkContext, w: number, h: number, len: number): [Mesh, Mesh] {
  const n = len / 2;
  const body = prism(c.scene, `scoop_${c.id}`, [[n, -0.04, w / 2], [n - 0.03, h, w * 0.44], [n * 0.1, h * 0.95, w * 0.42], [-n * 0.6, h * 0.4, w * 0.38], [-n, -0.04, w * 0.34]]);
  const mouth = prism(c.scene, `scoopIn_${c.id}`, [[n + 0.004, 0.015, w * 0.43], [n - 0.022, h - 0.02, w * 0.385], [n - 0.06, h - 0.02, w * 0.38], [n - 0.05, 0.015, w * 0.42]]);
  return [body, mouth];
}

/** Pop-up headlights: a painted box on each side of the hood with a lit rectangular lamp in it. */
export function buildPopups(c: WorkContext): void {
  const { f, scene, id } = c;
  const t = 0.9;
  const x = f.edgeX(t) * 0.7;
  for (const side of [1, -1]) {
    const at = (m: Mesh, mat: PBRMaterial) => {
      m.position.set(side * x, f.groundY + f.topAt(t, 0.7), f.zAt(t));
      c.part(m, mat);
    };
    at(prism(scene, `popup_${id}`, [[0.13, -0.05, 0.16], [0.13, 0.125, 0.155], [-0.1, 0.115, 0.15], [-0.19, 0, 0.15], [-0.19, -0.05, 0.15]]), c.skin);
    at(prism(scene, `popupIn_${id}`, [[0.134, 0.0, 0.142], [0.134, 0.112, 0.138], [0.1, 0.112, 0.138], [0.1, 0, 0.142]]), c.dark);
    at(prism(scene, `popupLamp_${id}`, [[0.142, 0.018, 0.12], [0.142, 0.096, 0.118], [0.1, 0.096, 0.118], [0.1, 0.018, 0.12]]), c.led);
  }
}

// ---- Hood

function hood(c: WorkContext, kind: NonNullable<CarKit["hood"]>, mid: boolean): { muzzle?: Vector3 } {
  const { f, scene, id, def } = c;
  const t0 = def.body.cabin.end;
  const room = (0.95 - t0) * f.length;
  switch (kind) {
    case "scoop": {
      const [s, m] = scoop(c, 0.52, 0.11, Math.min(0.75, room * 0.75));
      const t = lerp(t0, 0.95, 0.48);
      onTop(c, s, t, c.skin);
      onTop(c, m, t, c.dark);
      return {};
    }
    case "twin":
      for (const side of [1, -1]) {
        const [s, m] = scoop(c, 0.27, 0.085, Math.min(0.6, room * 0.65));
        const t = lerp(t0, 0.95, 0.48);
        const x = side * Math.min(0.32, f.edgeX(t) * 0.5);
        onTop(c, s, t, c.skin, x);
        onTop(c, m, t, c.dark, x);
      }
      return {};
    case "turbines": {
      const turbine = turbines(c);
      const th = Math.max(0.83, t0 + 0.07);
      const u = 0.5;
      const d = Math.min(0.34, f.edgeX(th) * 0.5);
      for (const side of [1, -1]) {
        const at = new Vector3(side * f.edgeX(th) * u, f.groundY + f.topAt(th, u) + d * 0.03, f.zAt(th) + 0.12);
        turbine(at, d, Math.min(0.8, room * 0.9), 0, slopeAt(c, th) - 0.07, { sunk: d * 0.03 });
      }
      return {};
    }
    case "cannon":
      return { muzzle: cannon(c, clamp(0.76, t0 + 0.09, 0.86)) };
    case "blower": {
      // Out of the hood above the engine; behind the cabin when that is where the engine is and there is room.
      const back = def.body.cabin.start;
      const behind = mid && !f.bed && !f.cockpit && back * f.length > 0.95;
      const t = behind ? back * 0.52 : lerp(t0, 0.95, 0.42);
      const y = f.groundY + f.top(t);
      const z = f.zAt(t);
      const ribs = c.mat(`blower_${id}`, "#b9bec6", 1, 0.3);
      box(c, "blowerBase", new Vector3(0, y + 0.02, z), 0.44, 0.1, 0.6, c.dark);
      // The ribbed case, its pulleys and belt at the front.
      const casing = MeshBuilder.CreateCylinder(`blower_${id}`, { diameter: 0.3, height: 0.48, tessellation: 20 }, scene);
      casing.rotation.x = Math.PI / 2;
      casing.scaling.z = 0.62; // (its height, as it lies)
      casing.position.set(0, y + 0.14, z);
      c.part(casing, ribs);
      for (let k = -4; k <= 4; k++) box(c, "blowerRib", new Vector3(0, y + 0.15, z + k * 0.05), 0.325, 0.19, 0.012, ribs);
      for (const [py, d] of [[0.17, 0.15], [0.03, 0.18]]) {
        const pulley = MeshBuilder.CreateCylinder(`pulley_${id}`, { diameter: d, height: 0.07, tessellation: 20 }, scene);
        pulley.rotation.x = Math.PI / 2;
        pulley.position.set(0, y + py, z + 0.31);
        c.part(pulley, c.chrome);
      }
      box(c, "belt", new Vector3(0, y + 0.1, z + 0.31), 0.16, 0.15, 0.05, c.dark);
      // The scoop on top with three round throats.
      const top = prism(scene, `injector_${id}`, [[0.25, 0, 0.2], [0.27, 0.13, 0.2], [0.1, 0.15, 0.19], [-0.2, 0.08, 0.16], [-0.24, 0, 0.16]]);
      top.position.set(0, y + 0.23, z);
      c.part(top, c.accent);
      for (const x of [-0.125, 0, 0.125]) {
        const throat = MeshBuilder.CreateCylinder(`throat_${id}`, { diameter: 0.105, height: 0.03, tessellation: 18 }, scene);
        throat.rotation.x = Math.PI / 2;
        throat.position.set(x, y + 0.295, z + 0.262);
        c.part(throat, c.dark);
        const lip = MeshBuilder.CreateTorus(`throatLip_${id}`, { diameter: 0.108, thickness: 0.014, tessellation: 20 }, scene);
        lip.rotation.x = Math.PI / 2;
        lip.position.set(x, y + 0.295, z + 0.278);
        c.part(lip, c.chrome);
      }
      return {};
    }
  }
}

// ---- Roof

function onRoof(c: WorkContext, kind: NonNullable<CarKit["roof"]>): void {
  const { f, def, scene, id } = c;
  const k = def.body.cabin;
  const y = f.groundY + k.roofHeight + (k.open ? 0.03 : 0.012);
  const z0 = f.zAt(k.roofStart);
  const z1 = f.zAt(k.roofEnd);
  const zm = (z0 + z1) / 2;
  const half = f.edgeX((k.roofStart + k.roofEnd) / 2) * k.width * (k.open ? 0.8 : 0.72);
  switch (kind) {
    case "lightbar": {
      const z = z1 - 0.1;
      box(c, "lightBar", new Vector3(0, y + 0.085, z), half * 1.75, 0.095, 0.1, c.dark);
      for (const side of [1, -1]) box(c, "lightBarFoot", new Vector3(side * half * 0.75, y + 0.02, z), 0.05, 0.08, 0.06, c.dark);
      for (let i = 0; i < 6; i++) box(c, "lightBarLed", new Vector3((i - 2.5) * half * 0.285, y + 0.085, z + 0.048), half * 0.24, 0.062, 0.014, c.led);
      return;
    }
    case "scoop": {
      const [s, m] = scoop(c, 0.5, 0.15, 0.6);
      for (const [mesh, mat] of [[s, c.skin], [m, c.dark]] as const) {
        mesh.position.set(0, y, z1 - 0.3);
        c.part(mesh, mat);
      }
      return;
    }
    case "taxi": {
      const z = lerp(z0, z1, 0.6);
      box(c, "taxi", new Vector3(0, y + 0.1, z), 0.56, 0.17, 0.15, c.mat(`taxi_${id}`, "#ffd21f", 0, 0.4));
      box(c, "taxiFoot", new Vector3(0, y + 0.01, z), 0.6, 0.03, 0.2, c.dark);
      const sign = litSign(c, "TAXI", 0.75);
      for (const side of [1, -1]) {
        const board = MeshBuilder.CreatePlane(`taxiSign_${id}`, { width: 0.52, height: 0.155 }, scene);
        if (side > 0) board.rotation.y = Math.PI; // planes face backwards as built
        board.position.set(0, y + 0.1, z + side * 0.0765);
        c.part(board, sign);
      }
      return;
    }
    case "siren": {
      const z = lerp(z0, z1, 0.55);
      box(c, "sirenBar", new Vector3(0, y + 0.03, z), half * 1.7, 0.05, 0.2, c.dark);
      box(c, "sirenHorn", new Vector3(0, y + 0.09, z), 0.3, 0.08, 0.16, c.chrome);
      beacon(c, "sirenR", new Vector3(half * 0.58, y + 0.045, z), new Color3(1, 0.04, 0.03), 9, 0, 0.2);
      beacon(c, "sirenL", new Vector3(-half * 0.58, y + 0.045, z), new Color3(0.04, 0.16, 1), 9, Math.PI, 0.2);
      return;
    }
    case "rack":
    case "luggage": {
      const len = clamp((z1 - z0) * 0.95, 0.6, 2.4);
      const h = y + 0.11;
      for (const side of [1, -1]) {
        tube(c, "rackRail", new Vector3(side * half * 0.92, h, zm - len / 2), new Vector3(side * half * 0.92, h, zm + len / 2), 0.032, c.dark);
        tube(c, "rackRail", new Vector3(side * half * 0.92, h + 0.07, zm - len / 2), new Vector3(side * half * 0.92, h + 0.07, zm + len / 2), 0.022, c.dark);
        for (const e of [-0.5, 0, 0.5]) tube(c, "rackPost", new Vector3(side * half * 0.92, y - 0.05, zm + len * e * 0.9), new Vector3(side * half * 0.92, h + 0.07, zm + len * e * 0.9), 0.026, c.dark);
      }
      const bars = Math.max(3, Math.round(len / 0.22));
      for (let i = 0; i <= bars; i++) box(c, "rackBar", new Vector3(0, h, zm - len / 2 + (len * i) / bars), half * 1.84, 0.018, 0.034, c.dark);
      for (const e of [-1, 1]) tube(c, "rackEnd", new Vector3(-half * 0.92, h + 0.07, zm + (e * len) / 2), new Vector3(half * 0.92, h + 0.07, zm + (e * len) / 2), 0.022, c.dark);
      if (kind === "rack") return;
      // Suitcases with straps, and a rolled-up tent.
      const tan = c.mat(`case_${id}`, "#8a5a2c", 0, 0.6);
      const green = c.mat(`tent_${id}`, "#4f6b3a", 0, 0.9);
      const long = Math.min(0.62, len * 0.6);
      const zc = zm - len / 2 + long / 2 + 0.03;
      box(c, "case", new Vector3(-half * 0.42, h + 0.11, zc), half * 0.8, 0.19, long, tan);
      box(c, "case2", new Vector3(half * 0.45, h + 0.085, zc), half * 0.74, 0.14, long * 0.9, c.accent);
      for (const [x, w, hh] of [[-half * 0.42, half * 0.81, 0.2], [half * 0.45, half * 0.75, 0.15]]) for (const e of [-0.25, 0.25]) box(c, "strap", new Vector3(x, h + 0.01 + hh / 2 + 0.005, zc + e * long), w, hh, 0.025, c.dark);
      const roll = Math.min(0.24, len - long - 0.06);
      if (roll > 0.08) {
        const tent = MeshBuilder.CreateCylinder(`tent_${id}`, { diameter: roll, height: half * 1.6, tessellation: 16 }, scene);
        tent.rotation.z = Math.PI / 2;
        tent.position.set(0, h + roll / 2, zc + long / 2 + roll / 2 + 0.03);
        c.part(tent, green);
      }
      return;
    }
  }
}

// ---- Front

function front(c: WorkContext, kind: NonNullable<CarKit["front"]>): void {
  const { f, scene, id } = c;
  const g = f.groundY;
  const fb = f.bottom(1);
  const w = f.halfWidth(0.99);
  switch (kind) {
    case "shark":
      return sharkFace(c);
    case "lamps": {
      // Four round lamps on a bar across the edge of the hood.
      const t = 0.965;
      const y = g + f.top(t) + 0.055;
      const z = f.zAt(1) + 0.02;
      const d = clamp(w * 0.26, 0.16, 0.21);
      box(c, "lampBar", new Vector3(0, y - 0.05, z - 0.07), d * 5, 0.03, 0.05, c.dark);
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * d * 1.22;
        const can = MeshBuilder.CreateCylinder(`rallyLamp_${id}`, { diameterTop: d, diameterBottom: d * 0.55, height: 0.11, tessellation: 22 }, scene);
        can.rotation.x = Math.PI / 2;
        can.position.set(x, y + d * 0.3, z - 0.02);
        c.part(can, c.dark);
        const ring = MeshBuilder.CreateTorus(`rallyRing_${id}`, { diameter: d * 0.95, thickness: 0.018, tessellation: 24 }, scene);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y + d * 0.3, z + 0.036);
        c.part(ring, c.chrome);
        blob(c, "rallyLens", new Vector3(x, y + d * 0.3, z + 0.03), d * 0.86, d * 0.86, 0.04, c.led);
      }
      return;
    }
    case "bullbar": {
      const z = f.zAt(1) + 0.13;
      const low = g + fb + 0.02;
      const top = g + f.top(0.97) + 0.1;
      const r = 0.028;
      const x = w * 0.5;
      pipe(c, "bullHoop", [new Vector3(-x, low, z), new Vector3(-x * 0.98, lerp(low, top, 0.86), z), new Vector3(-x * 0.86, top, z - 0.01), new Vector3(x * 0.86, top, z - 0.01), new Vector3(x * 0.98, lerp(low, top, 0.86), z), new Vector3(x, low, z)], r, c.chrome);
      const bend = (h: number, out: number) => pipe(c, "bullBar", [new Vector3(-out, h, z - 0.2), new Vector3(-out * 0.84, h, z - 0.02), new Vector3(out * 0.84, h, z - 0.02), new Vector3(out, h, z - 0.2)], r, c.chrome);
      bend(lerp(low, top, 0.3), w * 1.0);
      bend(lerp(low, top, 0.62), w * 0.98);
      for (const side of [1, -1]) tube(c, "bullArm", new Vector3(side * x * 0.9, low + 0.06, z), new Vector3(side * x * 0.9, low + 0.06, z - 0.4), 0.05, c.dark);
      return;
    }
    case "plow": {
      // A curved blade, a little wider than the car, on two arms.
      const yellow = c.mat(`plow_${id}`, "#f5b21a", 0.3, 0.45);
      const half = f.halfWidth(0.9) + 0.06;
      const low = g + 0.07;
      const high = g + Math.max(0.5, f.top(1) - 0.02);
      const z = f.zAt(1) + 0.32;
      const arc = (s: number, off: number) => new Vector3(0, lerp(low, high, s), z + 0.16 * (2 * s - 1) ** 2 + off);
      const row = (x: number, off: number) => Array.from({ length: 9 }, (_, i) => arc(i / 8, off + 0.05 * (x / half) ** 2).add(new Vector3(x, 0, 0)));
      const xs = Array.from({ length: 9 }, (_, i) => -half + (half * i) / 4);
      c.part(MeshBuilder.CreateRibbon(`plow_${id}`, { pathArray: xs.map((x) => row(x, 0)), sideOrientation: Mesh.DOUBLESIDE }, scene), yellow);
      pipe(c, "plowTop", xs.map((x) => row(x, 0)[8]), 0.022, yellow);
      pipe(c, "plowEdge", xs.map((x) => row(x, 0)[0]), 0.02, c.chrome);
      for (const side of [1, -1]) {
        pipe(c, "plowSide", row(side * half, 0), 0.02, yellow);
        box(c, "plowRib", new Vector3(side * half * 0.45, lerp(low, high, 0.45), z - 0.03), 0.05, (high - low) * 0.75, 0.05, c.dark);
        tube(c, "plowArm", new Vector3(side * half * 0.45, lerp(low, high, 0.35), z - 0.02), new Vector3(side * half * 0.4, g + fb + 0.03, f.zAt(0.96)), 0.07, c.dark);
      }
      return;
    }
  }
}

// ---- Sides

/** An arch over each wheel, standing out from the body by `out`, as tall as `tall`; with bolts. */
function arches(c: WorkContext, out: number, tall: number, mat: PBRMaterial, bolts: PBRMaterial | null): void {
  const { f, def } = c;
  const g = f.groundY;
  const n = 22;
  for (const axle of [f.tFront, f.tRear]) {
    const za = f.zAt(axle);
    for (const side of [1, -1]) {
      // From inside the wheel opening out over the edge and back to the body, above it.
      const rows: Vector3[][] = [[], [], [], [], []];
      for (let i = 0; i <= n; i++) {
        const a = lerp(-0.12, Math.PI + 0.12, i / n);
        const p = (r: number, x: (bodyX: number) => number) => {
          const z = za + Math.cos(a) * r;
          const t = clamp(f.tAtZ(z), 0, 1);
          const h = Math.min(Math.max(def.wheelRadius + Math.sin(a) * r, f.bottom(t) + 0.005), f.topAt(t, 1) + 0.004);
          const bodyX = Math.max(sideXAt(f, t, h), f.halfWidth(t) * 0.9);
          return new Vector3(side * x(bodyX), g + h, z);
        };
        const R = f.archR;
        rows[0].push(p(R - 0.012, (x) => x - 0.05));
        rows[1].push(p(R - 0.012, (x) => x + out));
        rows[2].push(p(R + 0.022, (x) => x + out));
        rows[3].push(p(R + tall * 0.7, (x) => x + out * 0.55));
        rows[4].push(p(R + tall, (x) => x - 0.012));
        if (bolts && i % 3 === 2 && i < n) blob(c, "bolt", p(R + tall * 0.55, (x) => x + out * 0.72), 0.03, 0.03, 0.03, bolts);
      }
      for (let r = 0; r + 1 < rows.length; r++) c.part(MeshBuilder.CreateRibbon(`flare_${c.id}`, { pathArray: [rows[r], rows[r + 1]], sideOrientation: Mesh.DOUBLESIDE }, c.scene), mat);
    }
  }
}

function sides(c: WorkContext, kind: NonNullable<CarKit["sides"]>): void {
  const { f, def, scene, id } = c;
  const g = f.groundY;
  const a = f.archR / f.length;
  const z0 = f.zAt(f.tRear + a) + 0.03;
  const z1 = f.zAt(f.tFront - a) - 0.03;
  const tm = (f.tRear + f.tFront) / 2;
  const ride = def.body.rideHeight;
  const fb = f.bottom(1);
  const nose = endFaceZ(f, fb + 0.03, 1);
  const frontW = f.halfWidth(0.97);
  const tailZ = endFaceZ(f, f.bottom(0) + 0.04, -1);
  const rearW = f.halfWidth(0.02);
  const plate = (name: string, pts: [number, number, number][], x: number, y: number, z: number, mat: PBRMaterial, roll = 0) => {
    const m = prism(scene, `${name}_${id}`, pts);
    m.position.set(x, y, z);
    m.rotation.z = roll;
    c.part(m, mat);
  };
  if (kind === "sport" || kind === "race") {
    const race = kind === "race";
    for (const side of [1, -1]) {
      const x = side * (f.halfWidth(tm) + 0.015);
      // Skirt: a blade along the sill that turns up in front of the rear wheel.
      box(c, "blade", new Vector3(x, g + ride - 0.005, (z0 + z1) / 2), race ? 0.17 : 0.13, 0.024, z1 - z0, c.dark);
      box(c, "sill", new Vector3(x - side * 0.015, g + ride + 0.05, (z0 + z1) / 2), 0.07, 0.09, z1 - z0, c.skin);
      plate("skirtFin", [[0.17, 0, 0.009], [0.02, 0.15, 0.009], [-0.05, 0.15, 0.009], [-0.03, 0, 0.009]], x + side * 0.05, g + ride, z0 + 0.06, race ? c.accent : c.dark);
      // Corner blades at the front.
      for (const [h, s] of race ? [[0.1, 1], [0.21, 0.85]] : [[0.14, 1]]) {
        plate("dive", [[0.13 * s, -0.03, 0.02], [0.11 * s, -0.018, 0.02], [-0.16 * s, 0.05, 0.085 * s], [-0.16 * s, 0.036, 0.085 * s]], side * (f.halfWidth(0.95) + 0.045 * s), g + f.bottom(0.95) + h, f.zAt(0.95), c.dark, side * 0.14);
      }
    }
    // Front: a lip, for racing a wide splitter with end plates and stays.
    const out = race ? 0.15 : 0.05;
    box(c, "lip", new Vector3(0, g + fb - 0.004, nose - 0.11 + out / 2), frontW * (race ? 2.12 : 2.0), 0.02, 0.24 + out, c.dark);
    if (race) {
      for (const side of [1, -1]) {
        plate("splitterEnd", [[0.16, 0, 0.008], [0.1, 0.1, 0.008], [-0.14, 0.12, 0.008], [-0.14, -0.01, 0.008]], side * frontW * 1.05, g + fb, nose - 0.03, c.accent);
        tube(c, "stay", new Vector3(side * frontW * 0.55, g + fb, nose + out - 0.04), new Vector3(side * frontW * 0.5, g + fb + 0.2, endFaceZ(f, fb + 0.2, 1) - 0.01), 0.014, c.chrome);
      }
      // Rear: a diffuser with tall fins.
      const y = g + f.bottom(0);
      plate("diffuser", [[0.34, -0.1, rearW * 0.84], [0.34, -0.07, rearW * 0.84], [-0.14, 0.06, rearW * 0.9], [-0.14, 0.03, rearW * 0.9]], 0, y, tailZ + 0.1, c.dark);
      for (let k = -3; k <= 3; k++) plate("diffuserFin", [[0.3, -0.12, 0.007], [0.3, -0.07, 0.007], [-0.16, 0.05, 0.007], [-0.17, -0.1, 0.007], [0.1, -0.15, 0.007]], k * rearW * 0.25, y, tailZ + 0.1, k % 3 ? c.dark : c.accent);
    } else box(c, "rearLip", new Vector3(0, g + f.bottom(0) + 0.015, tailZ - 0.02), rearW * 1.9, 0.05, 0.1, c.dark);
    return;
  }
  if (kind === "wide") {
    arches(c, 0.085, 0.11, c.skin, c.dark);
    for (const side of [1, -1]) {
      box(c, "wideSill", new Vector3(side * (f.halfWidth(tm) + 0.02), g + ride + 0.05, (z0 + z1) / 2), 0.1, 0.11, z1 - z0 + 0.04, c.skin);
      box(c, "wideBlade", new Vector3(side * (f.halfWidth(tm) + 0.035), g + ride - 0.008, (z0 + z1) / 2), 0.14, 0.02, z1 - z0 + 0.02, c.dark);
    }
    box(c, "wideLip", new Vector3(0, g + fb, nose - 0.08), frontW * 2.06, 0.022, 0.26, c.dark);
    return;
  }
  // Off-road: black plastic round the wheels and along the sills, side steps and a skid plate.
  const plastic = c.mat(`plastic_${id}`, new Color3(0.028, 0.029, 0.031), 0, 0.8);
  arches(c, 0.045, 0.085, plastic, c.chrome);
  for (const side of [1, -1]) {
    const x = f.halfWidth(tm);
    box(c, "cladding", new Vector3(side * (x + 0.002), g + ride + 0.1, (z0 + z1) / 2), 0.05, 0.2, z1 - z0 + 0.06, plastic);
    const ys = g + ride - 0.02;
    tube(c, "step", new Vector3(side * (x + 0.11), ys, z0 + 0.04), new Vector3(side * (x + 0.11), ys, z1 - 0.04), 0.07, c.chrome);
    for (const k of [0.15, 0.5, 0.85]) tube(c, "stepArm", new Vector3(side * (x + 0.11), ys, lerp(z0, z1, k)), new Vector3(side * (x - 0.1), ys + 0.05, lerp(z0, z1, k)), 0.04, c.dark);
  }
  plate("skid", [[0.06, 0.14, frontW * 0.56], [0.08, 0.1, frontW * 0.58], [-0.16, -0.06, frontW * 0.5], [-0.18, -0.03, frontW * 0.5]], 0, g + fb, nose, c.chrome);
  box(c, "rearGuard", new Vector3(0, g + f.bottom(0) + 0.04, tailZ - 0.02), rearW * 1.86, 0.1, 0.1, plastic);
}

// ---- Fins and jets

function fins(c: WorkContext, kind: NonNullable<CarKit["fins"]>): void {
  const { f, def, scene, id } = c;
  const g = f.groundY;
  if (kind === "bat") {
    // From the rear fenders, swept up and back past the tail.
    const t = Math.max(0.16, f.tRear);
    const k = clamp(f.length / 4.6, 0.8, 1.1);
    for (const side of [1, -1] as const) {
      const wing = batWingMesh(scene, `batWing_${id}`, [0.55 * k, 0], [-0.6 * k, 0], [-0.95 * k, 0.62], 3, 0.32);
      wing.position.set(side * f.edgeX(t) * 0.94, g + f.topAt(t, 0.94) - 0.04, f.zAt(t));
      wing.rotation.z = -side * 0.28; // leaning outwards
      c.part(wing, c.skin);
    }
    return;
  }
  if (kind === "dorsal") {
    // Behind the cabin; on the roof when the cabin reaches the tail or there is a bed.
    const k = def.body.cabin;
    const room = k.start * f.length;
    const roof = !k.open && (!!f.bed || room < 0.55);
    const t = roof ? k.roofStart + 0.3 / f.length : Math.max(0.1, k.start * 0.72);
    const size = roof ? 0.62 : clamp(room / 1.1, 0.7, 1);
    const fin = finMesh(scene, `dorsal_${id}`, ([[0.5, -0.05], [0.42, 0.12], [0.05, 0.55], [-0.38, 0.78], [-0.3, 0.5], [-0.32, 0.2], [-0.4, -0.05]] as const).map(([z, y]): [number, number] => [z * size, y * size]), 0.1);
    fin.position.set(0, g + (roof ? k.roofHeight : f.top(t)) - 0.01, f.zAt(t));
    c.part(fin, c.skin);
    return;
  }
  // Tail fins: along the rear fenders, rising to a point over the lights, a bullet lamp in each.
  const t1 = clamp(f.tRear + 0.12, 0.24, 0.36);
  const n = 16;
  for (const side of [1, -1]) {
    const face = (off: number, lift: boolean) => Array.from({ length: n + 1 }, (_, i) => {
      const s = i / n;
      const t = lerp(t1, 0, s);
      const h = lift ? 0.3 * s ** 1.7 : -0.03;
      // (The tail drops away at the very end: the fin goes straight on.)
      return new Vector3(side * (f.edgeX(t) * 0.97 + off + h * 0.16), g + f.topAt(lift ? Math.max(t, 0.03) : t, 0.97) + h, f.zAt(t) - (i === n ? (lift ? 0.17 : 0.02) : 0));
    });
    const w = 0.032;
    const [inLow, inTop, outTop, outLow] = [face(-w, false), face(-w * 0.45, true), face(w * 0.45, true), face(w, false)];
    for (const [a, b] of [[inLow, inTop], [inTop, outTop], [outTop, outLow]]) c.part(MeshBuilder.CreateRibbon(`tailFin_${id}`, { pathArray: [a, b], sideOrientation: Mesh.DOUBLESIDE }, scene), c.skin);
    c.part(MeshBuilder.CreateRibbon(`tailFinEnd_${id}`, { pathArray: [[inLow[n], inTop[n]], [outLow[n], outTop[n]]], sideOrientation: Mesh.DOUBLESIDE }, scene), c.chrome);
    const at = Vector3.Lerp(inTop[n], outTop[n], 0.5);
    const lamp = MeshBuilder.CreateSphere(`tailFinLamp_${id}`, { diameterX: 0.045, diameterY: 0.09, diameterZ: 0.1, segments: 10 }, scene);
    lamp.position.set(at.x - side * 0.02, at.y - 0.1, at.z + 0.04);
    c.part(lamp, c.tail ?? c.led);
  }
}

function jets(c: WorkContext, kind: NonNullable<CarKit["jets"]>): TurboFlame[] {
  const { f } = c;
  const turbine = turbines(c);
  const low = f.bottom(0);
  const top = f.top(0);
  const two = kind === "two";
  const d = clamp(top - low - 0.08, 0.26, two ? 0.38 : 0.46);
  const h = Math.max(low + 0.05 + d / 2, top - 0.03 - d / 2);
  return (two ? [1, -1] : [0]).map((side) => {
    const pos = new Vector3(side * d * 0.56, f.groundY + h, endFaceZ(f, h, -1) - 0.12);
    turbine(pos, d, 0.42, Math.PI, 0);
    return { pos: pos.add(new Vector3(0, 0, -0.03)), dir: new Vector3(0, 0, -1), size: d * 0.9, len: two ? 2.4 : 2.9 };
  });
}

// ---- Exhausts

function exhausts(c: WorkContext, kind: NonNullable<CarKit["pipes"]>): TurboFlame[] {
  const { f, def, scene, id } = c;
  const g = f.groundY;
  const flames: TurboFlame[] = [];
  const end = (pos: Vector3, dir: Vector3, d: number) => {
    const hole = MeshBuilder.CreateDisc(`pipeIn_${id}`, { radius: d * 0.4, tessellation: 14, sideOrientation: Mesh.DOUBLESIDE }, scene);
    if (Math.abs(dir.y) > 0.5) hole.rotation.x = Math.PI / 2;
    else if (Math.abs(dir.x) > 0.5) hole.rotation.y = Math.PI / 2;
    hole.position.copyFrom(pos.add(dir.scale(0.004)));
    c.part(hole, c.dark);
    flames.push({ pos, dir, size: d * 1.6, len: 1.5 });
  };
  if (kind === "center") {
    const h = f.bottom(0) + 0.07;
    const z = endFaceZ(f, h, -1);
    box(c, "pipePlate", new Vector3(0, g + h, z), 0.42, 0.13, 0.03, c.dark);
    for (const [x, d] of [[-0.12, 0.09], [0, 0.11], [0.12, 0.09]]) {
      const p = MeshBuilder.CreateCylinder(`exhaust_${id}`, { diameter: d, height: 0.16, tessellation: 18 }, scene);
      p.rotation.x = Math.PI / 2;
      p.position.set(x, g + h, z - 0.05);
      c.part(p, c.chrome);
      end(new Vector3(x, g + h, z - 0.131), new Vector3(0, 0, -1), d);
    }
    return flames;
  }
  if (kind === "side") {
    // Two pipes along each sill, out of the fender behind the front wheel, turning out before the rear one.
    const a = f.archR / f.length;
    const z1 = f.zAt(f.tFront - a) - 0.08;
    const z0 = f.zAt(f.tRear + a) + 0.16;
    for (const side of [1, -1]) {
      for (const k of [0, 1]) {
        const y = g + def.body.rideHeight + 0.055 + k * 0.09;
        const x = (z: number) => side * (sideXAt(f, f.tAtZ(z), y - g) + 0.05);
        const out = new Vector3(x(z0) + side * 0.1, y, z0 - 0.05);
        pipe(c, "sidePipe", [new Vector3(x(z1) - side * 0.1, y + 0.09, z1), new Vector3(x(z1 - 0.1), y + 0.02, z1 - 0.1), new Vector3(x(z1 - 0.2), y, z1 - 0.2), new Vector3(x((z0 + z1) / 2), y, (z0 + z1) / 2), new Vector3(x(z0 + 0.1), y, z0 + 0.08), out], 0.04, c.chrome);
        if (k === 0) end(out, new Vector3(side, 0, 0), 0.08);
      }
      // A heat shield over them.
      for (let i = 0; i < 7; i++) {
        const z = lerp(z0 + 0.25, z1 - 0.3, i / 6);
        box(c, "shield", new Vector3(side * (sideXAt(f, f.tAtZ(z), def.body.rideHeight + 0.1) + 0.085), g + def.body.rideHeight + 0.1, z), 0.02, 0.16, 0.035, c.dark);
      }
    }
    return flames;
  }
  // Stacks: two chimneys, just behind the cabin or beside its rear end.
  const k = def.body.cabin;
  const t = k.start * f.length > 0.3 ? k.start - 0.12 / f.length : Math.max(0.05, k.start + 0.02);
  const beside = t > k.start;
  const x = beside ? Math.min(f.edgeX(t) * 1.02, f.edgeX(t) * k.width + 0.1) : f.edgeX(t) * 0.92;
  const top = g + k.roofHeight + 0.28;
  for (const side of [1, -1]) {
    const y0 = g + f.topAt(t, Math.min(1, x / f.edgeX(t))) - 0.03;
    const at = (y: number) => new Vector3(side * x, y, f.zAt(t));
    tube(c, "stack", at(y0), at(top), 0.095, c.chrome, 18);
    tube(c, "stackGuard", at(y0 + 0.12), at(lerp(y0, top, 0.62)), 0.13, c.dark, 18);
    for (const y of [y0 + 0.02, top]) {
      const ring = MeshBuilder.CreateTorus(`stackRing_${id}`, { diameter: 0.1, thickness: 0.02, tessellation: 18 }, scene);
      ring.position.copyFrom(at(y));
      c.part(ring, c.chrome);
    }
    end(at(top), new Vector3(0, 1, 0), 0.1);
  }
  return flames;
}

// ---- Wings

/** The high wing on two fins, and the double wing. */
export function buildBigWing(c: WorkContext, kind: "tower" | "double"): void {
  const { f, def, scene, id } = c;
  const g = f.groundY;
  const b = def.body;
  const plane = (y: number, z: number, w: number, d: number, tilt: number, mat: PBRMaterial) => {
    const m = prism(scene, `wing_${id}`, [[d / 2, 0, w / 2], [d * 0.36, 0.022, w / 2], [0, 0.03, w / 2], [-d / 2, 0.01, w / 2], [-d / 2, 0, w / 2], [0, -0.008, w / 2]]);
    m.position.set(0, y, z);
    m.rotation.x = tilt;
    c.part(m, mat);
  };
  if (kind === "tower") {
    const t = 0.055;
    const x = f.edgeX(t) * 0.9;
    const z = f.zAt(t);
    const y0 = g + f.topAt(t, 0.9) - 0.03;
    const y1 = y0 + 0.56;
    for (const side of [1, -1]) {
      const fin = prism(scene, `wingFin_${id}`, [[0.24, 0, 0.022], [-0.06, 0.58, 0.014], [-0.26, 0.6, 0.014], [-0.2, 0, 0.022]]);
      fin.position.set(side * x, y0, z);
      c.part(fin, c.skin);
    }
    plane(y1, z - 0.16, x * 2 + 0.05, 0.26, -0.12, c.accent);
    return;
  }
  const t = 0.045;
  const z = f.zAt(t) - 0.03;
  const y = g + f.top(t);
  const span = b.width * 0.88;
  plane(y + 0.24, z, span, 0.26, -0.08, c.dark);
  plane(y + 0.5, z - 0.05, span, 0.3, -0.14, c.accent);
  for (const side of [1, -1]) {
    const end = prism(scene, `wingEnd_${id}`, [[0.18, 0.12, 0.007], [0.14, 0.42, 0.007], [0.02, 0.6, 0.007], [-0.26, 0.62, 0.007], [-0.26, 0.2, 0.007], [-0.1, 0.12, 0.007]]);
    end.position.set((side * span) / 2, y, z);
    c.part(end, c.accent);
    const post = prism(scene, `wingPost_${id}`, [[0.12, -0.02, 0.011], [0.06, 0.5, 0.011], [-0.08, 0.5, 0.011], [-0.02, -0.02, 0.011]]);
    post.position.set(side * Math.min(0.3, span * 0.2), y, z + 0.02);
    c.part(post, c.dark);
  }
}

/** Everything bolted onto a built car. The booster's flames come out of its jets and pipes. */
export function buildKitParts(c: WorkContext, kit: CarKit): { flames: TurboFlame[]; muzzle: Vector3 | null } {
  const flames: TurboFlame[] = [];
  let muzzle: Vector3 | null = null;
  if (kit.hood) muzzle = hood(c, kit.hood, !!kit.mid).muzzle ?? null;
  if (kit.roof) onRoof(c, kit.roof);
  if (kit.front) front(c, kit.front);
  if (kit.sides) sides(c, kit.sides);
  if (kit.fins) fins(c, kit.fins);
  if (kit.pipes) flames.push(...exhausts(c, kit.pipes));
  if (kit.jets) flames.push(...jets(c, kit.jets));
  return { flames, muzzle };
}
