import { Color3, DynamicTexture, Mesh, MeshBuilder, Matrix, type PBRMaterial, Texture, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import type { Vehicle } from "../physics/Vehicle";
import { facets } from "./BladeParts";
import { buildSurfacePatch, endFaceZ, sideXAt } from "./CarBody";
import type { TurboFlame } from "./TurboParts";
import type { WorkContext } from "./WorkParts";

/** NEXUS R-1: everything that stands off its body, and what moves and glows on it. */

/** Plasma instead of fire: the colours of its exhaust flames */
export const NEXUS_FLAME = { outer: new Color3(0.42, 0.12, 1), inner: new Color3(0.2, 0.6, 1) };

const BLUE = new Color3(0.06, 0.42, 1);
const PURPLE = new Color3(0.42, 0.1, 1);
const CYAN = new Color3(0.12, 0.75, 1);

/** Speed (m/s) at which the wing starts to rise, and at which it is fully up */
const WING_FROM = 30;
const WING_FULL = 65;

export interface NexusLook {
  /** Where the plasma comes out */
  flames: TurboFlame[];
  /** The glowing rings in the rims */
  ringMat: PBRMaterial;
  /** 0 = on its wheels .. 1 = flying, wheels folded flat (set by its FlyUnit) */
  fly: number;
  /** Every frame: wing, glow and wheel stance */
  update(v: Vehicle, dt: number, wheels: TransformNode[], track: number): void;
}

/** One energy ring (right-hand wheel), just inside the lip of the rim. */
export function nexusRing(c: WorkContext, rimR: number, faceX: number): Mesh {
  const ring = MeshBuilder.CreateTorus(`nexusRing_${c.id}`, { diameter: rimR * 2 - 0.045, thickness: 0.014, tessellation: 40 }, c.scene);
  ring.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX + 0.014, 0, 0)));
  return ring;
}

/** Light that runs from the middle of the tail out to both corners. */
function runningLight(c: WorkContext): DynamicTexture {
  const W = 128;
  const tex = new DynamicTexture(`nexusRun_${c.id}`, { width: W, height: 4 }, c.scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, "#2a0410");
  grad.addColorStop(0.45, "#7a1030");
  grad.addColorStop(0.92, "#ff5a86");
  grad.addColorStop(1, "#2a0410");
  g.fillStyle = grad;
  g.fillRect(0, 0, W, 4);
  tex.update(true);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  c.own(tex);
  return tex;
}

