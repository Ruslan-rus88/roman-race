import { Color3, Mesh, MeshBuilder, type PBRMaterial, TransformNode, Vector3 } from "@babylonjs/core";
import { facets } from "./BladeParts";
import type { WorkContext } from "./WorkParts";

/** AirTiger: a front bumper that rises in three steps with the speed, like a tiger opening its mouth; ears and a tail fin. */

/** Speeds (km/h) at which the bumper goes up a step */
export const BUMPER_STEPS = [100, 200, 300];
/** How much higher each step takes the blades it still carries (m) */
const RISE = [0.12, 0.15, 0.17];

/** How far up each step is meant to be at a speed (0 or 1 each). */
export const bumperSteps = (kmh: number): number[] => BUMPER_STEPS.map((s) => (kmh >= s ? 1 : 0));

/** In the Garage: up one step a second, held, then down again. */
const garageSteps = (t: number): number[] => {
  const s = t % 9;
  return [0, 1, 2].map((i) => (s > 1.5 + i && s < 7 + (2 - i) * 0.35 ? 1 : 0));
};

export interface TigerLook {
  /** In a race (set by CarVisual.sync): the bumper follows the speed */
  driven: boolean;
}

export function buildTigerParts(c: WorkContext): TigerLook {
  const { scene, f, id } = c;
  const g = f.groundY;
  const V = (x: number, h: number, z: number) => new Vector3(x, g + h, z);
  const white = c.mat(`tigerFang_${id}`, "#f6f1e4", 0, 0.3);
  const glow = c.mat(`tigerGlow_${id}`, "#3a1a00", 0, 0.3);
  glow.emissiveColor = new Color3(1, 0.5, 0.08);
  glow.emissiveIntensity = 2;

  // ---- The bumper: three curved blades, one over the other.
  const noseZ = f.zAt(1);
  const low = f.bottom(1);
  const half = f.halfWidth(0.965) + 0.07;
  /** Where a blade's front edge runs: pointed forwards in the middle, swept back at the corners */
  const edge = (x: number, out: number) => noseZ + out - 0.42 * Math.abs(x / half) ** 2.2;
  const blade = (w: number, h0: number, h1: number, out: number, depth: number): Mesh => {
    const n = 14;
    const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
    const quad = (p: [Vector3, Vector3, Vector3, Vector3], o: Vector3) => tris.push({ p: [p[0], p[1], p[2]], out: o }, { p: [p[0], p[2], p[3]], out: o });
    // (The lower edge a little further out than the upper one.)
    const at = (x: number, top: boolean, back: boolean) => V(x, top ? h1 : h0, edge(x, out) - (back ? depth : top ? 0.03 : 0));
    for (let i = 0; i < n; i++) {
      const a = -w + (2 * w * i) / n;
      const b = -w + (2 * w * (i + 1)) / n;
      const side = (a + b) / 2 / w;
      quad([at(a, false, false), at(b, false, false), at(b, true, false), at(a, true, false)], new Vector3(side * 0.8, 0.3, 1));
      quad([at(a, false, true), at(b, false, true), at(b, true, true), at(a, true, true)], new Vector3(-side * 0.8, 0, -1));
      quad([at(a, true, false), at(b, true, false), at(b, true, true), at(a, true, true)], Vector3.Up());
      quad([at(a, false, false), at(b, false, false), at(b, false, true), at(a, false, true)], Vector3.Down());
    }
    for (const s of [-1, 1]) quad([at(s * w, false, false), at(s * w, true, false), at(s * w, true, true), at(s * w, false, true)], new Vector3(s, 0, 0));
    return facets(c, "tigerBlade", tris);
  };
  /** A line of light along a blade's upper edge */
  const line = (w: number, h: number, out: number) => {
    const path: Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const x = -w + (2 * w * i) / 20;
      path.push(V(x, h, edge(x, out) - 0.02));
    }
    return MeshBuilder.CreateTube(`tigerLine_${id}`, { path, radius: 0.007, tessellation: 6, cap: Mesh.CAP_ALL }, scene);
  };
  /** Two fangs, `h` their root, `len` up (or down when negative) */
  const fangs = (x: number, h: number, len: number, out: number): Mesh => {
    const two = [-1, 1].map((s) => {
      const m = MeshBuilder.CreateCylinder("tigerFang", { diameterTop: len > 0 ? 0 : 0.06, diameterBottom: len > 0 ? 0.06 : 0, height: Math.abs(len), tessellation: 10 }, scene);
      m.position.copyFrom(V(s * x, h + len / 2, edge(x, out)));
      return m;
    });
    return Mesh.MergeMeshes(two, true)!;
  };
  /** Rods that carry a blade, hidden behind the one below until it rises */
  const rods = (h: number, len: number): Mesh => {
    const four = [-0.62, -0.25, 0.25, 0.62].map((k) => {
      const m = MeshBuilder.CreateCylinder("tigerRod", { diameter: 0.032, height: len, tessellation: 8 }, scene);
      m.position.copyFrom(V(k * half, h - len / 2, edge(k * half, 0) - 0.03));
      return m;
    });
    return Mesh.MergeMeshes(four, true)!;
  };
  const steps = [0, 1, 2].map((i) => {
    const n = new TransformNode(`tigerBumper${i}_${id}`, scene);
    n.parent = c.root;
    return n;
  });
  const put = (step: number, m: Mesh, mat: PBRMaterial) => c.add(m, mat, steps[step]);
  put(0, blade(half, low - 0.02, low + 0.045, 0.16, 0.3), c.dark);
  put(0, line(half * 0.98, low + 0.05, 0.16), glow);
  put(0, fangs(0.3, low + 0.04, 0.13, 0.13), white);
  put(1, blade(half * 0.97, low + 0.055, low + 0.145, 0.11, 0.16), c.skin);
  put(1, line(half * 0.95, low + 0.15, 0.11), glow);
  put(1, rods(low + 0.06, 0.13), c.chrome);
  put(2, blade(half * 0.93, low + 0.155, low + 0.225, 0.07, 0.13), c.dark);
  put(2, line(half * 0.91, low + 0.23, 0.07), glow);
  put(2, rods(low + 0.16, 0.17), c.chrome);
  put(2, fangs(0.42, low + 0.17, -0.17, 0.12), white);

  // ---- Ears on the roof, a fin down the long tail.
  const b = c.def.body;
  const roof = b.cabin.roofHeight;
  const fin = (name: string, x: number, lean: number, pts: [number, number][], t: number) => {
    const P = (i: number, s: number) => V(x + lean * (pts[i][0] - pts[0][0]) + (s * t) / 2, pts[i][0], pts[i][1]);
    const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
    const mh = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const mz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    for (const s of [1, -1]) for (let i = 1; i < pts.length - 1; i++) tris.push({ p: [P(0, s), P(i, s), P(i + 1, s)], out: new Vector3(s, 0, 0) });
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      const out = new Vector3(0, (pts[i][0] + pts[j][0]) / 2 - mh, (pts[i][1] + pts[j][1]) / 2 - mz);
      tris.push({ p: [P(i, 1), P(j, 1), P(j, -1)], out }, { p: [P(i, 1), P(j, -1), P(i, -1)], out });
    }
    return facets(c, name, tris);
  };
  const ez = f.zAt(b.cabin.roofStart) + 0.1;
  const ex = f.edgeX(b.cabin.roofStart) * b.cabin.width * 0.55;
  for (const s of [1, -1]) {
    c.part(fin("tigerEar", s * ex, s * 0.25, [[roof - 0.05, ez + 0.14], [roof + 0.17, ez - 0.05], [roof - 0.06, ez - 0.16]], 0.07), c.skin);
    c.part(fin("tigerEarIn", s * ex, s * 0.25, [[roof - 0.02, ez + 0.1], [roof + 0.12, ez - 0.04], [roof - 0.03, ez - 0.11]], 0.085), c.dark);
  }
  const at = (t: number) => f.zAt(t);
  const t0 = b.cabin.roofStart - 0.04;
  c.part(fin("tigerTail", 0, 0, [[roof - 0.12, at(t0)], [roof + 0.03, at(t0 - 0.09)], [roof + 0.02, at(0.1)], [f.top(0.07) - 0.04, at(0.07)], [f.top(0.2) - 0.05, at(0.2)]], 0.035), c.dark);

  // ---- Up and down. The speed is read from how the car moves, so the
  // bumper also works on other players' cars and in replays.
  const look: TigerLook = { driven: false };
  const up = [0, 0, 0];
  const last = new Vector3();
  let lastT = 0;
  let speed = 0;
  c.animate((t) => {
    const dt = Math.min(0.1, t - lastT);
    if (dt <= 0) return;
    const p = c.root.getAbsolutePosition();
    // (A jump back to the track is not a speed.)
    const v = Math.min(200, Vector3.Distance(p, last) / Math.max(dt, t - lastT));
    last.copyFrom(p);
    lastT = t;
    speed += (v * 3.6 - speed) * Math.min(1, dt * 6);
    const want = look.driven ? bumperSteps(speed) : garageSteps(t);
    let y = 0;
    for (let i = 0; i < 3; i++) {
      up[i] += (want[i] - up[i]) * Math.min(1, dt * 7);
      y += RISE[i] * up[i];
      steps[i].position.y = y;
    }
    glow.emissiveIntensity = 1.5 + 0.7 * (up[0] + up[1] + up[2]);
  });
  return look;
}
