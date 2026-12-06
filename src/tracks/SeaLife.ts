import { Mesh, MeshBuilder, Scene, VertexBuffer, VertexData } from "@babylonjs/core";
import { fbm } from "../core/Noise";
import { colorize, merge, place, type Rgb } from "./Antarctica";

/**
 * Sea creatures and plants for the Ocean map, built from primitives with
 * vertex colours. Every animal is 1 unit long, nose towards +z, centred on
 * the origin; plants stand on the origin, 1 unit tall.
 */

export type FishKind = "yellow" | "blue" | "clown" | "silver" | "red";
export const FISH_KINDS: FishKind[] = ["yellow", "blue", "clown", "silver", "red"];

const FISH: Record<FishKind, { body: Rgb; belly: Rgb; fin: Rgb }> = {
  yellow: { body: [1, 0.82, 0.08], belly: [1, 0.92, 0.5], fin: [1, 0.75, 0.05] },
  blue: { body: [0.08, 0.3, 0.9], belly: [0.25, 0.5, 1], fin: [1, 0.85, 0.1] },
  clown: { body: [1, 0.42, 0.04], belly: [1, 0.55, 0.15], fin: [1, 0.4, 0.05] },
  silver: { body: [0.62, 0.68, 0.74], belly: [0.9, 0.92, 0.94], fin: [0.5, 0.55, 0.6] },
  red: { body: [0.85, 0.15, 0.12], belly: [1, 0.55, 0.45], fin: [0.9, 0.25, 0.15] },
};
const WHITE: Rgb = [0.95, 0.95, 0.93];
const BLACK: Rgb = [0.02, 0.02, 0.025];

/** A small reef fish: deep oval body, diamond tail, dorsal fin, eyes. */
export function buildFish(scene: Scene, kind: FishKind): Mesh {
  const c = FISH[kind];
  const parts: Mesh[] = [];
  parts.push(
    colorize(place(MeshBuilder.CreateSphere("b", { segments: 7, diameter: 1 }, scene), [0, 0, 0], [0, 0, 0], [0.22, 0.42, 1]), (p, n) => {
      if (kind === "clown" && (Math.abs(p.z - 0.18) < 0.06 || Math.abs(p.z + 0.18) < 0.05)) return WHITE;
      if (kind === "silver" && n.y > 0.45) return [0.25, 0.32, 0.4];
      return n.y < -0.3 ? c.belly : c.body;
    }),
  );
  const fin = (m: Mesh) => colorize(m, () => c.fin);
  parts.push(fin(place(MeshBuilder.CreateCylinder("t", { diameterTop: 0, diameterBottom: 0.5, height: 0.34, tessellation: 4 }, scene), [0, 0, -0.62], [-Math.PI / 2, 0, 0], [0.12, 1, 1])));
  parts.push(fin(place(MeshBuilder.CreateCylinder("d", { diameterTop: 0, diameterBottom: 0.4, height: 0.2, tessellation: 4 }, scene), [0, 0.22, -0.05], [0, 0, 0], [0.08, 1, 1.3])));
  parts.push(fin(place(MeshBuilder.CreateCylinder("v", { diameterTop: 0, diameterBottom: 0.3, height: 0.14, tessellation: 4 }, scene), [0, -0.2, -0.1], [Math.PI, 0, 0], [0.08, 1, 1.2])));
  for (const s of [-1, 1]) parts.push(colorize(place(MeshBuilder.CreateSphere("e", { segments: 3, diameter: 0.075 }, scene), [s * 0.09, 0.06, 0.3]), () => BLACK));
  return merge(parts, `fish_${kind}`);
}

/**
 * A shark (grey back, white belly) or a whale shark (dark blue with white
 * spots, broad flat head): tapered body, tall dorsal fin, pectorals, crescent tail.
 */