export function buildNexusParts(c: WorkContext, carbon: PBRMaterial): NexusLook {
  const { scene, f, id } = c;
  const g = f.groundY;
  const V = (x: number, h: number, z: number) => new Vector3(x, g + h, z);
  const neon = (name: string, color: Color3, k: number) => {
    const m = c.mat(`${name}_${id}`, color.scale(0.2), 0, 0.3);
    m.emissiveColor = color.clone();
    m.emissiveIntensity = k;
    return m;
  };
  const blue = neon("nexusBlue", BLUE, 2.2);
  const purple = neon("nexusPurple", PURPLE, 2.2);
  const core = neon("nexusCore", CYAN, 2.6);
  const ringMat = neon("nexusRings", BLUE, 1.4);

  /** A flat plate on both sides of the car: corners (x, height, z) round its outline, `t` thick inwards. */
  const plate = (name: string, pts: [number, number, number][], t: number, into?: Mesh[]): Mesh[] => {
    const made: Mesh[] = [];
    const n = pts.length;
    const mid = pts.reduce((a, p) => [a[0] + p[1] / n, a[1] + p[2] / n], [0, 0]);
    for (const side of [1, -1]) {
      const P = (p: [number, number, number], dx = 0) => V(side * (p[0] + dx), p[1], p[2]);
      const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
      for (let i = 1; i < n - 1; i++) {
        tris.push({ p: [P(pts[0]), P(pts[i]), P(pts[i + 1])], out: new Vector3(side, 0, 0) });
        tris.push({ p: [P(pts[0], -t), P(pts[i], -t), P(pts[i + 1], -t)], out: new Vector3(-side, 0, 0) });
      }
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        const out = new Vector3(0, (a[1] + b[1]) / 2 - mid[0], (a[2] + b[2]) / 2 - mid[1]);
        tris.push({ p: [P(a), P(b), P(b, -t)], out }, { p: [P(a), P(b, -t), P(a, -t)], out });
      }
      made.push(facets(c, name, tris));
    }
    into?.push(...made);
    return made;
  };
  const solid = (name: string, pts: [number, number, number][], t: number, mat: PBRMaterial) => plate(name, pts, t).forEach((m) => c.part(m, mat));
  const tube = (name: string, path: Vector3[], radius: number) => MeshBuilder.CreateTube(`${name}_${id}`, { path, radius, tessellation: 6, cap: Mesh.CAP_ALL }, scene);

  const arch = f.archR / f.length;
  const tr = f.tRear + arch;
  const tf = f.tFront - arch;
  const noseZ = f.zAt(1);

  // ---- Front: a line of light round the bumper, pointed winglets on the
  // splitter, a painted beak between two dark intakes.
  {
    const h = f.bottom(1) + 0.045;
    const path: Vector3[] = [];
    for (const side of [1, -1]) {
      const half: Vector3[] = [];
      for (let t = 0.925; t <= 0.9991; t += 0.0185) half.push(V(side * (sideXAt(f, t, Math.max(h, f.bottom(t) + 0.03)) + 0.008), Math.max(h, f.bottom(t) + 0.03), f.zAt(t) + 0.004));
      half.push(V(side * sideXAt(f, 1, h) * 0.86, h, noseZ + 0.05), V(side * 0.12, h - 0.02, noseZ + 0.07));
      path.push(...(side > 0 ? half : half.reverse()));
    }
    c.part(tube("nexusFront", path, 0.008), blue);
  }
  const xw = f.halfWidth(0.965);
  const splitH = f.bottom(1);
  solid("nexusWinglet", [[xw + 0.03, splitH, noseZ + 0.08], [xw + 0.05, splitH + 0.02, noseZ - 0.34], [xw + 0.07, splitH + 0.17, noseZ - 0.3], [xw + 0.05, splitH + 0.1, noseZ - 0.1]], 0.014, carbon);
  solid("nexusWingletLight", [[xw + 0.072, splitH + 0.172, noseZ - 0.31], [xw + 0.072, splitH + 0.182, noseZ - 0.3], [xw + 0.052, splitH + 0.108, noseZ - 0.09], [xw + 0.032, splitH + 0.01, noseZ + 0.085], [xw + 0.032, splitH + 0.002, noseZ + 0.075]], 0.016, purple);
  {
    // The beak: a wedge from the hood down to the splitter.
    const top = f.top(1) + 0.01;
    const A = V(0, top + 0.02, noseZ - 0.12);
    const B = V(0, splitH + 0.03, noseZ + 0.15);
    const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
    for (const side of [1, -1]) {
      const C = V(side * 0.3, top - 0.02, noseZ - 0.06);
      const D = V(side * 0.1, splitH + 0.02, noseZ + 0.03);
      const out = new Vector3(side, 0.6, 0.6);
      tris.push({ p: [A, B, C], out }, { p: [C, B, D], out: new Vector3(side, -0.1, 0.6) });
    }
    c.part(facets(c, "nexusBeak", tris), c.skin);
  }
  for (const side of [1, -1] as const) {
    // Two lines of light run down the hood to the point of the nose, a dark vent beside each.
    const hood: Vector3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = 0.79 + (i / 14) * 0.2;
      const u = 0.62 - (i / 14) ** 1.3 * 0.5;
      hood.push(V(side * f.edgeX(t) * u, f.topAt(t, u) + 0.004, f.zAt(t)));
    }
    c.part(tube("nexusHood", hood, 0.006), blue);
    c.part(buildSurfacePatch(scene, f, `nexusVent_${id}`, 0.83, 0.9, 12.05, 12.7, side, 0.006, 6, 3), c.grille);
    c.part(buildSurfacePatch(scene, f, `nexusCheek_${id}`, 0.945, 0.998, 4.9, 7.7, side, 0.006, 6, 5), c.grille);

    // ---- Sides: a line of light along the shoulder from lamp to lamp, one
    // along the sill, and the hollow behind the door with three strips in it.
    c.part(buildSurfacePatch(scene, f, `nexusShoulder_${id}`, 0.06, 0.78, 8.0, 8.3, side, 0.013, 90, 2), blue);
    c.part(buildSurfacePatch(scene, f, `nexusSill_${id}`, tr + 0.15, tf - 0.005, 4.05, 4.25, side, 0.012, 24, 2), purple);
    c.part(buildSurfacePatch(scene, f, `nexusHollow_${id}`, tr + 0.008, tr + 0.085, 4.5, 7.2, side, 0.005, 6, 6), c.grille);
    for (let k = 0; k < 3; k++) {
      const t = tr + 0.012 + k * 0.016;
      c.part(buildSurfacePatch(scene, f, `nexusGill_${id}`, t, t + 0.0035, 4.7 + k * 0.1, 6.9 - k * 0.35, side, 0.012, 1, 8), core);
    }
  }
  // A carbon blade standing off the waist, in front of the hollow.
  const waist = f.surface((tr + tf) / 2, 4).x;
  const zq = f.zAt(tr);
  solid("nexusPod", [[waist + 0.02, 0.12, zq + 0.72], [waist + 0.08, 0.11, zq + 0.16], [waist + 0.1, 0.3, zq + 0.1], [waist + 0.07, 0.44, zq + 0.26], [waist + 0.04, 0.24, zq + 0.5]], 0.03, carbon);
  solid("nexusFloor", [[waist + 0.03, 0.085, zq + 0.05], [waist + 0.1, 0.1, zq + 0.02], [waist + 0.13, 0.105, f.zAt(tf) - 0.02], [waist + 0.1, 0.085, f.zAt(tf) - 0.02]], 0.25, carbon);

  // ---- Tail: a black panel, running lights across it, plasma nozzles, a
  // line of light under the diffuser.
  const tailTop = f.top(0) - 0.05;
  const tailLow = f.bottom(0) + 0.1;
  const zt = (h: number) => endFaceZ(f, h, -1);
  const panel = MeshBuilder.CreateBox(`nexusRear_${id}`, { width: f.halfWidth(0) * 1.15, height: tailTop - tailLow - 0.06, depth: 0.02 }, scene);
  panel.position.copyFrom(V(0, (tailTop + tailLow) / 2 - 0.03, zt((tailTop + tailLow) / 2) - 0.004));
  c.part(panel, c.grille);
  const run = c.mat(`nexusRun_${id}`, "#14040a", 0, 0.3);
  run.emissiveColor = Color3.White();
  run.emissiveTexture = runningLight(c);
  run.emissiveIntensity = 1.6;
  {
    // u counts outwards from the middle on both sides, so the light runs both ways.
    const hw = f.halfWidth(0) * 0.62;
    const z = zt(tailTop) - 0.022;
    const pos: number[] = [];
    const uv: number[] = [];
    for (const x of [-hw, 0, hw]) for (const h of [tailTop - 0.045, tailTop - 0.02]) {
      pos.push(x, g + h, z + Math.abs(x) * 0.008);
      uv.push((Math.abs(x) / hw) * 2, h > tailTop - 0.03 ? 1 : 0);
    }
    const idx = [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5];
    const nrm: number[] = [];
    VertexData.ComputeNormals(pos, idx, nrm);
    const vd = new VertexData();
    Object.assign(vd, { positions: pos, indices: idx, normals: nrm, uvs: uv });
    const m = new Mesh(`nexusRunBar_${id}`, scene);
    vd.applyToMesh(m);
    run.backFaceCulling = false;
    c.add(m, run);
  }
  const flames: TurboFlame[] = [];
  const nh = (tailTop + tailLow) / 2 - 0.05;
  for (const x of [-0.26, 0.26]) {
    const z = zt(nh) - 0.03;
    const ring = MeshBuilder.CreateTorus(`nexusNozzle_${id}`, { diameter: 0.17, thickness: 0.035, tessellation: 24 }, scene);
    ring.rotation.x = Math.PI / 2;
    ring.position.copyFrom(V(x, nh, z));
    c.part(ring, carbon);
    const glow = MeshBuilder.CreateDisc(`nexusPlasma_${id}`, { radius: 0.07, tessellation: 20 }, scene);
    glow.position.copyFrom(V(x, nh, z - 0.004));
    c.part(glow, core);
    const hub = MeshBuilder.CreateCylinder(`nexusHub_${id}`, { diameterTop: 0, diameterBottom: 0.045, height: 0.05, tessellation: 12 }, scene);
    hub.rotation.x = -Math.PI / 2;
    hub.position.copyFrom(V(x, nh, z - 0.025));
    c.part(hub, c.dark);
    flames.push({ pos: V(x, nh, z - 0.02), dir: new Vector3(0, 0, -1), size: 0.2, len: 2.3 });
  }
  const wr = f.halfWidth(0.01);
  c.part(tube("nexusDiffuser", [V(-wr * 0.76, f.bottom(0) - 0.01, zt(f.bottom(0) + 0.04) - 0.138), V(wr * 0.76, f.bottom(0) - 0.01, zt(f.bottom(0) + 0.04) - 0.138)], 0.008), purple);
  solid("nexusTailFin", [[wr - 0.05, 0.1, f.zAt(0) + 0.3], [wr - 0.03, 0.12, f.zAt(0) - 0.04], [wr - 0.01, 0.4, f.zAt(0) - 0.14], [wr - 0.02, 0.34, f.zAt(0) + 0.1]], 0.02, carbon);

  // ---- The active wing: one piece that rises and tilts (see update).
  const wing = new TransformNode(`nexusWing_${id}`, scene);
  wing.parent = c.root;
  const wz = f.zAt(0) + 0.06;
  const wh = f.top(0.05) + 0.3;
  const half = f.halfWidth(0.03) * 0.97;
  // (Its own origin: everything is built round the middle of the wing.)
  const at = (m: Mesh) => m.bakeTransformIntoVertices(Matrix.Translation(0, -(g + wh), -wz));
  const black: Mesh[] = [];
  const main = MeshBuilder.CreateBox("wingMain", { width: half * 2, height: 0.026, depth: 0.34 }, scene);
  main.position.copyFrom(V(0, wh, wz));
  main.rotation.x = -0.09;
  const flap = MeshBuilder.CreateBox("wingFlap", { width: half * 2 - 0.03, height: 0.014, depth: 0.12 }, scene);
  flap.position.copyFrom(V(0, wh + 0.055, wz - 0.19));
  flap.rotation.x = -0.35;
  black.push(main, flap);
  for (const x of [-0.42, 0.42]) {
    const post = MeshBuilder.CreateBox("wingPost", { width: 0.022, height: 0.5, depth: 0.14 }, scene);
    post.position.copyFrom(V(x, wh - 0.25, wz + 0.03));
    post.rotation.x = 0.16;
    black.push(post);
  }
  const end: [number, number, number][] = [[half, wh - 0.17, wz - 0.16], [half, wh - 0.1, wz + 0.22], [half, wh + 0.03, wz + 0.25], [half, wh + 0.13, wz - 0.2], [half, wh + 0.02, wz - 0.3]];
  plate("wingEnd", end, 0.014, black);
  const lit: Mesh[] = [tube("wingLight", [V(-half + 0.02, wh + 0.083, wz - 0.25), V(half - 0.02, wh + 0.083, wz - 0.25)], 0.006)];
  for (const side of [1, -1]) lit.push(tube("wingEndLight", [...end.slice(1), end[0]].map(([x, h, z]) => V(side * (x + 0.004), h, z)), 0.006));
  const merge = (list: Mesh[], name: string) => {
    const m = Mesh.MergeMeshes(list, true, true)!;
    m.name = `${name}_${id}`;
    at(m);
    return m;
  };
  c.add(merge(black, "nexusWingCarbon"), carbon, wing);
  c.add(merge(lit, "nexusWingLight"), purple, wing);
  wing.position.copyFrom(V(0, wh, wz));

  const look: NexusLook = {
    flames,
    ringMat,
    fly: 0,
    update(v, dt, wheels, track) {
      const k = Math.min(1, dt * 4);
      const speed = Math.max(0, v.speed);
      const boost = v.boostTime > 0 ? 1 : 0;
      // Wing: up with speed, flat in the boost, an air brake under braking, wide open in the air.
      const up = Math.min(1, Math.max(0, (speed - WING_FROM) / (WING_FULL - WING_FROM)));
      const brake = v.appliedBrake > 0.3 && v.gear > 0 ? Math.min(1, speed / 25) : 0;
      const lift = look.fly > 0 ? 0.14 * look.fly : 0.11 * up + 0.05 * brake;
      const tilt = look.fly > 0 ? 0.28 * look.fly : boost ? 0.04 : -0.1 * up - 0.5 * brake;
      wing.position.y += (g + wh + lift - wing.position.y) * k;
      wing.rotation.x += (tilt - wing.rotation.x) * k;
      // The rings glow with the power going through the wheels.
      const want = 1.1 + v.appliedThrottle * 1.4 + boost * 2.4 + look.fly * 2;
      ringMat.emissiveIntensity += (want - ringMat.emissiveIntensity) * k;
      core.emissiveIntensity = 2.2 + v.appliedThrottle * 1.2 + boost * 2.5;
      // Flying: the wheels fold in flat under the car.
      const e = look.fly * look.fly * (3 - 2 * look.fly);
      for (let i = 0; i < 4; i++) {
        const out = i % 2 ? 1 : -1;
        wheels[i].rotation.z = -out * e * 1.3;
        if (e > 0) {
          wheels[i].position.x -= out * e * track * 0.08;
          wheels[i].position.y += e * 0.06;
        }
      }
    },
  };
  // The neon breathes; the tail lights run.
  c.animate((t) => {
    const b = 0.5 + 0.5 * Math.sin(t * 2.2);
    blue.emissiveIntensity = 1.9 + 0.6 * b;
    purple.emissiveIntensity = 2.5 - 0.6 * b;
    (run.emissiveTexture as Texture).uOffset = -((t * 0.9) % 1);
  });
  return look;
}
