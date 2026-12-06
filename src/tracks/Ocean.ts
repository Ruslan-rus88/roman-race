import { Color3, Color4, Constants, DynamicTexture, Material, Matrix, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Scene, ShaderMaterial, StandardMaterial, Texture, Vector3, VertexData } from "@babylonjs/core";
import { mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import type { BuiltTerrain } from "./Terrain";
import type { QualityPreset } from "../graphics/Quality";
import { createWaterSurface } from "../graphics/Underwater";
import { FISH_KINDS, buildCoral, buildFish, buildJellyfish, buildKelp, buildShark } from "./SeaLife";

/** The tube's radius is this much more than the barrier line (room for the start arch and gantries). */
export const TUBE_EXTRA = 7.5;
/** Height of the tube's axis above the road (m) */
export const TUBE_CENTRE = 2;

/** A crack in the tube's roof that leaks now and then (see OceanLeaks). */
export interface LeakSite {
  /** Spline sample and lateral offset (m) of the spot under the crack */
  k: number;
  lat: number;
  /** Road point under the crack and the crack in the roof */
  ground: Vector3;
  hole: Vector3;
  right: Vector3;
  up: Vector3;
  fwd: Vector3;
}

/** Something swimming round an ellipse: centre, radii, height, speed (rad/s), phase, size. */
interface Swimmer {
  cx: number;
  cz: number;
  y: number;
  rx: number;
  rz: number;
  speed: number;
  phase: number;
  scale: number;
}

interface School extends Swimmer {
  kind: number;
  /** Fish: offset in the school and wiggle phase */
  fish: { ox: number; oy: number; oz: number; ph: number; s: number }[];
  /** First slot of this school in its kind's buffer */
  slot: number;
}

interface Herd {
  mesh: Mesh;
  buffer: Float32Array;
  dirty: boolean;
}

/**
 * The sea round the tube: the glass tube itself with lit steel ribs, the
 * surface far above with shafts of light, schools of reef fish, sharks
 * circling over the tube, whale sharks, jellyfish, kelp, coral and bubbles.
 * Animals near the camera are animated every frame.
 */
export class Ocean {
  readonly meshes: Mesh[] = [];
  readonly animatedMaterials: Material[] = [];
  readonly leakSites: LeakSite[] = [];
  private readonly materials: Material[] = [];
  private readonly textures: Texture[] = [];
  private readonly systems: ParticleSystem[] = [];
  private readonly surfaceMat: ShaderMaterial;
  private readonly shaftMat: StandardMaterial;
  private readonly schools: School[] = [];
  private readonly fishHerds: Herd[] = [];
  private readonly sharks: Swimmer[] = [];
  private readonly sharkHerd: Herd;
  private readonly whales: Swimmer[] = [];
  private readonly whaleHerd: Herd;
  private readonly jellies: Swimmer[] = [];
  private readonly jellyHerd: Herd;
  private readonly kelp: { m: Matrix; x: number; z: number; ph: number; s: number; y: number; yaw: number }[] = [];
  private readonly kelpHerd: Herd;
  private readonly vents: Vector3[] = [];
  private nearVents: Vector3[] = [];
  private ventTimer = 0;
  private time = 0;
  private frame = 0;
  private readonly tmpM = new Matrix();
  private readonly tmpQ = new Quaternion();
  private readonly tmpS = new Vector3();
  private readonly tmpP = new Vector3();

  constructor(
    readonly scene: Scene,
    def: TrackDef,
    private readonly spline: TrackSpline,
    terrain: BuiltTerrain,
    q: QualityPreset,
    particleTexture: Texture,
    seed: string,
  ) {
    const env = def.environment;
    const surface = env.waterSurface ?? 90;
    const rnd = mulberry32([...seed].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
    const density = Math.max(0.4, q.vegetationScale);
    const wallLat = (w: number) => w / 2 + def.runoff - 0.2;
    const tubeR = (w: number) => wallLat(w) + TUBE_EXTRA;
    const S = spline.samples;
    const n = S.length;

    // ---- The glass tube.
    const glass = this.mat(new PBRMaterial("tubeGlass", scene));
    glass.albedoColor = new Color3(0.5, 0.85, 0.95);
    glass.alpha = 0.13;
    glass.metallic = 0;
    glass.roughness = 0.04;
    glass.environmentIntensity = 0.9;
    glass.backFaceCulling = false;
    glass.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    const seg = q.tier === "low" ? 18 : 30;
    const arc = (R: number) => Math.asin(-(4 + TUBE_CENTRE) / R);
    {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= n; j++) {
        const s = S[j % n];
        const { rx, rz } = this.flatRight(s);
        const R = tubeR(s.width);
        const a0 = arc(R);
        for (let i = 0; i <= seg; i++) {
          const a = a0 + ((Math.PI - 2 * a0) * i) / seg;
          const lat = R * Math.cos(a);
          pos.push(s.pos.x + rx * lat, s.pos.y + TUBE_CENTRE + R * Math.sin(a), s.pos.z + rz * lat);
          uv.push(i / seg, (j * spline.spacing) / 12);
        }
        if (j < n) {
          const w = seg + 1;
          for (let i = 0; i < seg; i++) {
            const a = j * w + i;
            idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
          }
        }
      }
      this.add(this.mesh("tubeGlass", pos, uv, idx, glass));
    }

    // ---- Steel ribs every 12 m, each with a strip of light underneath.
    const steel = this.mat(new PBRMaterial("tubeSteel", scene));
    steel.albedoColor = new Color3(0.2, 0.24, 0.27);
    steel.metallic = 0.85;
    steel.roughness = 0.35;
    steel.backFaceCulling = false;
    const led = this.mat(new StandardMaterial("tubeLed", scene));
    led.disableLighting = true;
    led.emissiveColor = new Color3(0.55, 0.95, 1.15);
    led.backFaceCulling = false;
    {
      const rib = { pos: [] as number[], idx: [] as number[] };
      const light = { pos: [] as number[], idx: [] as number[] };
      const ribSeg = q.tier === "low" ? 14 : 24;
      for (let d = 6; d < spline.length - 6; d += 12) {
        const s = S[Math.round(d / spline.spacing) % n];
        const { rx, rz } = this.flatRight(s);
        const tl = Math.hypot(s.tangent.x, s.tangent.z) || 1;
        const tx = s.tangent.x / tl;
        const tz = s.tangent.z / tl;
        const R = tubeR(s.width);
        const a0 = arc(R);
        const P = (a: number, r: number, f: number): [number, number, number] => [
          s.pos.x + rx * r * Math.cos(a) + tx * f,
          s.pos.y + TUBE_CENTRE + r * Math.sin(a),
          s.pos.z + rz * r * Math.cos(a) + tz * f,
        ];
        // A box section swept round the arc: inner, outer, front and back faces.
        const base = rib.pos.length / 3;
        for (let i = 0; i <= ribSeg; i++) {
          const a = a0 + ((Math.PI - 2 * a0) * i) / ribSeg;
          rib.pos.push(...P(a, R - 0.35, -0.3), ...P(a, R + 0.06, -0.3), ...P(a, R + 0.06, 0.3), ...P(a, R - 0.35, 0.3));
          if (i < ribSeg) {
            for (let f = 0; f < 4; f++) {
              const a1 = base + i * 4 + f;
              const b1 = base + i * 4 + ((f + 1) % 4);
              rib.idx.push(a1, a1 + 4, b1, b1, a1 + 4, b1 + 4);
            }
          }
        }
        // The light strip on the inner face, over the top only.
        const lb = light.pos.length / 3;
        const ls = Math.round(ribSeg * 0.8);
        for (let i = 0; i <= ls; i++) {
          const a = 0.25 + ((Math.PI - 0.5) * i) / ls;
          light.pos.push(...P(a, R - 0.37, -0.09), ...P(a, R - 0.37, 0.09));
          if (i < ls) light.idx.push(lb + i * 2, lb + i * 2 + 2, lb + i * 2 + 1, lb + i * 2 + 1, lb + i * 2 + 2, lb + i * 2 + 3);
        }
      }
      this.add(this.mesh("tubeRibs", rib.pos, null, rib.idx, steel));
      this.add(this.mesh("tubeLights", light.pos, null, light.idx, led));
    }

    // ---- Cracks in the roof (they leak during races).
    const crackTex = this.crackTexture();
    const crackMat = this.mat(new StandardMaterial("tubeCrack", scene));
    crackMat.diffuseTexture = crackTex;
    crackMat.emissiveTexture = crackTex;
    crackMat.opacityTexture = crackTex;
    crackMat.disableLighting = true;
    crackMat.backFaceCulling = false;
    const leaks = 7;
    const L = spline.length;
    for (let i = 0; i < leaks; i++) {
      const d = 120 + ((L - 200) * (i + 0.2 + rnd() * 0.6)) / leaks;
      const k = Math.round(d / spline.spacing) % n;
      const s = S[k];
      const lat = (rnd() * 2 - 1) * (s.width / 2 - 2.5);
      const right = new Vector3(s.right.x, s.right.y, s.right.z);
      const up = new Vector3(s.up.x, s.up.y, s.up.z);
      const fwd = new Vector3(s.tangent.x, s.tangent.y, s.tangent.z);
      const ground = new Vector3(s.pos.x, s.pos.y, s.pos.z).addInPlace(right.scale(lat));
      const { rx, rz } = this.flatRight(s);
      const R = tubeR(s.width) - 0.42;
      const centre = new Vector3(s.pos.x, s.pos.y + TUBE_CENTRE, s.pos.z);
      const hole = new Vector3(s.pos.x + rx * lat, centre.y + Math.sqrt(Math.max(1, R * R - lat * lat)), s.pos.z + rz * lat);
      this.leakSites.push({ k, lat, ground, hole, right, up, fwd });
      const crack = MeshBuilder.CreatePlane(`crack${i}`, { size: 3.2 }, scene);
      const nIn = centre.subtract(hole).normalize();
      const tFlat = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
      const x = Vector3.Cross(tFlat, nIn).normalize();
      const y = Vector3.Cross(nIn, x);
      crack.rotationQuaternion = Quaternion.RotationQuaternionFromAxis(x, y, nIn);
      crack.position.copyFrom(hole);
      crack.material = crackMat;
      this.add(crack);
    }

    // ---- The surface far above, and shafts of light coming down.
    const water = MeshBuilder.CreateGround("waterSurface", { width: 3000, height: 3000, subdivisions: 1 }, scene);
    water.position.y = surface;
    this.surfaceMat = createWaterSurface(scene, q.tier);
    this.animatedMaterials.push(this.surfaceMat);
    this.materials.push(this.surfaceMat);
    water.material = this.surfaceMat;
    this.add(water).alwaysSelectAsActiveMesh = true;

    const shaftTex = this.gradientTexture("shaftTex");
    const sm = (this.shaftMat = this.mat(new StandardMaterial("lightShaft", scene)));
    sm.disableLighting = true;
    sm.emissiveColor = new Color3(0.35, 0.65, 0.75);
    sm.opacityTexture = shaftTex;
    sm.alphaMode = Constants.ALPHA_ADD;
    sm.disableDepthWrite = true;
    this.animatedMaterials.push(sm);
    const shaft = MeshBuilder.CreateCylinder("lightShafts", { diameterTop: 1, diameterBottom: 1.8, height: 1, tessellation: 10, cap: Mesh.NO_CAP }, scene);
    shaft.material = sm;
    const shafts: Matrix[] = [];
    for (let i = 0; i < Math.round(26 * density); i++) {
      const s = S[Math.floor(rnd() * n)];
      const { rx, rz } = this.flatRight(s);
      const off = (rnd() * 2 - 1) * 90;
      const x = s.pos.x + rx * off + (rnd() - 0.5) * 40;
      const z = s.pos.z + rz * off + (rnd() - 0.5) * 40;
      const g = terrain.heightAt(x, z);
      const h = surface - g;
      const w = 6 + rnd() * 10;
      shafts.push(Matrix.Compose(new Vector3(w, h, w), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0.12, 0.05), new Vector3(x, g + h / 2, z)));
    }
    shaft.thinInstanceAdd(shafts);
    this.add(shaft).alwaysSelectAsActiveMesh = true;

    // ---- Creatures.
    const life = this.mat(new PBRMaterial("seaLife", scene));
    life.albedoColor = Color3.White();
    life.metallic = 0.1;
    life.roughness = 0.45;
    life.environmentIntensity = 0.7;
    const beside = (side: number, out: number) => {
      const s = S[Math.floor(rnd() * n)];
      const { rx, rz } = this.flatRight(s);
      const d = tubeR(s.width) + out;
      return { x: s.pos.x + rx * d * side, z: s.pos.z + rz * d * side, y: s.pos.y, s };
    };

    // Schools of reef fish: beside the tube and over it.
    const fishCount = new Array(FISH_KINDS.length).fill(0);
    const schools = Math.round(22 * density);
    for (let i = 0; i < schools; i++) {
      const over = rnd() < 0.3;
      const p = over ? beside(1, -tubeR(13 * 1.44)) : beside(rnd() < 0.5 ? -1 : 1, 6 + rnd() * 40);
      const kind = Math.floor(rnd() * FISH_KINDS.length);
      const size = Math.round((10 + rnd() * 16) * Math.min(1.2, density));
      const fish = Array.from({ length: size }, () => ({ ox: (rnd() - 0.5) * 7, oy: (rnd() - 0.5) * 3, oz: (rnd() - 0.5) * 7, ph: rnd() * 10, s: 0.8 + rnd() * 0.4 }));
      this.schools.push({
        kind,
        cx: p.x,
        cz: p.z,
        y: p.y + (over ? 22 + rnd() * 6 : 2 + rnd() * 14),
        rx: 12 + rnd() * 28,
        rz: 12 + rnd() * 28,
        speed: (0.08 + rnd() * 0.1) * (rnd() < 0.5 ? -1 : 1),
        phase: rnd() * 6.3,
        scale: 0.28 + rnd() * 0.25,
        fish,
        slot: fishCount[kind],
      });
      fishCount[kind] += size;
    }
    FISH_KINDS.forEach((k, i) => {
      const mesh = buildFish(scene, k);
      this.fishHerds.push(this.herd(mesh, life, fishCount[i]));
    });

    // Sharks: circling over the tube and cruising beside it.
    for (let i = 0; i < 8; i++) {
      const over = i < 5;
      const p = over ? beside(1, -tubeR(13 * 1.44)) : beside(i % 2 ? 1 : -1, 25 + rnd() * 30);
      const r = 26 + rnd() * 24;
      this.sharks.push({ cx: p.x, cz: p.z, y: p.y + (over ? 23 + rnd() * 6 : 4 + rnd() * 8), rx: r, rz: r * (0.7 + rnd() * 0.5), speed: (0.12 + rnd() * 0.08) * (i % 2 ? 1 : -1), phase: rnd() * 6.3, scale: 3 + rnd() * 1.6 });
    }
    this.sharkHerd = this.herd(buildShark(scene), life, this.sharks.length);
    for (let i = 0; i < 3; i++) {
      const p = beside(i % 2 ? 1 : -1, 55 + rnd() * 50);
      this.whales.push({ cx: p.x, cz: p.z, y: p.y + 14 + rnd() * 10, rx: 70 + rnd() * 40, rz: 60 + rnd() * 30, speed: (0.035 + rnd() * 0.02) * (i % 2 ? 1 : -1), phase: rnd() * 6.3, scale: 11 + rnd() * 3 });
    }
    this.whaleHerd = this.herd(buildShark(scene, true), life, this.whales.length);

    // Jellyfish, glowing.
    const jm = this.mat(new StandardMaterial("jellyMat", scene));
    jm.disableLighting = true;
    jm.emissiveColor = new Color3(1, 0.45, 0.85);
    jm.alpha = 0.55;
    jm.alphaMode = Constants.ALPHA_ADD;
    jm.disableDepthWrite = true;
    jm.backFaceCulling = false;
    for (let i = 0; i < Math.round(70 * density); i++) {
      const p = beside(rnd() < 0.5 ? -1 : 1, 3 + rnd() * 45);
      this.jellies.push({ cx: p.x, cz: p.z, y: p.y + 2 + rnd() * 24, rx: 0, rz: 0, speed: 0.6 + rnd() * 0.5, phase: rnd() * 6.3, scale: 0.9 + rnd() * 1.4 });
    }
    this.jellyHerd = this.herd(buildJellyfish(scene), jm, this.jellies.length);

    // Kelp forests and coral on the sea bed outside the tube.
    const plant = this.mat(new PBRMaterial("kelpMat", scene));
    plant.albedoColor = Color3.White();
    plant.metallic = 0;
    plant.roughness = 0.7;
    plant.backFaceCulling = false;
    plant.twoSidedLighting = true;
    const kelpN = Math.round(650 * density);
    for (let tries = 0; tries < kelpN * 4 && this.kelp.length < kelpN; tries++) {
      // In clumps.
      const c = beside(rnd() < 0.5 ? -1 : 1, 3 + rnd() ** 1.5 * 90);
      for (let j = 0; j < 6 && this.kelp.length < kelpN; j++) {
        const x = c.x + (rnd() - 0.5) * 9;
        const z = c.z + (rnd() - 0.5) * 9;
        if (this.insideTube(x, z, tubeR, 1)) continue;
        this.kelp.push({ m: new Matrix(), x, z, y: terrain.heightAt(x, z) - 0.3, ph: rnd() * 10, s: 5 + rnd() * 10, yaw: rnd() * 6.3 });
      }
    }
    this.kelpHerd = this.herd(buildKelp(scene), plant, this.kelp.length);
    this.kelp.forEach((k, i) => this.poseKelp(k, i, 0));

    const coralMats: Matrix[][] = [[], [], [], [], []];
    const coralN = Math.round(420 * density);
    for (let tries = 0; tries < coralN * 4 && coralMats.flat().length < coralN; tries++) {
      const c = beside(rnd() < 0.5 ? -1 : 1, 1 + rnd() ** 1.4 * 80);
      if (this.insideTube(c.x, c.z, tubeR, 0.5)) continue;
      const sc = 0.8 + rnd() * 2.2;
      coralMats[Math.floor(rnd() * 5)].push(Matrix.Compose(new Vector3(sc, sc, sc), Quaternion.RotationYawPitchRoll(rnd() * 6.3, 0, 0), new Vector3(c.x, terrain.heightAt(c.x, c.z) - 0.15, c.z)));
    }
    coralMats.forEach((list, v) => {
      const m = buildCoral(scene, v);
      m.material = life;
      if (list.length) m.thinInstanceAdd(list);
      else m.isVisible = false;
      this.add(m).alwaysSelectAsActiveMesh = true;
    });

    // ---- Bubbles rising from vents in the sand.
    for (let i = 0; i < 60; i++) {
      const p = beside(rnd() < 0.5 ? -1 : 1, 2 + rnd() * 40);
      this.vents.push(new Vector3(p.x, terrain.heightAt(p.x, p.z), p.z));
    }
    const bubbles = new ParticleSystem("bubbles", Math.round(700 * q.particles) + 100, scene);
    bubbles.particleTexture = particleTexture;
    bubbles.emitter = Vector3.Zero();
    bubbles.minSize = 0.06;
    bubbles.maxSize = 0.26;
    bubbles.minLifeTime = 6;
    bubbles.maxLifeTime = 11;
    bubbles.emitRate = 90 * q.particles;
    bubbles.minEmitPower = 1.2;
    bubbles.maxEmitPower = 2.6;
    bubbles.direction1 = new Vector3(-0.15, 1, -0.15);
    bubbles.direction2 = new Vector3(0.15, 1, 0.15);
    bubbles.gravity = new Vector3(0, 0.4, 0);
    bubbles.color1 = new Color4(0.85, 0.97, 1, 0.75);
    bubbles.color2 = new Color4(0.6, 0.9, 1, 0.55);
    bubbles.colorDead = new Color4(0.6, 0.9, 1, 0);
    bubbles.blendMode = ParticleSystem.BLENDMODE_ADD;
    bubbles.startPositionFunction = (_m, pos) => {
      const list = this.nearVents.length ? this.nearVents : this.vents;
      const v = list[Math.floor(Math.random() * list.length)];
      pos.set(v.x + (Math.random() - 0.5) * 0.8, v.y + Math.random() * 2, v.z + (Math.random() - 0.5) * 0.8);
    };
    bubbles.start();
    this.systems.push(bubbles);

    this.update(0, Vector3.Zero(), true);
  }

  private flatRight(s: { right: { x: number; z: number } }): { rx: number; rz: number } {
    const f = Math.hypot(s.right.x, s.right.z) || 1;
    return { rx: s.right.x / f, rz: s.right.z / f };
  }

  /** Is (x, z) under the tube (with a margin, m)? */
  private insideTube(x: number, z: number, tubeR: (w: number) => number, margin: number): boolean {
    const near = this.spline.distanceToCenter(x, z, 40);
    return near.index >= 0 && near.d < tubeR(this.spline.samples[near.index].width) + margin;
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private add(m: Mesh): Mesh {
    m.isPickable = false;
    this.meshes.push(m);
    return m;
  }

  private herd(mesh: Mesh, mat: Material, count: number): Herd {
    mesh.material = mat;
    const buffer = new Float32Array(Math.max(1, count) * 16);
    if (count) mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
    else mesh.isVisible = false;
    this.add(mesh).alwaysSelectAsActiveMesh = true;
    return { mesh, buffer, dirty: false };
  }

  private mesh(name: string, pos: number[], uv: number[] | null, idx: number[], mat: Material): Mesh {
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    if (uv) vd.uvs = uv;
    vd.indices = idx;
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    vd.normals = normals;
    vd.applyToMesh(m);
    m.material = mat;
    m.freezeWorldMatrix();
    return m;
  }

  /** Bright at the top, fading out at the bottom (light shafts). */
  private gradientTexture(name: string): DynamicTexture {
    const t = new DynamicTexture(name, { width: 4, height: 128 }, this.scene, false);
    const ctx = t.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "rgba(255,255,255,0.55)");
    g.addColorStop(0.5, "rgba(255,255,255,0.2)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 128);
    t.hasAlpha = true;
    t.update();
    // Canvas top = texture v 1 = the top of the cylinder.
    this.textures.push(t);
    return t;
  }

  /** A hole with cracks running out of it, on a transparent background. */
  private crackTexture(): DynamicTexture {
    const S = 256;
    const t = new DynamicTexture("crackTex", { width: S, height: S }, this.scene, true);
    const ctx = t.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, S, S);
    const rnd = mulberry32(99);
    ctx.strokeStyle = "rgba(220,245,255,0.9)";
    ctx.lineCap = "round";
    for (let i = 0; i < 11; i++) {
      let x = S / 2;
      let y = S / 2;
      let a = (i / 11) * Math.PI * 2 + rnd() * 0.4;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 9; k++) {
        a += (rnd() - 0.5) * 0.9;
        x += Math.cos(a) * (8 + rnd() * 9);
        y += Math.sin(a) * (8 + rnd() * 9);
        ctx.lineTo(x, y);
        ctx.lineWidth = Math.max(0.8, 3 - k * 0.3);
      }
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, 26);
    g.addColorStop(0, "rgba(10,40,60,1)");
    g.addColorStop(0.7, "rgba(60,140,170,0.9)");
    g.addColorStop(1, "rgba(200,240,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, 26, 0, Math.PI * 2);
    ctx.fill();
    t.hasAlpha = true;
    t.update();
    this.textures.push(t);
    return t;
  }

  private compose(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, sx: number, sy: number, sz: number, buffer: Float32Array, slot: number): void {
    this.tmpS.set(sx, sy, sz);
    Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, this.tmpQ);
    this.tmpP.set(x, y, z);
    Matrix.ComposeToRef(this.tmpS, this.tmpQ, this.tmpP, this.tmpM);
    this.tmpM.copyToArray(buffer, slot * 16);
  }

  /** Position and heading on its ellipse at time t. */
  private swim(w: Swimmer, t: number): { x: number; z: number; yaw: number; a: number } {
    const a = w.phase + t * w.speed;
    const dir = Math.sign(w.speed);
    const dx = -w.rx * Math.sin(a) * dir;
    const dz = w.rz * Math.cos(a) * dir;
    return { x: w.cx + w.rx * Math.cos(a), z: w.cz + w.rz * Math.sin(a), yaw: Math.atan2(dx, dz), a };
  }

  private poseKelp(k: Ocean["kelp"][number], i: number, t: number): void {
    const sway = Math.sin(t * 0.7 + k.ph) * 0.12;
    this.compose(k.x, k.y, k.z, k.yaw, sway, Math.cos(t * 0.5 + k.ph) * 0.08, k.s * 1.6, k.s, k.s, this.kelpHerd.buffer, i);
  }

  /** Swimming, bobbing and swaying near the camera. */
  update(dt: number, camera: Vector3, all = false): void {
    this.time += dt;
    const t = this.time;
    this.surfaceMat.setFloat("time", t);
    this.surfaceMat.setVector3("cameraPos", camera);
    this.shaftMat.alpha = 0.75 + 0.25 * Math.sin(t * 0.9);
    const near = (x: number, z: number, r: number) => all || (x - camera.x) ** 2 + (z - camera.z) ** 2 < r * r;

    for (const sc of this.schools) {
      if (!near(sc.cx, sc.cz, 240)) continue;
      const p = this.swim(sc, t);
      const y = sc.y + Math.sin(p.a * 2) * 1.5;
      const cy = Math.cos(p.yaw);
      const sy = Math.sin(p.yaw);
      const herd = this.fishHerds[sc.kind];
      sc.fish.forEach((f, i) => {
        const ox = f.ox + Math.sin(t * 0.8 + f.ph) * 0.4;
        const oz = f.oz + Math.cos(t * 0.6 + f.ph) * 0.4;
        const s = sc.scale * f.s;
        this.compose(p.x + ox * cy + oz * sy, y + f.oy + Math.sin(t * 1.3 + f.ph) * 0.2, p.z - ox * sy + oz * cy, p.yaw + Math.sin(t * 9 + f.ph) * 0.2, 0, 0, s, s, s, herd.buffer, sc.slot + i);
      });
      herd.dirty = true;
    }
    this.sharks.forEach((sh, i) => {
      if (!near(sh.cx, sh.cz, 320)) return;
      const p = this.swim(sh, t);
      this.compose(p.x, sh.y + Math.sin(p.a * 3) * 0.8, p.z, p.yaw + Math.sin(t * 2.6 + sh.phase) * 0.1, 0, -Math.sign(sh.speed) * 0.25, sh.scale, sh.scale, sh.scale, this.sharkHerd.buffer, i);
      this.sharkHerd.dirty = true;
    });
    this.whales.forEach((w, i) => {
      if (!near(w.cx, w.cz, 400)) return;
      const p = this.swim(w, t);
      this.compose(p.x, w.y + Math.sin(p.a * 2) * 2, p.z, p.yaw + Math.sin(t * 0.9 + w.phase) * 0.06, 0, 0, w.scale, w.scale, w.scale, this.whaleHerd.buffer, i);
      this.whaleHerd.dirty = true;
    });
    this.jellies.forEach((j, i) => {
      if (!near(j.cx, j.cz, 200)) return;
      const pulse = Math.sin(t * j.speed * 3 + j.phase);
      this.compose(j.cx, j.y + Math.sin(t * j.speed + j.phase) * 1.5, j.cz, j.phase, 0, 0, j.scale * (1 + 0.12 * pulse), j.scale * (1 - 0.1 * pulse), j.scale * (1 + 0.12 * pulse), this.jellyHerd.buffer, i);
      this.jellyHerd.dirty = true;
    });
    if (all || this.frame++ % 2 === 0) {
      this.kelp.forEach((k, i) => {
        if (!near(k.x, k.z, 170)) return;
        this.poseKelp(k, i, t);
        this.kelpHerd.dirty = true;
      });
    }
    for (const h of [...this.fishHerds, this.sharkHerd, this.whaleHerd, this.jellyHerd, this.kelpHerd]) {
      if (!h.dirty) continue;
      h.mesh.thinInstanceBufferUpdated("matrix");
      h.dirty = false;
    }
    this.ventTimer -= dt;
    if (this.ventTimer <= 0) {
      this.ventTimer = 0.5;
      this.nearVents = this.vents.filter((v) => (v.x - camera.x) ** 2 + (v.z - camera.z) ** 2 < 150 * 150);
    }
  }

  dispose(): void {
    for (const ps of this.systems) ps.dispose();
    for (const m of this.meshes) m.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
