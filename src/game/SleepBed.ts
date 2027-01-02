import { Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, Scene, StandardMaterial, Texture, TransformNode, Vector3 } from "@babylonjs/core";
import type { CarDef } from "../vehicles/CarDefinitions";
import { SLEEP } from "./WeaponDefs";

/** AirTiger's Sleep: the giant bed the hit car sleeps in, its night cap and the Z letters over it. */

/** How high the car lies over the road: its wheels sunk a little into the mattress (m) */
const LIFT = 0.6;
const LETTERS = 3;

export interface BedMats {
  wood: PBRMaterial;
  sheet: PBRMaterial;
  blanket: PBRMaterial;
  cap: PBRMaterial;
  letter: StandardMaterial;
}

export interface SleepBed {
  /** Bed and blanket (stands on the road) */
  bed: TransformNode;
  cap: TransformNode;
  letters: Mesh[];
}

/** When the sleep ends and the fire starts, in a hit of `length` seconds (online hits are shorter, in the same shares). */
export const sleepEnd = (length: number): number => (length * SLEEP.sleep) / (SLEEP.sleep + SLEEP.burn);

/** The materials of every bed in a race; `own` disposes them with the weapon. */
export function bedMats(scene: Scene, flat: (name: string, c: Color3, rough?: number) => PBRMaterial, own: <T extends { dispose(): void }>(x: T) => T): BedMats {
  const draw = (name: string, size: number, paint: (g: CanvasRenderingContext2D) => void) => {
    const tex = own(new DynamicTexture(name, { width: size, height: size }, scene, true));
    paint(tex.getContext() as unknown as CanvasRenderingContext2D);
    tex.update(true);
    return tex;
  };
  // Night blue with stars and moons.
  const blanket = flat("bedBlanket", Color3.White(), 0.9);
  blanket.albedoTexture = draw("bedBlanket", 256, (g) => {
    g.fillStyle = "#27408f";
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = "#ffe27a";
    g.font = "52px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    [["★", 50, 50], ["☾", 180, 70], ["★", 120, 150], ["☾", 50, 205], ["★", 205, 200]].forEach(([s, x, y]) => g.fillText(s as string, x as number, y as number));
  });
  (blanket.albedoTexture as Texture).wrapU = (blanket.albedoTexture as Texture).wrapV = Texture.WRAP_ADDRESSMODE;
  blanket.emissiveColor = new Color3(0.05, 0.07, 0.16);
  blanket.backFaceCulling = false;
  blanket.twoSidedLighting = true;
  const tex = draw("bedLetter", 128, (g) => {
    g.clearRect(0, 0, 128, 128);
    g.font = "900 104px Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 14;
    g.lineJoin = "round";
    g.strokeStyle = "#1c2f7a";
    g.strokeText("Z", 64, 68);
    g.fillStyle = "#ffffff";
    g.fillText("Z", 64, 68);
  });
  tex.hasAlpha = true;
  const letter = own(new StandardMaterial("bedLetter", scene));
  letter.diffuseTexture = tex;
  letter.emissiveTexture = tex;
  letter.useAlphaFromDiffuseTexture = true;
  letter.disableLighting = true;
  letter.backFaceCulling = false;
  return { wood: flat("bedWood", new Color3(0.5, 0.28, 0.13), 0.7), sheet: flat("bedSheet", new Color3(0.95, 0.95, 0.98), 0.9), blanket, cap: flat("bedCap", new Color3(0.36, 0.3, 0.85), 0.85), letter };
}