export function buildShark(scene: Scene, whale = false): Mesh {
  const parts: Mesh[] = [];
  const body = MeshBuilder.CreateSphere("b", { segments: 18, diameter: 1, updatable: true }, scene);
  const pos = body.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const z = pos[i + 2];
    // Thick behind the head, thin towards the tail.
    const f = z < 0 ? 1 - (-z / 0.5) * 0.78 : 1 - (z / 0.5) ** 2 * (whale ? 0.15 : 0.35);
    pos[i] *= f * (whale ? 0.24 : 0.17);
    pos[i + 1] *= f * (whale ? 0.18 : 0.2);
  }
  body.updateVerticesData(VertexBuffer.PositionKind, pos);
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, body.getIndices()!, normals);
  body.updateVerticesData(VertexBuffer.NormalKind, normals);
  const back: Rgb = whale ? [0.1, 0.17, 0.26] : [0.33, 0.4, 0.47];
  parts.push(
    colorize(body, (p, n) => {
      if (n.y < -0.2) return [0.86, 0.87, 0.86];
      if (whale && fbm(p.x * 28, p.z * 22, 2, 811) > 0.66) return [0.85, 0.88, 0.9];
      return back;
    }),
  );
  const fin = (m: Mesh) => colorize(m, () => back);
  // Dorsal fin, swept back.
  parts.push(fin(place(MeshBuilder.CreateCylinder("d", { diameterTop: 0, diameterBottom: 0.26, height: 0.24, tessellation: 3 }, scene), [0, whale ? 0.14 : 0.19, 0.02], [-0.45, 0, 0], [0.12, 1, 1])));
  // Pectoral fins.
  for (const s of [-1, 1]) {
    parts.push(fin(place(MeshBuilder.CreateCylinder("p", { diameterTop: 0, diameterBottom: 0.16, height: whale ? 0.3 : 0.24, tessellation: 3 }, scene), [s * 0.16, -0.06, 0.12], [-0.4, 0, s * 1.25], [0.15, 1, 1])));
    parts.push(colorize(place(MeshBuilder.CreateSphere("e", { segments: 6, diameter: 0.03 }, scene), [s * (whale ? 0.2 : 0.075), 0.03, whale ? 0.4 : 0.38]), () => BLACK));
  }
  // Crescent tail: a long upper lobe and a short lower one.
  parts.push(fin(place(MeshBuilder.CreateCylinder("tu", { diameterTop: 0, diameterBottom: 0.1, height: 0.32, tessellation: 3 }, scene), [0, 0.1, -0.56], [-2.2, 0, 0], [0.25, 1, 1])));
  parts.push(fin(place(MeshBuilder.CreateCylinder("tl", { diameterTop: 0, diameterBottom: 0.08, height: whale ? 0.26 : 0.2, tessellation: 3 }, scene), [0, -0.07, -0.53], [-0.9, 0, 0], [0.25, 1, 1])));
  return merge(parts, whale ? "whaleShark" : "shark");
}

/** Jellyfish: a dome with trailing tentacles (unit height, dome on top). */
export function buildJellyfish(scene: Scene): Mesh {
  const parts: Mesh[] = [place(MeshBuilder.CreateSphere("dome", { segments: 12, diameter: 0.6, slice: 0.5 }, scene), [0, 0.75, 0], [0, 0, 0], [1, 0.7, 1])];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    parts.push(place(MeshBuilder.CreateCylinder("t", { diameterTop: 0.025, diameterBottom: 0.005, height: 0.75, tessellation: 4 }, scene), [Math.cos(a) * 0.18, 0.38, Math.sin(a) * 0.18], [Math.sin(a) * 0.15, 0, Math.cos(a) * 0.15]));
  }
  return merge(parts, "jellyfish");
}

/** A strand of kelp: a wavy ribbon, olive at the root, golden at the tip. */
export function buildKelp(scene: Scene): Mesh {
  const seg = 14;
  const pos: number[] = [];
  const idx: number[] = [];
  const col: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const x = Math.sin(t * 9) * 0.035;
    const w = 0.03 + Math.sin(t * Math.PI) * 0.05;
    pos.push(x - w, t, 0, x + w, t, 0);
    const c = [0.1 + t * 0.26, 0.2 + t * 0.24, 0.05 + t * 0.04, 1];
    col.push(...c, ...c);
    if (i < seg) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.colors = col;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  const m = new Mesh("kelp", scene);
  vd.applyToMesh(m);
  return m;
}

const CORAL: Rgb[] = [
  [1, 0.42, 0.55],
  [1, 0.55, 0.15],
  [0.62, 0.3, 0.9],
  [1, 0.85, 0.25],
  [0.25, 0.8, 0.75],
];

/** A coral head: branching fingers or a brain-coral dome, in one of the reef colours. */
export function buildCoral(scene: Scene, variant: number): Mesh {
  const c = CORAL[variant % CORAL.length];
  const parts: Mesh[] = [];
  if (variant % 2 === 0) {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const tilt = 0.25 + (i % 3) * 0.15;
      const h = 0.55 + (i % 4) * 0.12;
      parts.push(place(MeshBuilder.CreateCylinder("br", { diameterTop: 0.07, diameterBottom: 0.12, height: h, tessellation: 5 }, scene), [Math.cos(a) * 0.12, h / 2, Math.sin(a) * 0.12], [Math.sin(a) * tilt, 0, -Math.cos(a) * tilt]));
      parts.push(place(MeshBuilder.CreateSphere("tip", { segments: 2, diameter: 0.11 }, scene), [Math.cos(a) * (0.12 + Math.sin(tilt) * h * 0.9), h * 0.95, Math.sin(a) * (0.12 + Math.sin(tilt) * h * 0.9)]));
    }
  } else {
    parts.push(place(MeshBuilder.CreateSphere("dome", { segments: 7, diameter: 1 }, scene), [0, 0.2, 0], [0, 0, 0], [1, 0.6, 0.9]));
  }
  const m = merge(parts, `coral${variant}`);
  return colorize(m, (p) => {
    const v = 0.8 + fbm(p.x * 14, p.y * 14 + p.z * 9, 2, 900 + variant) * 0.4;
    return [c[0] * v, c[1] * v, c[2] * v];
  });
}
