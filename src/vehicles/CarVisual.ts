import { BaseTexture, Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Scene, Texture, TransformNode, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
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
    const dark = pbr(scene, `trim_${id}`, new Color3(0.018, 0.018, 0.02), 0.1, 0.55);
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

    // ---- Body and glass house
    this.body = add(buildBodyMesh(scene, f, `body_${id}`), this.paintMat);
    const cabin = buildCabinMesh(scene, f, `cabin_${id}`);
    this.cabinVRight = cabin.vRight;
    this.cabinMat.albedoTexture = cabinTexture(scene, def, cabin.vRight, this.paintHex, def.colors.accent);
    add(cabin.mesh, this.cabinMat);

    // ---- Lights (follow the body surface) and the rear light bar
    for (const side of [1, -1] as const) {
      add(buildSurfacePatch(scene, f, `headlight_${id}`, 0.925, 0.993, 8.25, 11.3, side, 0.005), head);
      add(buildSurfacePatch(scene, f, `taillight_${id}`, 0.008, 0.075, 7.7, 10.7, side, 0.005), tail);
      if (b.hoodVents) add(buildSurfacePatch(scene, f, `vent_${id}`, b.cabin.end + 0.05, b.cabin.end + 0.13, 12.3, 13.5, side, 0.004, 4, 3), vent);
    }
    const rearTopH = f.top(0) - 0.07;
    const rz = endFaceZ(f, rearTopH, -1);
    const bar = MeshBuilder.CreateBox(`lightbar_${id}`, { width: f.halfWidth(0.02) * 1.2, height: 0.035, depth: 0.02 }, scene);
    bar.position.set(0, f.groundY + rearTopH, rz - 0.004);
    add(bar, tail);

    // ---- Front face: intake, grille, plate, splitter
    const fb = f.bottom(1);
    const fz = (h: number) => endFaceZ(f, h, 1);
    const frontW = f.halfWidth(0.99) * 2;
    const intakeH = fb + 0.1;
    const intake = MeshBuilder.CreateBox(`intake_${id}`, { width: frontW * 0.78, height: 0.13, depth: 0.03 }, scene);
    intake.position.set(0, f.groundY + intakeH, fz(intakeH) - 0.006);
    add(intake, grille);
    const upperH = f.top(1) - 0.06;
    if (upperH - intakeH > 0.14) {
      const upper = MeshBuilder.CreateBox(`grilleUp_${id}`, { width: frontW * 0.36, height: 0.06, depth: 0.03 }, scene);
      upper.position.set(0, f.groundY + upperH, fz(upperH) - 0.006);
      add(upper, grille);
    }
    const plateF = MeshBuilder.CreateBox(`plateF_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateF.position.set(0, f.groundY + intakeH + 0.005, fz(intakeH) + 0.012);
    add(plateF, plate);
    const splitter = MeshBuilder.CreateBox(`splitter_${id}`, { width: frontW * 0.96, height: 0.025, depth: 0.16 }, scene);
    splitter.position.set(0, f.groundY + fb + 0.012, fz(fb + 0.03) - 0.02);
    add(splitter, dark);

    // ---- Rear face: plate, diffuser, exhausts
    const rb = f.bottom(0);
    const plateH = rb + (f.top(0) - rb) * 0.45;
    const plateR = MeshBuilder.CreateBox(`plateR_${id}`, { width: 0.46, height: 0.1, depth: 0.012 }, scene);
    plateR.position.set(0, f.groundY + plateH, endFaceZ(f, plateH, -1) - 0.012);
    plateR.rotation.y = Math.PI;
    add(plateR, plate);
    const rearW = f.halfWidth(0.01) * 2;
    const diff = MeshBuilder.CreateBox(`diffuser_${id}`, { width: rearW * 0.86, height: 0.08, depth: 0.22 }, scene);
    diff.position.set(0, f.groundY + rb + 0.02, endFaceZ(f, rb + 0.04, -1) + 0.07);
    add(diff, dark);
    for (let k = -2; k <= 2; k++) {
      const fin = MeshBuilder.CreateBox(`fin_${id}`, { width: 0.012, height: 0.09, depth: 0.24 }, scene);
      fin.position.set(k * rearW * 0.12, f.groundY + rb - 0.005, diff.position.z - 0.02);
      add(fin, dark);
    }
    const pipes = b.exhausts;
    for (let k = 0; k < pipes; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      const inner = pipes === 4 && k >= 2;
      const x = side * rearW * (inner ? 0.27 : 0.36);
      const pipe = MeshBuilder.CreateCylinder(`exhaust_${id}`, { diameter: 0.085, height: 0.14, tessellation: 16 }, scene);
      pipe.rotation.x = Math.PI / 2;
      const h = rb + 0.06;
      pipe.position.set(x, f.groundY + h, endFaceZ(f, h, -1) - 0.02);
      add(pipe, chrome);
      const hole = MeshBuilder.CreateDisc(`exhaustIn_${id}`, { radius: 0.034, tessellation: 14 }, scene);
      hole.position.set(x, f.groundY + h, pipe.position.z - 0.071);
      add(hole, dark);
    }

    // ---- Sides: skirts and mirrors
    const archHalf = f.archR / f.length;
    const skirtT0 = f.tRear + archHalf;
    const skirtT1 = f.tFront - archHalf;
    for (const side of [1, -1]) {
      const zs0 = f.zAt(skirtT0);
      const zs1 = f.zAt(skirtT1);
      const tm = (skirtT0 + skirtT1) / 2;
      const skirt = MeshBuilder.CreateBox(`skirt_${id}`, { width: 0.05, height: 0.06, depth: zs1 - zs0 }, scene);
      skirt.position.set(side * f.halfWidth(tm) * 0.985, f.groundY + b.rideHeight + 0.025, (zs0 + zs1) / 2);
      add(skirt, dark);
      const mt = b.cabin.end - 0.05;
      const mx = f.edgeX(mt) * b.cabin.width;
      const mh = f.topAt(mt, b.cabin.width);
      const head = MeshBuilder.CreateSphere(`mirror_${id}`, { segments: 10, diameterX: 0.12, diameterY: 0.085, diameterZ: 0.17 }, scene);
      head.position.set(side * (mx + 0.16), f.groundY + mh + 0.11, f.zAt(mt) - 0.02);
      add(head, this.paintMat);
      const stalk = MeshBuilder.CreateBox(`mirrorStalk_${id}`, { width: 0.14, height: 0.025, depth: 0.05 }, scene);
      stalk.position.set(side * (mx + 0.08), f.groundY + mh + 0.07, f.zAt(mt) - 0.02);
      stalk.rotation.z = side * 0.45;
      add(stalk, dark);
    }

    // ---- Aero
    if (b.wing === "gt") {
      const wt = 0.045;
      const wh = f.top(wt) + 0.3;
      const span = b.width * 0.86;
      const wing = MeshBuilder.CreateBox(`wing_${id}`, { width: span, height: 0.03, depth: 0.3 }, scene);
      wing.position.set(0, f.groundY + wh, f.zAt(wt) - 0.03);
      wing.rotation.x = -0.1;
      add(wing, accent);
      for (const side of [1, -1]) {
        const plateEnd = MeshBuilder.CreateBox(`wingEnd_${id}`, { width: 0.012, height: 0.16, depth: 0.36 }, scene);
        plateEnd.position.set((side * span) / 2, f.groundY + wh - 0.03, wing.position.z);
        add(plateEnd, accent);
        const post = MeshBuilder.CreateBox(`wingPost_${id}`, { width: 0.025, height: 0.3, depth: 0.1 }, scene);
        post.position.set(side * span * 0.28, f.groundY + wh - 0.15, f.zAt(wt) + 0.02);
        add(post, dark);
      }
    } else if (b.wing === "ducktail") {
      const wt = 0.02;
      const lip = MeshBuilder.CreateBox(`ducktail_${id}`, { width: f.edgeX(wt) * 2 * 0.98, height: 0.025, depth: 0.16 }, scene);
      lip.position.set(0, f.groundY + f.top(wt) + 0.02, f.zAt(wt) - 0.02);
      lip.rotation.x = -0.28;
      add(lip, this.paintMat);
    } else if (b.wing === "roof") {
      const c = b.cabin;
      const xr = f.edgeX(c.roofStart) * c.width * 0.74;
      const roofWing = MeshBuilder.CreateBox(`roofWing_${id}`, { width: xr * 2 + 0.08, height: 0.03, depth: 0.3 }, scene);
      roofWing.position.set(0, f.groundY + c.roofHeight + 0.01, f.zAt(c.roofStart) - 0.12);
      roofWing.rotation.x = -0.12;
      add(roofWing, accent);
    }

    // ---- Wheels
    const r = def.wheelRadius;
    const rimR = r * 0.7;
    const wheelW = def.wheelWidth;
    const tireMat = pbr(scene, `tire_${id}`, new Color3(0.03, 0.03, 0.032), 0, 0.88);
    const rimMat = pbr(scene, `rim_${id}`, def.colors.rim, 0.95, 0.24);
    const discMat = pbr(scene, `disc_${id}`, new Color3(0.42, 0.42, 0.43), 1, 0.42);
    const caliperMat = pbr(scene, `caliper_${id}`, def.colors.caliper, 0.2, 0.3, true);
    const tireProfile = [
      new Vector3(rimR, -wheelW / 2, 0),
      new Vector3(r - 0.035, -wheelW / 2, 0),
      new Vector3(r - 0.008, -wheelW / 2 + 0.02, 0),
      new Vector3(r, -wheelW / 2 + 0.05, 0),
      new Vector3(r, wheelW / 2 - 0.05, 0),
      new Vector3(r - 0.008, wheelW / 2 - 0.02, 0),
      new Vector3(r - 0.035, wheelW / 2, 0),
      new Vector3(rimR, wheelW / 2, 0),
    ];
    for (let i = 0; i < 4; i++) {
      const left = i % 2 === 0;
      const out = left ? -1 : 1;
      const steerNode = new TransformNode(`wheelSteer_${id}_${i}`, scene);
      steerNode.parent = this.root;
      const spin = new TransformNode(`wheelSpin_${id}_${i}`, scene);
      spin.parent = steerNode;

      const tire = MeshBuilder.CreateLathe(`tire_${id}`, { shape: tireProfile, tessellation: 36, sideOrientation: Mesh.DOUBLESIDE }, scene);
      tire.rotation.z = Math.PI / 2;
      add(tire, tireMat, spin);

      // Rim: barrel + five double spokes + hub, merged into one mesh.
      const parts: Mesh[] = [];
      const barrel = MeshBuilder.CreateCylinder("barrel", { diameter: rimR * 2, height: wheelW * 0.92, tessellation: 28, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE }, scene);
      barrel.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
      parts.push(barrel);
      const lipRing = MeshBuilder.CreateTorus("lip", { diameter: rimR * 2, thickness: 0.018, tessellation: 28 }, scene);
      lipRing.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(out * wheelW * 0.44, 0, 0)));
      parts.push(lipRing);
      const faceX = out * wheelW * 0.36;
      const spokeLen = rimR - 0.05;
      for (let s = 0; s < 5; s++) {
        for (const d of [-0.12, 0.12]) {
          const spoke = MeshBuilder.CreateBox("spoke", { width: 0.03, height: spokeLen, depth: 0.032 }, scene);
          const a = (s / 5) * Math.PI * 2 + d;
          spoke.bakeTransformIntoVertices(Matrix.Translation(faceX, 0.05 + spokeLen / 2, 0).multiply(Matrix.RotationX(a)));
          parts.push(spoke);
        }
      }
      const hub = MeshBuilder.CreateCylinder("hub", { diameter: 0.13, height: 0.05, tessellation: 16 }, scene);
      hub.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2).multiply(Matrix.Translation(faceX, 0, 0)));
      parts.push(hub);
      const rim = Mesh.MergeMeshes(parts, true, true)!;
      rim.name = `rim_${id}`;
      add(rim, rimMat, spin);

      const disc = MeshBuilder.CreateCylinder(`disc_${id}`, { diameter: rimR * 1.7, height: 0.028, tessellation: 24 }, scene);
      disc.rotation.z = Math.PI / 2;
      disc.position.x = out * wheelW * 0.08;
      add(disc, discMat, spin);
      // The caliper does not spin: it hangs on the steering knuckle.
      const caliper = MeshBuilder.CreateBox(`caliper_${id}`, { width: 0.07, height: 0.13, depth: 0.09 }, scene);
      caliper.position.set(out * wheelW * 0.12, rimR * 0.58, i < 2 ? -rimR * 0.3 : rimR * 0.3);
      caliper.rotation.x = i < 2 ? -0.5 : 0.5;
      add(caliper, caliperMat, steerNode);

      this.wheels.push(steerNode);
      this.wheelSpin.push(spin);
    }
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