/** A bed as long as the car, in `node` (on the road under it). The nose lies on the pillow. */
export function buildBed(scene: Scene, m: BedMats, def: CarDef, node: TransformNode): SleepBed {
  const b = def.body;
  const W = Math.max(b.width, def.track + def.wheelWidth) + 0.7;
  const L = b.length + 1;
  const bed = new TransformNode("sleepBed", scene);
  bed.parent = node;
  const put = (mesh: Mesh, mat: PBRMaterial, x: number, y: number, z: number, parent = bed) => {
    mesh.material = mat;
    mesh.parent = parent;
    mesh.position.set(x, y, z);
    mesh.isPickable = false;
    return mesh;
  };
  const box = (width: number, height: number, depth: number) => MeshBuilder.CreateBox("bedPart", { width, height, depth }, scene);
  // Frame with its two boards (they reach the road, as its legs).
  put(box(W, 0.18, L), m.wood, 0, 0.34, 0);
  put(box(W + 0.2, 1.75, 0.16), m.wood, 0, 0.875, L / 2 + 0.06);
  put(box(W + 0.2, 0.95, 0.16), m.wood, 0, 0.475, -L / 2 - 0.06);
  for (const x of [-1, 1]) for (const [z, h] of [[L / 2 + 0.06, 1.9], [-L / 2 - 0.06, 1.1]]) put(MeshBuilder.CreateSphere("bedKnob", { diameter: 0.3, segments: 8 }, scene), m.wood, (x * W) / 2, h, z);
  put(box(W - 0.06, 0.26, L - 0.06), m.sheet, 0, 0.55, 0);
  // Pillow: a soft flattened ball under the nose.
  const pillow = put(MeshBuilder.CreateSphere("bedPillow", { diameter: 1, segments: 12 }, scene), m.sheet, 0, 0.74, L / 2 - 0.5);
  pillow.scaling.set(W * 0.86, 0.34, 0.95);
  // The blanket lies over the back of the car and hangs down both sides, up to the middle of the cabin.
  const back = -L / 2 + 0.1;
  const front = b.length * ((b.cabin.roofStart + b.cabin.roofEnd) / 2 - 0.5);
  const top = LIFT + b.cabin.roofHeight + 0.1;
  const rear = LIFT + Math.max(...b.top.filter(([t]) => t < 0.25).map(([, h]) => h)) + 0.12;
  const rows: Vector3[][] = [];
  // (The first row is tucked in behind the tail.)
  for (let i = -1; i <= 8; i++) {
    const u = Math.max(0, i) / 8;
    const h = i < 0 ? 0.56 : rear + (top - rear) * u * u * (3 - 2 * u);
    const row: Vector3[] = [];
    for (let j = 0; j <= 20; j++) {
      const a = (j / 20) * Math.PI;
      const c = Math.cos(a);
      // Square shoulders, and a few folds.
      const fold = 1 + 0.015 * Math.sin(j * 2.1 + i * 1.3);
      row.push(new Vector3(Math.sign(c) * Math.abs(c) ** 0.45 * (W / 2 + 0.03) * fold, 0.5 + (h - 0.5) * Math.sin(a) ** 0.5 * fold, back + (front - back) * u));
    }
    rows.push(row);
  }
  const blanket = put(MeshBuilder.CreateRibbon("bedBlanket", { pathArray: rows }, scene), m.blanket, 0, 0, 0);
  // (Three stars to a metre and a half.)
  const uv = blanket.getVerticesData("uv")!;
  for (let i = 0; i < uv.length; i++) uv[i] *= 2.5;
  blanket.setVerticesData("uv", uv);
  // A turned-down edge of the sheet.
  put(MeshBuilder.CreateTube("bedEdge", { path: rows[rows.length - 1], radius: 0.07, tessellation: 8 }, scene), m.sheet, 0, 0, 0);

  // Night cap on the front of the roof, its tip hanging to one side.
  const cap = new TransformNode("sleepCap", scene);
  cap.parent = node;
  cap.position.set(0, LIFT + b.cabin.roofHeight - 0.04, b.length * (b.cabin.roofEnd - 0.5) + 0.05);
  put(MeshBuilder.CreateTorus("capBrim", { diameter: 0.62, thickness: 0.16, tessellation: 18 }, scene), m.sheet, 0, 0.05, 0, cap);
  const path = [[0, 0.02], [0.02, 0.28], [0.12, 0.5], [0.32, 0.6], [0.54, 0.5], [0.66, 0.28]].map(([x, y]) => new Vector3(x, y, 0));
  put(MeshBuilder.CreateTube("capCone", { path, radiusFunction: (i) => 0.3 * (1 - i / 5.6), tessellation: 14, cap: Mesh.CAP_ALL }, scene), m.cap, 0, 0, 0, cap);
  put(MeshBuilder.CreateSphere("capBall", { diameter: 0.2, segments: 8 }, scene), m.sheet, 0.68, 0.2, 0, cap);

  const letters = Array.from({ length: LETTERS }, () => {
    const z = MeshBuilder.CreatePlane("sleepLetter", { size: 1 }, scene);
    z.billboardMode = Mesh.BILLBOARDMODE_ALL;
    z.material = m.letter;
    z.parent = node;
    z.isPickable = false;
    return z;
  });
  return { bed, cap, letters };
}

/**
 * The bed at time `t` of a hit: the car breathes slowly and the letters float
 * up, growing; `burnt` (0..1) is how far the bed has burnt down. `k` is how
 * much of it is there (it pops up at the start and goes at the end).
 */
export function drawBed(s: SleepBed, def: CarDef, root: TransformNode, t: number, burnt: number, k: number): void {
  const breath = burnt > 0 ? 0 : Math.sin(t * 2.4);
  const down = 1 - 0.55 * burnt;
  s.bed.scaling.set(k, k * down, k);
  const scale = 1 + 0.022 * breath;
  // (The root is at the centre of mass: keep the wheels on the mattress.)
  root.scaling.set(1, scale, 1);
  root.position.y = LIFT * k * down + (scale - 1) * def.cogHeight;
  root.rotation.z = 0.035 * k * (1 - burnt);
  s.cap.scaling.setAll(Math.max(0.01, k * (1 - Math.min(1, burnt * 3))));
  s.cap.position.y = LIFT * k * down + (def.body.cabin.roofHeight - 0.04) * scale;
  s.letters.forEach((z, i) => {
    const p = (t * 0.42 + i / LETTERS) % 1;
    const on = burnt > 0 ? 0 : k * Math.min(1, p * 6, (1 - p) * 4);
    z.setEnabled(on > 0.01);
    z.visibility = on;
    z.scaling.setAll(0.45 + p * 0.95);
    z.position.set(0.5 + p * 0.9 + Math.sin(p * 7 + i) * 0.15, LIFT + def.body.cabin.roofHeight + 0.5 + p * 2.3, s.cap.position.z);
  });
}
