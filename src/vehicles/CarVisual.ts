import { BaseTexture, Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, Texture, TransformNode, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import type { CarDef } from "./CarDefinitions";
import type { Vehicle } from "../physics/Vehicle";
import { BodyFrame, buildBodyMesh, buildCabinMesh, buildSurfacePatch, endFaceZ } from "./CarBody";
import { cabinTexture, grilleTexture, headlightTextures, liveryTexture, plateTexture, taillightTextures, ventTexture } from "./CarTextures";

/** Textures shared by every car in a scene. */
interface SharedTextures {
  head: ReturnType<typeof headlightTextures>;
  tail: ReturnType<typeof taillightTextures>;
  grille: Texture;
  vent: Texture;
}
const shared = new WeakMap<Scene, SharedTextures>();
function sharedTextures(scene: Scene): SharedTextures {
  let s = shared.get(scene);
  if (!s) {
    s = { head: headlightTextures(scene), tail: taillightTextures(scene), grille: grilleTexture(scene), vent: ventTexture(scene) };
    shared.set(scene, s);
    scene.onDisposeObservable.addOnce(() => shared.delete(scene));
  }
  return s;
}

function pbr(scene: Scene, name: string, color: Color3 | string, metallic: number, roughness: number, clearCoat = false): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = typeof color === "string" ? Color3.FromHexString(color).toLinearSpace() : color;
  m.metallic = metallic;
  m.roughness = roughness;
  if (clearCoat) {
    m.clearCoat.isEnabled = true;
    m.clearCoat.intensity = 1;
    m.clearCoat.roughness = 0.04;
  }
  return m;
}

/**
 * A flat fin with some thickness from a polygon in the z-y plane (star-shaped
 * around its first point), flat-shaded. Used for the shark's fins.
 */
