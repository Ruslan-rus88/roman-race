import { Mesh, MeshBuilder, type PBRMaterial, Vector3, VertexData } from "@babylonjs/core";
import { sideView } from "./BladePaint";
import { buildRearLamp, buildSurfacePatch, endFaceZ } from "./CarBody";
import { HEAD_PATCH } from "./CarLights";
import type { TurboFlame } from "./TurboParts";
import type { WorkContext } from "./WorkParts";

/** A corner of a panel: x and y on the side photo (see sideView), and the distance from the car's centre line (m) */
type Corner = [number, number, number];

/** Flat-shaded mesh from triangles, each with the direction it faces. */
export function facets(c: WorkContext, name: string, tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[]): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  for (const { p: [a, b, d], out } of tris) {
    const n = Vector3.Cross(a.subtract(b), d.subtract(b));
    const i = positions.length / 3;
    for (const q of Vector3.Dot(n, out) >= 0 ? [a, b, d] : [a, d, b]) {
      positions.push(q.x, q.y, q.z);
      // (The carbon weave repeats 8 × 2 times per unit: one unit per metre along, four up.)
      uvs.push(q.z + q.x, q.y * 4);
    }
    indices.push(i, i + 1, i + 2);
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  Object.assign(vd, { positions, indices, normals, uvs });
  const mesh = new Mesh(`${name}_${c.id}`, c.scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Vampa: everything that stands off its body, traced from the photo. Black
 * (carbon) tail fins, roof scoop, side pods and diffuser blades; painted
 * fender tips, side blades and nose winglets; three exhausts in the middle of
 * the tail, where the booster's flames come out.
 */
export function buildBladeParts(c: WorkContext, carbon: PBRMaterial): TurboFlame[] {
  const { scene, f, id } = c;
  const g = f.groundY;
  const view = sideView(f);
  const P = (k: Corner, side: number, dx = 0) => new Vector3(side * (k[2] + dx), g + view.h(k[1]), view.z(k[0]));

  /**
   * A panel on both sides of the car with these corners (star-shaped around
   * the first one), `t` thick inwards.
   */
  const panel = (name: string, pts: Corner[], t: number, mat: PBRMaterial) => {
    const n = pts.length;
    let area = 0;
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % n];
      area += a[0] * b[1] - b[0] * a[1];
    });
    const turn = Math.sign(area);
    for (const side of [1, -1]) {
      const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
      for (let i = 1; i < n - 1; i++) {
        tris.push({ p: [P(pts[0], side), P(pts[i], side), P(pts[i + 1], side)], out: new Vector3(side, 0, 0) });
        tris.push({ p: [P(pts[0], side, -t), P(pts[i], side, -t), P(pts[i + 1], side, -t)], out: new Vector3(-side, 0, 0) });
      }
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        // Outwards in the plane of the photo (its y runs down).
        const out = new Vector3(0, (b[0] - a[0]) * turn, (b[1] - a[1]) * turn);
        tris.push({ p: [P(a, side), P(b, side), P(b, side, -t)], out }, { p: [P(a, side), P(b, side, -t), P(a, side, -t)], out });
      }
      c.part(facets(c, name, tris), mat);
    }
  };

  /** A solid across the middle: cross-sections from rear to front, [photo x, y bottom, y top, half width bottom, half width top]. */
  const spine = (name: string, secs: [number, number, number, number, number][], mat: PBRMaterial) => {
    const ring = ([px, y0, y1, w0, w1]: [number, number, number, number, number]) => [P([px, y0, w0], 1), P([px, y1, w1], 1), P([px, y1, w1], -1), P([px, y0, w0], -1)];
    const outs = [new Vector3(1, 0.2, 0), new Vector3(0, 1, 0), new Vector3(-1, 0.2, 0)];
    const tris: { p: [Vector3, Vector3, Vector3]; out: Vector3 }[] = [];
    for (let i = 0; i < secs.length - 1; i++) {
      const a = ring(secs[i]);
      const b = ring(secs[i + 1]);
      outs.forEach((out, k) => tris.push({ p: [a[k], a[k + 1], b[k + 1]], out }, { p: [a[k], b[k + 1], b[k]], out }));
    }
    for (const [sec, dir] of [[secs[0], -1], [secs[secs.length - 1], 1]] as const) {
      const r = ring(sec);
      const out = new Vector3(0, 0, dir);
      tris.push({ p: [r[0], r[1], r[2]], out }, { p: [r[0], r[2], r[3]], out });
    }
    return c.part(facets(c, name, tris), mat);
  };

  // ---- Tail: a tall black fin on each rear fender, swept up and back and
  // leaning out, and the fender itself drawn out to a knife edge under it.
  const xr = f.edgeX(f.tRear);
  panel("bladeFin", [[300, 124, xr - 0.06], [235, 97, xr - 0.02], [150, 72, xr + 0.03], [42, 54, xr + 0.1], [88, 92, xr + 0.06], [125, 134, xr - 0.02]], 0.03, carbon);
  const wr = f.halfWidth(0.03);
  panel("bladeTip", [[165, 138, xr + 0.05], [95, 134, wr - 0.1], [22, 152, wr - 0.03], [95, 176, wr + 0.015], [112, 200, wr + 0.015], [150, 178, wr + 0.03]], 0.14, c.skin);
  // A thin wing between the fender tips, just off the tail.
  {
    const wing = MeshBuilder.CreateBox(`bladeWing_${id}`, { width: (wr - 0.1) * 2, height: 0.02, depth: 0.24 }, scene);
    wing.position.set(0, g + view.h(166), view.z(52));
    wing.rotation.x = 0.1;
    c.part(wing, carbon);
  }
  // Diffuser blades sweeping down and back under the corners.
  panel("bladeDiff", [[120, 262, wr - 0.01], [78, 200, wr - 0.01], [44, 248, wr + 0.02], [4, 284, wr + 0.05], [70, 280, wr + 0.02]], 0.025, carbon);
  for (const x of [0.3, 0.55]) panel("bladeDiff", [[150, 300, x], [70, 262, x], [14, 298, x + 0.02], [70, 318, x]], 0.016, carbon);

  // ---- Roof: a black scoop that opens forwards, and a low fin behind it.
  spine("bladeScoop", [[405, 74, 66, 0.02, 0.01], [455, 62, 44, 0.07, 0.04], [505, 54, 25, 0.13, 0.09], [548, 52, 15, 0.16, 0.12]], carbon);
  spine("bladeMouth", [[547, 50, 19, 0.14, 0.105], [550, 50, 19, 0.14, 0.105]], c.grille);

  // ---- Sides: the black pod in the waist (two facets that meet in a crease),
  // the floor's edge under it, and the painted blade behind the front wheel.
  const waist = f.surface(0.5, 4).x;
  panel("bladePod", [[470, 236, waist + 0.005], [585, 248, waist + 0.09], [436, 312, waist + 0.03], [392, 308, waist - 0.02]], 0.12, carbon);
  panel("bladePod", [[585, 248, waist + 0.09], [735, 274, waist + 0.05], [686, 328, waist + 0.06], [436, 312, waist + 0.03]], 0.12, carbon);
  panel("bladeFloor", [[372, 334, waist + 0.02], [392, 322, waist + 0.03], [700, 328, waist + 0.1], [858, 326, waist + 0.13], [858, 336, waist + 0.13]], 0.3, carbon);
  const xb = f.halfWidth(f.tFront - f.archR / f.length);
  panel("bladeSide", [[735, 282, xb - 0.03], [838, 214, xb - 0.07], [846, 240, xb - 0.05], [786, 302, xb - 0.005], [680, 332, xb - 0.03]], 0.05, c.skin);
  panel("bladeSide", [[680, 332, xb - 0.03], [786, 302, xb - 0.005], [858, 300, xb + 0.01], [862, 330, xb + 0.02]], 0.1, c.skin);

  // ---- Nose: painted winglets at the corners over the splitter, black cheek
  // intakes, and louvres on top of the front fenders.
  const wn = f.halfWidth(0.95);
  panel("bladeNose", [[1078, 284, wn + 0.035], [1122, 258, wn + 0.02], [1190, 284, wn - 0.26], [1194, 306, wn - 0.24], [1082, 326, wn + 0.05]], 0.03, c.skin);
  // A painted keel in the middle that splits the lower intake in two.
  spine("bladeKeel", [[1150, 304, 246, 0.16, 0.2], [1174, 304, 262, 0.05, 0.07], [1194, 304, 296, 0.03, 0.02]], c.skin);
  for (const side of [1, -1] as const) {
    c.part(buildSurfacePatch(scene, f, `bladeCheek_${id}`, 0.95, 0.998, 5.2, 7.6, side, 0.006, 6, 5), c.grille);
    // Dark housing behind the three LED claws of each headlight (the same grid as the lamp, so it stays under it).
    const hp = HEAD_PATCH;
    c.part(buildSurfacePatch(scene, f, `bladeLamp_${id}`, hp.t0, hp.t1, hp.s0, hp.s1, side, 0.011, 14, 10), c.dark);
    c.part(buildSurfacePatch(scene, f, `bladeLouvre_${id}`, f.tFront - 0.1, f.tFront - 0.03, 11.1, 11.9, side, 0.005, 5, 4), c.grille);
  }

  // ---- Tail panel: black mesh between the lights, three exhausts in it.
  const top = f.top(0) - 0.07;
  const low = f.bottom(0) + 0.14;
  const mesh = MeshBuilder.CreateBox(`bladeRear_${id}`, { width: f.halfWidth(0) * 0.82, height: top - low, depth: 0.02 }, scene);
  mesh.position.set(0, g + (top + low) / 2, endFaceZ(f, (top + low) / 2, -1) - 0.004);
  c.part(mesh, c.grille);
  // Dark housings behind the tail lights, and a black bumper under them.
  const lampTop = f.topAt(0, 1) - 0.07;
  for (const side of [1, -1] as const) {
    c.part(buildRearLamp(scene, f, `bladeTail_${id}`, side, lampTop - 0.19, lampTop + 0.008, 0.36, 0.035, 0.003), c.dark);
    c.part(buildRearLamp(scene, f, `bladeBumper_${id}`, side, f.bottom(0) + 0.06, low + 0.03, 0, 0.04, 0.004), carbon);
  }
  const flames: TurboFlame[] = [];
  const mid = (top + low) / 2 + 0.01;
  for (const [x, h, d] of [[0, mid + 0.07, 0.12], [-0.085, mid - 0.06, 0.1], [0.085, mid - 0.06, 0.1]]) {
    const z = endFaceZ(f, h, -1) - 0.07;
    const pipe = MeshBuilder.CreateCylinder(`bladePipe_${id}`, { diameter: d, height: 0.16, tessellation: 20 }, scene);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(x, g + h, z);
    c.part(pipe, c.chrome);
    const hole = MeshBuilder.CreateDisc(`bladePipeIn_${id}`, { radius: d * 0.42, tessellation: 18 }, scene);
    hole.position.set(x, g + h, z - 0.081);
    c.part(hole, c.dark);
    flames.push({ pos: new Vector3(x, g + h, z - 0.085), dir: new Vector3(0, 0, -1), size: 0.16, len: 1.9 });
  }
  return flames;
}
