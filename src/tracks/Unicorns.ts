import { Color3, Material, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { QualityPreset } from "../graphics/Quality";
import { lookRotation } from "../core/MathUtil";
import { mulberry32 } from "../core/Noise";
import { RAINBOW, cloudMaterial, cloudPuff, rainbowArch, rainbowMaterial, rainbowTexture } from "./SkyTrack";

/**
 * Unicorns: the scenery round the sky road. Cloud islands floating at the
 * road's height, a giant rainbow the road passes under twice, and winged
 * unicorns galloping through the air: some fly beside the road (the cars
 * catch them up and pass them), others circle far out in the sunset.
 */

interface Unicorn {
  root: TransformNode;
  front: TransformNode;
  back: TransformNode;
  wingL: TransformNode;
  wingR: TransformNode;
  phase: number;
  /** Beside the road: distance along it (m), speed (m/s), side offset and height. Circling: angle, radius, height. */
  mode: "road" | "circle";
  d: number;
  speed: number;
  lat: number;
  height: number;
}

const v3 = (s: { x: number; y: number; z: number }) => new Vector3(s.x, s.y, s.z);
const hex = (h: string) => Color3.FromHexString(h).toLinearSpace();

export class Unicorns {
  readonly animatedMaterials: Material[] = [];
  readonly casters: Mesh[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly mats: Material[] = [];
  private readonly unicorns: Unicorn[] = [];
  private readonly centre: Vector3;
  private time = 0;

  constructor(
    readonly scene: Scene,
    readonly def: TrackDef,
    private readonly spline: TrackSpline,
    quality: QualityPreset,
  ) {
    const S = spline.samples;
    const rnd = mulberry32(777);
    this.centre = S.reduce((a, s) => a.addInPlace(v3(s.pos)), new Vector3()).scale(1 / S.length);
    const roadY = this.centre.y;

    // ---- Cloud islands round the road, none closer than 45 m to it.
    const cloudMat = cloudMaterial(scene, "skyIslandCloud");
    this.mats.push(cloudMat);
    const puffs: Matrix[] = [];
    const cluster = (c: Vector3, size: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const r = size * (0.45 + rnd() * 0.55);
        const off = new Vector3((rnd() - 0.5) * size * 2.2, (rnd() - 0.3) * size * 0.5, (rnd() - 0.5) * size * 2.2);
        puffs.push(Matrix.Compose(new Vector3(r * 1.3, r, r * 1.2), Quaternion.RotationAxis(Vector3.Up(), rnd() * 6.28), c.add(off)));
      }
    };
    const islands = quality.tier === "low" ? 22 : 38;
    for (let tries = 0, made = 0; made < islands && tries < 600; tries++) {
      const x = this.centre.x + (rnd() - 0.5) * 1300;
      const z = this.centre.z + (rnd() - 0.5) * 1300;
      const size = 7 + rnd() * 14;
      if (spline.distanceToCenter(x, z, 80).d < 45 + size * 1.6) continue;
      cluster(new Vector3(x, roadY - 70 + rnd() * 110, z), size, 5 + Math.floor(rnd() * 4));
      made++;
    }

    // ---- The giant rainbow over the whole track, its feet in the clouds far below.
    const sunAz = 250 * (Math.PI / 180);
    const normal = new Vector3(Math.sin(sunAz), 0, Math.cos(sunAz));
    const along = Vector3.Cross(Vector3.Up(), normal);
    const R = 620;
    const base = this.centre.add(new Vector3(0, -260, 0));
    const tex = rainbowTexture(scene, "skyRainbowTex");
    const rmat = rainbowMaterial(scene, "skyRainbow", tex, 0.82);
    rmat.fogEnabled = false;
    this.mats.push(rmat);
    const arch = rainbowArch(scene, "skyRainbow", R, R + 44, rmat, 96);
    arch.position = base;
    arch.rotationQuaternion = lookRotation(normal);
    this.meshes.push(arch);
    for (const side of [-1, 1]) cluster(base.add(along.scale(side * (R + 22))).add(new Vector3(0, 10, 0)), 46, 9);

    const puff = cloudPuff(scene, "skyIslands");
    puff.material = cloudMat;
    puff.thinInstanceAdd(puffs);
    puff.alwaysSelectAsActiveMesh = true;
    puff.isPickable = false;
    this.meshes.push(puff);

    // ---- The unicorns.
    const skin = new PBRMaterial("unicornSkin", scene);
    skin.albedoColor = Color3.White();
    skin.emissiveColor = new Color3(0.22, 0.14, 0.2);
    skin.metallic = 0;
    skin.roughness = 0.55;
    this.mats.push(skin);
    const L = spline.length;
    const escorts: [number, number, number, number][] = [
      // distance, speed (m/s), side offset, height
      [spline.startDist + 60, 33, 1, 3],
      [spline.startDist + 140, 38, -1, 5],
      [L * 0.45, 36, 1, 6],
      [L * 0.7, 42, -1, 3.5],
    ];
    if (quality.tier !== "low") escorts.push([L * 0.88, 30, 1, 7]);
    escorts.forEach(([d, speed, side, h], i) => {
      const u = this.build(skin, i);
      Object.assign(u, { mode: "road", d, speed, lat: side * (def.width / 2 + def.runoff + 5 + i), height: h });
      this.unicorns.push(u);
    });
    for (let i = 0; i < (quality.tier === "low" ? 2 : 3); i++) {
      const u = this.build(skin, 10 + i);
      Object.assign(u, { mode: "circle", d: i * 2.1, speed: (i % 2 ? -1 : 1) * (28 + i * 4), lat: 470 + i * 70, height: roadY + 45 + i * 28 });
      this.unicorns.push(u);
    }
  }

  /** A unicorn with wings: white, a rainbow mane and tail, a golden horn and hooves. Faces +z, hooves at y = 0. */
  private build(mat: PBRMaterial, i: number): Unicorn {
    const scene = this.scene;
    const white = hex("#fbf7ff");
    const pink = hex("#ffc4e1");
    const gold = hex("#ffcf3f");
    const dark = hex("#2a1838");
    const paint = (m: Mesh, c: Color3) => {
      const n = m.getTotalVertices();
      const rgba = new Float32Array(n * 4);
      for (let k = 0; k < n; k++) rgba.set([c.r, c.g, c.b, 1], k * 4);
      m.setVerticesData(VertexBuffer.ColorKind, rgba);
      return m;
    };
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: Color3, rx = 0) => {
      const m = MeshBuilder.CreateBox("u", { width: w, height: h, depth: d }, scene);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      return paint(m, c);
    };
    const merged = (name: string, parts: Mesh[], parent: TransformNode) => {
      const m = Mesh.MergeMeshes(parts, true, true)!;
      m.name = `${name}${i}`;
      m.material = mat;
      m.parent = parent;
      m.isPickable = false;
      this.meshes.push(m);
      return m;
    };
    const node = (name: string, parent: TransformNode, x: number, y: number, z: number) => {
      const n = new TransformNode(`${name}${i}`, scene);
      n.parent = parent;
      n.position.set(x, y, z);
      return n;
    };

    const root = new TransformNode(`unicorn${i}`, scene);
    root.rotationQuaternion = new Quaternion();
    root.scaling.setAll(2.3);
    const torso = MeshBuilder.CreateSphere("u", { diameter: 1, segments: 10 }, scene);
    torso.scaling.set(0.85, 0.8, 1.75);
    torso.position.set(0, 1.5, 0);
    const horn = MeshBuilder.CreateCylinder("u", { diameterTop: 0, diameterBottom: 0.11, height: 0.6, tessellation: 8 }, scene);
    horn.position.set(0, 3.0, 1.22);
    horn.rotation.x = 0.6;
    const body: Mesh[] = [
      paint(torso, white),
      box(0.42, 0.95, 0.44, 0, 2.05, 0.8, white, 0.5),
      box(0.4, 0.42, 0.75, 0, 2.55, 1.18, white, 0.35),
      box(0.36, 0.3, 0.26, 0, 2.36, 1.52, pink, 0.35),
      box(0.05, 0.09, 0.09, 0.21, 2.64, 1.24, dark),
      box(0.05, 0.09, 0.09, -0.21, 2.64, 1.24, dark),
      box(0.08, 0.2, 0.08, 0.12, 2.84, 0.96, white),
      box(0.08, 0.2, 0.08, -0.12, 2.84, 0.96, white),
      paint(horn, gold),
    ];
    // Rainbow mane down the neck, rainbow tail behind.
    for (let k = 0; k < 6; k++) {
      const f = k / 5;
      body.push(box(0.15, 0.3, 0.22, 0, 2.8 - f * 0.85, 0.98 - f * 0.55, hex(RAINBOW[k]), 0.5));
      body.push(box(0.17, 0.22, 0.2, 0, 1.72 - k * 0.13, -0.92 - k * 0.15, hex(RAINBOW[k]), -0.6));
    }
    merged("unicornBody", body, root);
    // Legs in pairs (a rocking gallop), hooves gold.
    const pair = (z: number) => {
      const n = node("unicornLegs", root, 0, 1.25, z);
      const parts: Mesh[] = [];
      for (const x of [-0.22, 0.22]) parts.push(box(0.17, 1.1, 0.19, x, -0.55, 0, white), box(0.19, 0.15, 0.22, x, -1.14, 0, gold));
      merged("unicornLegs", parts, n);
      return n;
    };
    const front = pair(0.58);
    const back = pair(-0.58);
    // Wings at the shoulders, feather tips pink and lilac.
    const wing = (side: number) => {
      const n = node("unicornWing", root, side * 0.36, 1.92, 0.3);
      merged(
        "unicornWing",
        [
          box(1.5, 0.06, 0.62, side * 0.75, 0, 0, white),
          box(0.6, 0.07, 0.55, side * 1.55, 0, -0.08, pink),
          box(0.5, 0.07, 0.3, side * 1.2, 0, -0.38, hex("#d9b8ff")),
        ],
        n,
      );
      return n;
    };
    const wingL = wing(-1);
    const wingR = wing(1);
    return { root, front, back, wingL, wingR, phase: i * 1.7, mode: "road", d: 0, speed: 0, lat: 0, height: 0 };
  }

  update(dt: number, _camera: Vector3): void {
    this.time += dt;
    const t = this.time;
    const sp = this.spline;
    const L = sp.length;
    const n = sp.count;
    const dir = new Vector3();
    for (const u of this.unicorns) {
      const g = t * 8 + u.phase;
      const bob = Math.abs(Math.sin(g)) * 0.35;
      if (u.mode === "road") {
        u.d = (u.d + u.speed * dt) % L;
        const f = (u.d / L) * n;
        const k0 = Math.floor(f) % n;
        const a = sp.samples[k0];
        const b = sp.samples[(k0 + 1) % n];
        const w = f - Math.floor(f);
        const pos = Vector3.Lerp(v3(a.pos), v3(b.pos), w);
        const right = new Vector3(a.right.x, 0, a.right.z).normalize();
        u.root.position.copyFrom(pos.addInPlace(right.scaleInPlace(u.lat)));
        u.root.position.y += u.height + Math.sin(t * 0.7 + u.phase) * 1.5 + bob;
        dir.set(a.tangent.x, a.tangent.y * 0.5, a.tangent.z);
      } else {
        u.d += (u.speed / u.lat) * dt;
        const c = this.centre;
        u.root.position.set(c.x + Math.cos(u.d) * u.lat, u.height + Math.sin(t * 0.4 + u.phase) * 12 + bob, c.z + Math.sin(u.d) * u.lat);
        const s = Math.sign(u.speed);
        dir.set(-Math.sin(u.d) * s, Math.cos(t * 0.4 + u.phase) * 0.15, Math.cos(u.d) * s);
      }
      u.root.rotationQuaternion!.copyFrom(lookRotation(dir));
      u.front.rotation.x = Math.sin(g) * 0.75;
      u.back.rotation.x = Math.sin(g + 2.4) * 0.75;
      const flap = 0.3 + 0.7 * Math.sin(t * 5 + u.phase);
      u.wingR.rotation.z = flap;
      u.wingL.rotation.z = -flap;
    }
  }

  dispose(): void {
    for (const u of this.unicorns) u.root.dispose(false, false);
    for (const m of this.meshes) m.dispose(false, false);
    for (const m of this.mats) m.dispose(false, true);
  }
}