function finMesh(scene: Scene, name: string, pts: [number, number][], thickness: number): Mesh {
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
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

export interface CarVisualOptions {
  /** Race number on the doors */
  number?: number;
}

/**
 * Procedural sports car built from the car's body data: a sculpted shell with
 * wheel arches, a glass house, LED lights, plates, aero parts and detailed
 * wheels. Every car is an original fictional design.
 */
export class CarVisual {
  readonly root: TransformNode;
  readonly body: Mesh;
  readonly wheels: TransformNode[] = [];
  readonly meshes: Mesh[] = [];
  private readonly wheelSpin: TransformNode[] = [];
  private readonly spinAngle = [0, 0, 0, 0];
  private readonly frame: BodyFrame;
  private readonly paintMat: PBRMaterial;
  private readonly cabinMat: PBRMaterial;
  private readonly tailMat: PBRMaterial;
  /** Plain paint for parts without livery UVs (shark fins) */
  private readonly skinMat: PBRMaterial;
  private readonly number: number;
  private cabinVRight: number[] = [];
  private braking = false;
  /** Textures made for this car only (shared light/grille textures are not listed). */
  private readonly ownTextures: BaseTexture[] = [];

  constructor(
    readonly scene: Scene,
    readonly def: CarDef,
    parent: TransformNode,
    private paintHex = def.colors.paint,
    readonly id = def.id,
    options: CarVisualOptions = {},
  ) {
    this.root = new TransformNode(`carVisual_${id}`, scene);
    this.root.parent = parent;
    this.number = options.number ?? 7;
    const f = (this.frame = new BodyFrame(def));
    const b = def.body;
    const tex = sharedTextures(scene);
    const add = (mesh: Mesh, mat: PBRMaterial, parentNode: TransformNode = this.root) => {
      mesh.material = mat;
      mesh.parent = parentNode;
      mesh.isPickable = false;
      this.meshes.push(mesh);
      return mesh;
    };

    // ---- Materials
    this.paintMat = pbr(scene, `paint_${id}`, Color3.White(), 0.45, 0.34, true);
    this.cabinMat = pbr(scene, `cabin_${id}`, Color3.White(), 0.25, 0.12, true);
    this.cabinMat.environmentIntensity = 1.25;
    this.applyLivery();
    const dark = pbr(scene, `trim_${id}`, new Color3(0.022, 0.023, 0.026), 0.3, 0.4);
    const accent = pbr(scene, `accent_${id}`, def.colors.accent, 0.3, 0.3, true);
    const chrome = pbr(scene, `chrome_${id}`, new Color3(0.8, 0.8, 0.82), 1, 0.18);
    const grille = pbr(scene, `grille_${id}`, Color3.White(), 0.2, 0.5);
    grille.albedoTexture = tex.grille;
    const head = pbr(scene, `head_${id}`, Color3.White(), 0.4, 0.12, true);
    head.albedoTexture = tex.head.albedo;
    head.emissiveTexture = tex.head.emissive;
    head.emissiveColor = new Color3(1, 1, 1);
    head.emissiveIntensity = 1.6;
    const tail = (this.tailMat = pbr(scene, `tail_${id}`, Color3.White(), 0.1, 0.2, true));
    tail.albedoTexture = tex.tail.albedo;
    tail.emissiveTexture = tex.tail.emissive;
    tail.emissiveColor = new Color3(1, 1, 1);
    tail.emissiveIntensity = 0.7;
    const plate = pbr(scene, `plate_${id}`, Color3.White(), 0, 0.5);
    plate.albedoTexture = plateTexture(scene, `SPQR ${String(100 + ((this.number * 37) % 900)).padStart(3, "0")}`);
    this.ownTextures.push(plate.albedoTexture);
    const vent = pbr(scene, `vent_${id}`, Color3.White(), 0.2, 0.5);
    vent.albedoTexture = tex.vent;
    this.skinMat = pbr(scene, `skin_${id}`, this.paintHex, 0.45, 0.34, true);
    this.skinMat.backFaceCulling = false;
    this.skinMat.twoSidedLighting = true;
    this.paintSkin();
    const special = def.special;
    const sporty = !special;

    // ---- Body and glass house
    this.body = add(buildBodyMesh(scene, f, `body_${id}`), this.paintMat);
    const cabin = buildCabinMesh(scene, f, `cabin_${id}`);
    this.cabinVRight = cabin.vRight;
    this.cabinMat.albedoTexture = cabinTexture(scene, def, cabin.vRight, this.paintHex, def.colors.accent);
    add(cabin.mesh, this.cabinMat);

    // Detail parts are grouped by material and merged at the end: one draw
    // call per material instead of one per part (a car was ~45 draw calls).
    const groups = new Map<PBRMaterial, Mesh[]>();
    const part = (mesh: Mesh, mat: PBRMaterial) => {
      let g = groups.get(mat);
      if (!g) groups.set(mat, (g = []));
      g.push(mesh);
      return mesh;
    };
    const led = pbr(scene, `led_${id}`, new Color3(0.9, 0.95, 1), 0, 0.2);
    led.emissiveColor = new Color3(0.82, 0.9, 1);
    led.emissiveIntensity = 2.4;
    const archHalf = f.archR / f.length;

    // ---- Lights (follow the body surface), side intakes, door handles
    for (const side of [1, -1] as const) {
      part(buildSurfacePatch(scene, f, `headlight_${id}`, 0.925, 0.993, 8.25, 11.3, side, 0.005), head);
      part(buildSurfacePatch(scene, f, `taillight_${id}`, 0.008, 0.075, 7.7, 10.7, side, 0.005), tail);
      if (b.hoodVents) part(buildSurfacePatch(scene, f, `vent_${id}`, b.cabin.end + 0.05, b.cabin.end + 0.13, 12.3, 13.5, side, 0.004, 4, 3), vent);
      // Air intake ahead of the rear wheel.
      const it0 = f.tRear + archHalf + 0.025;
      if (sporty) part(buildSurfacePatch(scene, f, `sideIntake_${id}`, it0, it0 + 0.085, 4.8, 6.7, side, 0.004, 4, 3), vent);
      if (special === "shark") continue;
      // Flush door handle.
      const ht = b.cabin.start + (b.cabin.end - b.cabin.start) * 0.42;
      const hp = f.surface(ht, 7.4);
      const handle = MeshBuilder.CreateBox(`handle_${id}`, { width: 0.014, height: 0.022, depth: 0.15 }, scene);
      handle.position.set(side * (Math.abs(hp.x) + 0.004), hp.y, hp.z);
      part(handle, dark);
    }
    const rearTopH = f.top(0) - 0.07;
    const rz = endFaceZ(f, rearTopH, -1);
    const bar = MeshBuilder.CreateBox(`lightbar_${id}`, { width: f.halfWidth(0.02) * 1.2, height: 0.035, depth: 0.02 }, scene);
    bar.position.set(0, f.groundY + rearTopH, rz - 0.004);
    part(bar, tail);
    // Full-width LED light bar across the nose.
    const noseH = f.top(1) - 0.035;
    const ledBar = MeshBuilder.CreateBox(`ledBar_${id}`, { width: f.halfWidth(0.99) * 1.25, height: 0.014, depth: 0.02 }, scene);
    ledBar.position.set(0, f.groundY + noseH, endFaceZ(f, noseH, 1) + 0.002);
    part(ledBar, led);

    // ---- Front face: intake, grille, plate, splitter, canards
    const fb = f.bottom(1);
    const fz = (h: number) => endFaceZ(f, h, 1);
    const frontW = f.halfWidth(0.99) * 2;
    const intakeH = fb + 0.1;
    const intake = MeshBuilder.CreateBox(`intake_${id}`, { width: frontW * 0.78, height: 0.13, depth: 0.03 }, scene);
    intake.position.set(0, f.groundY + intakeH, fz(intakeH) - 0.006);
    if (special !== "shark") part(intake, grille);
    else intake.dispose();
    const upperH = f.top(1) - 0.08;
    if (upperH - intakeH > 0.16 && special !== "shark") {
      const upper = MeshBuilder.CreateBox(`grilleUp_${id}`, { width: frontW * 0.36, height: 0.05, depth: 0.03 }, scene);
      upper.position.set(0, f.groundY + upperH - 0.02, fz(upperH - 0.02) - 0.006);
      part(upper, grille);
    }
    const plateF = MeshBuilder.CreateBox(`plateF_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateF.position.set(0, f.groundY + intakeH + 0.005, fz(intakeH) + 0.012);
    if (special === "shark") plateF.dispose();
    else part(plateF, plate);
    if (sporty) {
      const splitter = MeshBuilder.CreateBox(`splitter_${id}`, { width: frontW * 0.96, height: 0.025, depth: 0.16 }, scene);
      splitter.position.set(0, f.groundY + fb + 0.012, fz(fb + 0.03) - 0.02);
      part(splitter, dark);
    }
    for (const side of sporty ? [1, -1] : []) {
      const ct = 0.955;
      const canard = MeshBuilder.CreateBox(`canard_${id}`, { width: 0.11, height: 0.012, depth: 0.09 }, scene);
      canard.position.set(side * (f.halfWidth(ct) + 0.02), f.groundY + f.bottom(ct) + 0.13, f.zAt(ct));
      canard.rotation.z = side * 0.28;
      canard.rotation.x = -0.15;
      part(canard, dark);
    }

    // ---- Rear face: plate, diffuser with fog light, exhausts
    const rb = f.bottom(0);
    const plateH = rb + (f.top(0) - rb) * 0.45;
    const plateR = MeshBuilder.CreateBox(`plateR_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateR.position.set(0, f.groundY + plateH, endFaceZ(f, plateH, -1) - 0.012);
    plateR.rotation.y = Math.PI;
    part(plateR, plate);
    const rearW = f.halfWidth(0.01) * 2;
    const diffZ = endFaceZ(f, rb + 0.04, -1) + 0.07;
    if (sporty) {
      const diff = MeshBuilder.CreateBox(`diffuser_${id}`, { width: rearW * 0.86, height: 0.08, depth: 0.22 }, scene);
      diff.position.set(0, f.groundY + rb + 0.02, diffZ);
      part(diff, dark);
    }
    for (let k = -2; k <= 2; k++) {
      if (k === 0 || !sporty) continue;
      const fin = MeshBuilder.CreateBox(`fin_${id}`, { width: 0.012, height: 0.09, depth: 0.24 }, scene);
      fin.position.set(k * rearW * 0.12, f.groundY + rb - 0.005, diffZ - 0.02);
      part(fin, dark);
    }
    const fogH = rb + 0.05;
    const fog = MeshBuilder.CreateBox(`fogLight_${id}`, { width: 0.09, height: 0.045, depth: 0.02 }, scene);
    fog.position.set(0, f.groundY + fogH, endFaceZ(f, fogH, -1) - 0.035);
    part(fog, tail);
    const pipes = b.exhausts;
    for (let k = 0; k < pipes; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      const inner = pipes === 4 && k >= 2;
      const x = side * rearW * (inner ? 0.27 : 0.36);
      const pipe = MeshBuilder.CreateCylinder(`exhaust_${id}`, { diameter: 0.085, height: 0.14, tessellation: 16 }, scene);
      pipe.rotation.x = Math.PI / 2;
      const h = rb + 0.06;
      pipe.position.set(x, f.groundY + h, endFaceZ(f, h, -1) - 0.02);
      part(pipe, chrome);
      const hole = MeshBuilder.CreateDisc(`exhaustIn_${id}`, { radius: 0.034, tessellation: 14 }, scene);
      hole.position.set(x, f.groundY + h, pipe.position.z - 0.071);
      part(hole, dark);
    }

    // ---- Sides: skirts with an accent line, mirrors
    const skirtT0 = f.tRear + archHalf;
    const skirtT1 = f.tFront - archHalf;
    for (const side of [1, -1]) {
      const zs0 = f.zAt(skirtT0);
      const zs1 = f.zAt(skirtT1);
      const tm = (skirtT0 + skirtT1) / 2;
      const sx = f.halfWidth(tm) * 0.985;
      const skirt = MeshBuilder.CreateBox(`skirt_${id}`, { width: 0.05, height: 0.06, depth: zs1 - zs0 }, scene);
      skirt.position.set(side * sx, f.groundY + b.rideHeight + 0.025, (zs0 + zs1) / 2);
      part(skirt, dark);
      const line = MeshBuilder.CreateBox(`skirtLine_${id}`, { width: 0.008, height: 0.016, depth: (zs1 - zs0) * 0.9 }, scene);
      line.position.set(side * (sx + 0.027), f.groundY + b.rideHeight + 0.03, (zs0 + zs1) / 2);
      part(line, accent);
      if (special === "shark") continue; // no mirrors on a fish
      const mt = b.cabin.end - 0.05;
      const mx = f.edgeX(mt) * b.cabin.width;
      const mh = f.topAt(mt, b.cabin.width);
      const mirror = MeshBuilder.CreateSphere(`mirror_${id}`, { segments: 8, diameterX: 0.12, diameterY: 0.085, diameterZ: 0.17 }, scene);
      mirror.position.set(side * (mx + 0.16), f.groundY + mh + 0.11, f.zAt(mt) - 0.02);
      part(mirror, this.paintMat);
      const stalk = MeshBuilder.CreateBox(`mirrorStalk_${id}`, { width: 0.14, height: 0.025, depth: 0.05 }, scene);
      stalk.position.set(side * (mx + 0.08), f.groundY + mh + 0.07, f.zAt(mt) - 0.02);
      stalk.rotation.z = side * 0.45;
      part(stalk, dark);
    }
    // Shark-fin antenna at the back of the roof.
    if (special !== "shark") {
      const c = b.cabin;
      const fin = MeshBuilder.CreateCylinder(`antenna_${id}`, { diameterTop: 0.01, diameterBottom: 0.05, height: 0.07, tessellation: 6 }, scene);
      fin.scaling.z = 2.6;
      fin.position.set(0, f.groundY + c.roofHeight + 0.03, f.zAt(c.roofStart + 0.03));
      part(fin, dark);
    }

    // ---- Aero
    if (b.wing === "gt") {
      const wt = 0.045;
      const wh = f.top(wt) + 0.3;
      const span = b.width * 0.86;
      const wing = MeshBuilder.CreateBox(`wing_${id}`, { width: span, height: 0.03, depth: 0.3 }, scene);
      wing.position.set(0, f.groundY + wh, f.zAt(wt) - 0.03);
      wing.rotation.x = -0.1;
      part(wing, accent);
      for (const side of [1, -1]) {
        const plateEnd = MeshBuilder.CreateBox(`wingEnd_${id}`, { width: 0.012, height: 0.16, depth: 0.36 }, scene);
        plateEnd.position.set((side * span) / 2, f.groundY + wh - 0.03, f.zAt(wt) - 0.03);
        part(plateEnd, accent);
        const post = MeshBuilder.CreateBox(`wingPost_${id}`, { width: 0.025, height: 0.3, depth: 0.1 }, scene);
        post.position.set(side * span * 0.28, f.groundY + wh - 0.15, f.zAt(wt) + 0.02);
        part(post, dark);
      }
    } else if (b.wing === "ducktail") {
      const wt = 0.02;
      const lip = MeshBuilder.CreateBox(`ducktail_${id}`, { width: f.edgeX(wt) * 2 * 0.98, height: 0.025, depth: 0.16 }, scene);
      lip.position.set(0, f.groundY + f.top(wt) + 0.02, f.zAt(wt) - 0.02);
      lip.rotation.x = -0.28;
      part(lip, this.paintMat);
    } else if (b.wing === "roof") {
      const c = b.cabin;
      const xr = f.edgeX(c.roofStart) * c.width * 0.74;
      const roofWing = MeshBuilder.CreateBox(`roofWing_${id}`, { width: xr * 2 + 0.08, height: 0.03, depth: 0.3 }, scene);
      roofWing.position.set(0, f.groundY + c.roofHeight + 0.01, f.zAt(c.roofStart) - 0.12);
      roofWing.rotation.x = -0.12;
      part(roofWing, accent);
    }

    if (special === "monster") this.monsterParts(part, { dark, chrome, accent, led });
    if (special === "shark") this.sharkParts(part, { dark, led });

    for (const [mat, list] of groups) {
      const merged = list.length === 1 ? list[0] : Mesh.MergeMeshes(list, true, true)!;
      merged.name = `${mat.name}_parts`;
      add(merged, mat);
    }

    // ---- Wheels: large multi-spoke rims on low-profile tires. One set of
    // meshes (built for a right-hand wheel) and instances for the other
    // three: 5 draw calls for all four wheels.
    const r = def.wheelRadius;
    const rimR = r * (special === "monster" ? 0.52 : 0.76);
    const wheelW = def.wheelWidth;
    const tireMat = pbr(scene, `tire_${id}`, new Color3(0.03, 0.03, 0.032), 0, 0.88);
    const rimMat = pbr(scene, `rim_${id}`, def.colors.rim, 0.95, 0.22);
    const capMat = pbr(scene, `rimCap_${id}`, def.colors.accent, 0.6, 0.25, true);
    const discMat = pbr(scene, `disc_${id}`, new Color3(0.42, 0.42, 0.43), 1, 0.42);
    const caliperMat = pbr(scene, `caliper_${id}`, def.colors.caliper, 0.2, 0.3, true);
    const tireProfile = [
      new Vector3(rimR, -wheelW / 2, 0),
      new Vector3(r - 0.03, -wheelW / 2, 0),
      new Vector3(r - 0.007, -wheelW / 2 + 0.018, 0),
      new Vector3(r, -wheelW / 2 + 0.045, 0),
      new Vector3(r, wheelW / 2 - 0.045, 0),
      new Vector3(r - 0.007, wheelW / 2 - 0.018, 0),
      new Vector3(r - 0.03, wheelW / 2, 0),
      new Vector3(rimR, wheelW / 2, 0),
    ];
    let tireSrc = MeshBuilder.CreateLathe(`tire_${id}`, { shape: tireProfile, tessellation: 36, sideOrientation: Mesh.DOUBLESIDE }, scene);
    tireSrc.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    if (special === "monster") {
      // Chunky off-road tread: two staggered rows of chevron lugs.
      const lugs: Mesh[] = [tireSrc];
      const n = 22;
      for (let k = 0; k < n; k++) {
        for (const row of [-1, 1]) {
          const a = ((k + (row > 0 ? 0.5 : 0)) / n) * Math.PI * 2;
          const lug = MeshBuilder.CreateBox("lug", { width: wheelW * 0.44, height: 0.07, depth: 0.16 }, scene);
          lug.bakeTransformIntoVertices(
            Matrix.RotationY(row * 0.35).multiply(Matrix.Translation(row * wheelW * 0.23, r + 0.015, 0)).multiply(Matrix.RotationX(a)),
          );
          lugs.push(lug);
        }
      }
      tireSrc = Mesh.MergeMeshes(lugs, true, true)!;
      tireSrc.name = `tire_${id}`;
    }
    // Rim: barrel, lip and seven Y-spokes (a stem that splits in two).
    const rimParts: Mesh[] = [];
    const barrel = MeshBuilder.CreateCylinder("barrel", { diameter: rimR * 2, height: wheelW * 0.92, tessellation: 28, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE }, scene);
    barrel.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    rimParts.push(barrel);
    const lipRing = MeshBuilder.CreateTorus("lip", { diameter: rimR * 2, thickness: 0.016, tessellation: 28 }, scene);
    lipRing.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(wheelW * 0.44, 0, 0)));
    rimParts.push(lipRing);
    const faceX = wheelW * 0.38;
    const split = rimR * 0.45;
    for (let s = 0; s < 7; s++) {
      const a = (s / 7) * Math.PI * 2;
      const stem = MeshBuilder.CreateBox("stem", { width: 0.028, height: split - 0.05, depth: 0.04 }, scene);
      stem.bakeTransformIntoVertices(Matrix.Translation(faceX - 0.01, 0.05 + (split - 0.05) / 2, 0).multiply(Matrix.RotationX(a)));
      rimParts.push(stem);
      const len = rimR - split;
      for (const d of [-0.1, 0.1]) {
        const branch = MeshBuilder.CreateBox("branch", { width: 0.024, height: len, depth: 0.026 }, scene);
        branch.bakeTransformIntoVertices(Matrix.RotationX(d * 1.6).multiply(Matrix.Translation(faceX, split + len / 2 - 0.01, 0)).multiply(Matrix.RotationX(a + d * 0.5)));
        rimParts.push(branch);
      }
    }
    const hub = MeshBuilder.CreateCylinder("hub", { diameter: 0.12, height: 0.05, tessellation: 16 }, scene);
    hub.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX - 0.01, 0, 0)));
    rimParts.push(hub);
    const rimSrc = Mesh.MergeMeshes(rimParts, true, true)!;
    rimSrc.name = `rim_${id}`;
    const capSrc = MeshBuilder.CreateCylinder(`rimCap_${id}`, { diameter: 0.065, height: 0.012, tessellation: 16 }, scene);
    capSrc.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX + 0.02, 0, 0)));
    const discSrc = MeshBuilder.CreateCylinder(`disc_${id}`, { diameter: rimR * 1.72, height: 0.028, tessellation: 24 }, scene);
    discSrc.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    // The caliper does not spin: it hangs on the steering knuckle.
    const caliperSrc = MeshBuilder.CreateBox(`caliper_${id}`, { width: 0.07, height: 0.15, depth: 0.1 }, scene);
    const sources: [Mesh, PBRMaterial][] = [
      [tireSrc, tireMat],
      [rimSrc, rimMat],
      [capSrc, capMat],
      [discSrc, discMat],
      [caliperSrc, caliperMat],
    ];
    for (const [m, mat] of sources) {
      m.material = mat;
      m.isPickable = false;
      this.meshes.push(m);
    }
    for (let i = 0; i < 4; i++) {
      const out = i % 2 === 0 ? -1 : 1;
      const steerNode = new TransformNode(`wheelSteer_${id}_${i}`, scene);
      steerNode.parent = this.root;
      const spin = new TransformNode(`wheelSpin_${id}_${i}`, scene);
      spin.parent = steerNode;
      const inst = (src: Mesh) => {
        const m = i === 1 ? src : src.createInstance(`${src.name}_${i}`);
        m.isPickable = false;
        return m;
      };
      const tire = inst(tireSrc);
      tire.parent = spin;
      // Left wheels: the same rim turned around, face outwards.
      for (const src of [rimSrc, capSrc]) {
        const m = inst(src);
        m.parent = spin;
        if (out < 0) m.rotation.y = Math.PI;
      }
      const disc = inst(discSrc);
      disc.parent = spin;
      disc.position.x = out * wheelW * 0.08;
      const caliper = inst(caliperSrc);
      caliper.parent = steerNode;
      caliper.position.set(out * wheelW * 0.12, rimR * 0.6, i < 2 ? -rimR * 0.3 : rimR * 0.3);
      caliper.rotation.x = i < 2 ? -0.5 : 0.5;
      this.wheels.push(steerNode);
      this.wheelSpin.push(spin);
    }
  }

  /** Monster truck: ladder frame, axles, long-travel shocks, bumpers, roof lights, stacks. */
  private monsterParts(part: (m: Mesh, mat: PBRMaterial) => Mesh, m: { dark: PBRMaterial; chrome: PBRMaterial; accent: PBRMaterial; led: PBRMaterial }): void {
    const { def, scene, id } = this;
    const f = this.frame;
    const g = f.groundY;
    const r = def.wheelRadius;
    const zF = def.wheelbase * (1 - def.frontWeight);
    const zR = -def.wheelbase * def.frontWeight;
    const tube = (name: string, a: Vector3, b: Vector3, d: number, mat: PBRMaterial) => {
      const len = Vector3.Distance(a, b);
      const c = MeshBuilder.CreateCylinder(name, { diameter: d, height: len, tessellation: 10 }, scene);
      c.position = a.add(b).scale(0.5);
      const dir = b.subtract(a).normalize();
      const axis = Vector3.Cross(Vector3.Up(), dir);
      const ang = Math.acos(Math.max(-1, Math.min(1, dir.y)));
      if (axis.lengthSquared() > 1e-8) c.rotationQuaternion = Quaternion.RotationAxis(axis.normalize(), ang);
      return part(c, mat);
    };
    // Ladder frame under the body.
    for (const x of [-0.55, 0.55]) {
      const rail = MeshBuilder.CreateBox(`rail_${id}`, { width: 0.14, height: 0.22, depth: def.wheelbase + 1.5 }, scene);
      rail.position.set(x, g + 1.0, (zF + zR) / 2);
      part(rail, m.dark);
    }
    for (const z of [zF, zR]) {
      // Solid axle with a differential, and four shocks per axle.
      tube(`axle_${id}`, new Vector3(-def.track / 2 + def.wheelWidth / 2, g + r, z), new Vector3(def.track / 2 - def.wheelWidth / 2, g + r, z), 0.2, m.dark);
      const diffBall = MeshBuilder.CreateSphere(`diff_${id}`, { diameter: 0.46, segments: 10 }, scene);
      diffBall.position.set(0.2, g + r, z);
      part(diffBall, m.dark);
      for (const side of [-1, 1]) {
        for (const dz of [-0.22, 0.22]) {
          tube(`shock_${id}`, new Vector3(side * 0.62, g + 1.55, z + dz * 1.4), new Vector3(side * 0.8, g + r + 0.05, z + dz), 0.13, m.chrome);
          tube(`spring_${id}`, new Vector3(side * 0.64, g + 1.45, z + dz * 1.35), new Vector3(side * 0.74, g + 1.05, z + dz * 1.15), 0.2, m.accent);
        }
        // Trailing links from the frame to the axle.
        tube(`link_${id}`, new Vector3(side * 0.55, g + 0.95, z * 0.45), new Vector3(side * 0.6, g + r, z), 0.1, m.dark);
      }
    }
    // Tube bumpers front and back.
    for (const end of [1, -1] as const) {
      const z = f.zAt(end > 0 ? 1 : 0) + end * 0.12;
      tube(`bumper_${id}`, new Vector3(-1.0, g + 1.05, z), new Vector3(1.0, g + 1.05, z), 0.14, m.chrome);
      for (const x of [-0.55, 0.55]) tube(`bumperPost_${id}`, new Vector3(x, g + 1.0, z - end * 0.45), new Vector3(x, g + 1.05, z), 0.1, m.chrome);
    }
    // Roof light bar.
    const c = def.body.cabin;
    const roofZ = f.zAt((c.roofStart + c.roofEnd) / 2 + 0.04);
    const barW = f.edgeX(c.roofEnd) * c.width * 1.7;
    const bar = MeshBuilder.CreateBox(`lightBar_${id}`, { width: barW, height: 0.1, depth: 0.14 }, scene);
    bar.position.set(0, g + c.roofHeight + 0.09, roofZ);
    part(bar, m.dark);
    for (let k = 0; k < 4; k++) {
      const lamp = MeshBuilder.CreateCylinder(`lamp_${id}`, { diameter: 0.13, height: 0.05, tessellation: 14 }, scene);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set((k - 1.5) * barW * 0.24, g + c.roofHeight + 0.09, roofZ + 0.08);
      part(lamp, m.led);
    }
    // Exhaust stacks behind the cab and a roll hoop over the bed.
    const zBack = f.zAt(c.start) - 0.15;
    for (const x of [-0.85, 0.85]) {
      tube(`stack_${id}`, new Vector3(x, g + 1.9, zBack), new Vector3(x, g + 3.0, zBack), 0.14, m.chrome);
      tube(`hoopPost_${id}`, new Vector3(x * 1.2, g + 2.0, f.zAt(0.12)), new Vector3(x * 1.05, g + 2.55, f.zAt(0.18)), 0.09, m.accent);
    }
    tube(`hoop_${id}`, new Vector3(-0.9, g + 2.55, f.zAt(0.18)), new Vector3(0.9, g + 2.55, f.zAt(0.18)), 0.09, m.accent);
  }

  /** Shark: dorsal and tail fins, pectoral fins, cartoon eyes, a toothy grin and gills. */
  private sharkParts(part: (m: Mesh, mat: PBRMaterial) => Mesh, m: { dark: PBRMaterial; led: PBRMaterial }): void {
    const { scene, id } = this;
    const f = this.frame;
    const g = f.groundY;
    const skin = this.skinMat;
    const white = pbr(scene, `teeth_${id}`, new Color3(0.95, 0.95, 0.92), 0, 0.3, true);
    const black = pbr(scene, `pupil_${id}`, new Color3(0.005, 0.005, 0.006), 0.1, 0.08, true);
    const mouth = pbr(scene, `mouth_${id}`, new Color3(0.35, 0.03, 0.05), 0, 0.6);
    // Dorsal fin behind the canopy.
    const td = 0.36;
    const dorsal = finMesh(scene, `dorsal_${id}`, [[0.5, -0.05], [0.42, 0.12], [0.05, 0.55], [-0.38, 0.78], [-0.3, 0.5], [-0.32, 0.2], [-0.4, -0.05]], 0.09);
    dorsal.position.set(0, g + f.top(td) - 0.03, f.zAt(td));
    part(dorsal, skin);
    // Tail: a crescent, bigger upper lobe.
    const rearH = (f.bottom(0) + f.top(0)) / 2;
    const tz = f.zAt(0) + 0.18;
    const upper = finMesh(scene, `tailUp_${id}`, [[0.25, -0.02], [0.1, 0.2], [-0.25, 0.55], [-0.58, 0.9], [-0.42, 0.5], [-0.3, 0.18], [-0.15, 0.0]], 0.08);
    upper.position.set(0, g + rearH, tz);
    part(upper, skin);
    const lower = finMesh(scene, `tailLow_${id}`, [[0.2, 0.02], [-0.12, 0.0], [-0.36, -0.2], [-0.2, -0.1], [0.05, -0.08]], 0.07);
    lower.position.set(0, g + rearH, tz);
    part(lower, skin);
    for (const side of [1, -1] as const) {
      // Pectoral fin behind the front wheel, swept back and tilted down.
      const tp = 0.6;
      const sp = f.surface(tp, 5.6);
      const pec = finMesh(scene, `pectoral_${id}`, [[0.25, 0], [0.12, -0.05], [-0.3, -0.42], [-0.18, -0.18], [-0.12, 0]], 0.06);
      pec.position.set(side * (Math.abs(sp.x) - 0.02), sp.y, sp.z);
      pec.rotation.z = side * 1.3;
      part(pec, skin);
      // Big cartoon eye on the nose.
      const te = 0.875;
      const ep = f.surface(te, 9.2);
      const eye = MeshBuilder.CreateSphere(`eye_${id}`, { diameter: 0.17, segments: 12 }, scene);
      eye.position.set(side * (Math.abs(ep.x) - 0.02), ep.y, ep.z);
      part(eye, white);
      const pupil = MeshBuilder.CreateSphere(`pupilB_${id}`, { diameter: 0.095, segments: 10 }, scene);
      pupil.position.set(side * (Math.abs(ep.x) + 0.055), ep.y + 0.01, ep.z + 0.02);
      part(pupil, black);
      const glint = MeshBuilder.CreateSphere(`glint_${id}`, { diameter: 0.03, segments: 6 }, scene);
      glint.position.set(side * (Math.abs(ep.x) + 0.1), ep.y + 0.035, ep.z + 0.04);
      part(glint, m.led);
      // Gill slits.
      for (let k = 0; k < 4; k++) {
        const tg = 0.665 + k * 0.022;
        const gp = f.surface(tg, 7.2);
        const gill = MeshBuilder.CreateBox(`gill_${id}`, { width: 0.012, height: 0.2 - k * 0.015, depth: 0.025 }, scene);
        gill.position.set(side * (Math.abs(gp.x) + 0.004), gp.y, gp.z);
        gill.rotation.x = -0.25;
        part(gill, m.dark);
      }
    }
    // The grin: a dark red mouth under the nose with two rows of teeth.
    const mt = 0.975;
    const mh = f.bottom(mt) + 0.11;
    const mz = endFaceZ(f, mh, 1) - 0.05;
    const mw = f.halfWidth(mt) * 1.55;
    const lip = MeshBuilder.CreateBox(`mouth_${id}`, { width: mw, height: 0.11, depth: 0.12 }, scene);
    lip.position.set(0, g + mh, mz);
    part(lip, mouth);
    const nTeeth = 9;
    for (let k = 0; k < nTeeth; k++) {
      const x = (k / (nTeeth - 1) - 0.5) * mw * 0.92;
      const curve = (x / mw) ** 2 * 0.1;
      for (const row of [1, -1]) {
        const tooth = MeshBuilder.CreateCylinder(`tooth_${id}`, { diameterTop: 0, diameterBottom: 0.045, height: 0.055, tessellation: 4 }, scene);
        if (row > 0) tooth.rotation.x = Math.PI; // upper row points down
        tooth.position.set(x, g + mh + row * 0.03 + curve, mz + 0.062);
        part(tooth, white);
      }
    }
  }

  private paintSkin(): void {
    this.skinMat.albedoColor = Color3.FromHexString(this.paintHex).toLinearSpace();
  }

  /** Replay: wheels and lights from recorded values instead of a live vehicle. */
  applyPose(steer: number, wheelHeights: number[], spins: number[], braking: boolean): void {
    for (let i = 0; i < 4; i++) {
      const node = this.wheels[i];
      node.position.y = wheelHeights[i];
      node.rotation.y = i < 2 ? steer : 0;
      this.wheelSpin[i].rotation.x = spins[i];
    }
    if (braking !== this.braking) {
      this.braking = braking;
      this.tailMat.emissiveIntensity = braking ? 2.6 : 0.7;
    }
  }

  private originalBody: Float32Array | null = null;

  /**
   * Dents the body around a point (car-local coordinates). strength 0..1.
   * Each vertex can be pushed in by at most 12 cm in total.
   */
  damage(localPoint: Vector3, strength: number): void {
    const body = this.body;
    const pos = body.getVerticesData(VertexBuffer.PositionKind);
    const nrm = body.getVerticesData(VertexBuffer.NormalKind);
    const idx = body.getIndices();
    if (!pos || !nrm || !idx) return;
    if (!this.originalBody) this.originalBody = new Float32Array(pos);
    const orig = this.originalBody;
    const r = 0.45 + 0.35 * strength;
    const depth = 0.05 * strength;
    let changed = false;
    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - localPoint.x;
      const dy = pos[i + 1] - localPoint.y;
      const dz = pos[i + 2] - localPoint.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d >= r) continue;
      const k = (1 - d / r) ** 2 * depth * (0.7 + 0.6 * Math.abs(Math.sin(i * 12.9898)));
      let x = pos[i] - nrm[i] * k;
      let y = pos[i + 1] - nrm[i + 1] * k * 0.6;
      let z = pos[i + 2] - nrm[i + 2] * k;
      const ox = x - orig[i];
      const oy = y - orig[i + 1];
      const oz = z - orig[i + 2];
      const off = Math.sqrt(ox * ox + oy * oy + oz * oz);
      if (off > 0.12) {
        x = orig[i] + (ox / off) * 0.12;
        y = orig[i + 1] + (oy / off) * 0.12;
        z = orig[i + 2] + (oz / off) * 0.12;
      }
      pos[i] = x;
      pos[i + 1] = y;
      pos[i + 2] = z;
      changed = true;
    }
    if (!changed) return;
    body.setVerticesData(VertexBuffer.PositionKind, pos, true);
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    body.setVerticesData(VertexBuffer.NormalKind, normals, true);
  }

  /** Restores the undamaged body. */
  repair(): void {
    if (!this.originalBody) return;
    this.body.setVerticesData(VertexBuffer.PositionKind, this.originalBody, true);
    const normals: number[] = [];
    VertexData.ComputeNormals(this.originalBody, this.body.getIndices()!, normals);
    this.body.setVerticesData(VertexBuffer.NormalKind, normals, true);
    this.originalBody = null;
  }

  /** (Re)paints the body and cabin textures. */
  private applyLivery(): void {
    const old = this.paintMat.albedoTexture;
    this.paintMat.albedoTexture = liveryTexture(this.scene, this.frame, this.def, {
      paint: this.paintHex,
      accent: this.def.colors.accent,
      number: this.number,
      seed: this.number,
    });
    old?.dispose();
  }

  /** Moves wheels with the suspension and updates lights. Call every frame. */
  sync(vehicle: Vehicle, dt: number): void {
    for (let i = 0; i < 4; i++) {
      const w = vehicle.wheels[i];
      const node = this.wheels[i];
      node.position.set(w.mountLocal.x, w.mountLocal.y - w.hubOffset, w.mountLocal.z);
      node.rotation.y = w.steerAngle;
      this.spinAngle[i] = (this.spinAngle[i] + (w.rollSpeed / this.def.wheelRadius) * dt) % (Math.PI * 2);
      this.wheelSpin[i].rotation.x = this.spinAngle[i];
    }
    const braking = vehicle.appliedBrake > 0.05 && vehicle.gear > 0;
    if (braking !== this.braking) {
      this.braking = braking;
      this.tailMat.emissiveIntensity = braking ? 2.6 : 0.7;
    }
  }

  setPaint(hex: string): void {
    if (hex === this.paintHex) return;
    this.paintHex = hex;
    this.applyLivery();
    this.paintSkin();
    const old = this.cabinMat.albedoTexture;
    this.cabinMat.albedoTexture = cabinTexture(this.scene, this.def, this.cabinVRight, hex, this.def.colors.accent);
    old?.dispose();
  }

  dispose(): void {
    // Materials are this car's own, but some of their textures are shared by
    // every car in the scene: dispose materials without their textures, then
    // only the textures made for this car.
    const mats = new Set(this.meshes.map((m) => m.material).filter((m) => m));
    const textures = [this.paintMat.albedoTexture, this.cabinMat.albedoTexture, ...this.ownTextures];
    this.root.dispose(false, false);
    for (const m of mats) m!.dispose(false, false);
    for (const t of textures) t?.dispose();
  }
}
