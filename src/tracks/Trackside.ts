import type { Material } from "@babylonjs/core";
import {
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  StandardMaterial,
  Texture,
  Vector3,
  VertexData,
  type Scene,
} from "@babylonjs/core";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSample, TrackSpline } from "./TrackSpline";
import { lookRotation } from "../core/MathUtil";

/** Slogans on the trackside banners. */
export const BANNER_TEXTS = ["ROMAN RACE!", "ROMAN HERO", "ROMAN POWER"] as const;

/** Where the lap is split (fractions of the lap; the finish line closes it). */
const CHECKPOINT_FRACTIONS = [0.25, 0.5, 0.75];

export interface Checkpoint {
  /** Distance from the start line (m) */
  dist: number;
  sample: number;
}

interface Gate {
  glow: StandardMaterial;
  road: StandardMaterial;
  roadTex: Texture;
  marquee: Texture;
  marqueeMat: StandardMaterial;
  ring: Mesh;
  ringMat: StandardMaterial;
  flash: number;
  ringT: number;
}

const GOLD = new Color3(1, 0.72, 0.22);

/**
 * Track furniture that is not needed for driving: animated checkpoint gates
 * (pulsing pylons, marquee lights, chevrons sweeping across the road and a
 * flash + ring of light when the player passes) and banners: overhead
 * gantries, billboards along the straights and cloth banners on the barriers.
 * Everything stands outside the barriers, so nothing needs collision.
 */
export class Trackside {
  readonly checkpoints: Checkpoint[] = [];
  private readonly gates: Gate[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private time = 0;

  constructor(
    private readonly scene: Scene,
    private readonly def: TrackDef,
    private readonly spline: TrackSpline,
  ) {
    const taken: number[] = [0, spline.startDist]; // distances already used (start arch)
    // Split the race route: the whole lap, or (Space) from the start to the finish.
    const route = spline.length - spline.startDist;
    for (const f of CHECKPOINT_FRACTIONS) {
      const k = this.straightestNear(spline.startDist + f * route, 70);
      this.checkpoints.push({ dist: spline.samples[k].dist, sample: k });
      taken.push(spline.samples[k].dist);
      this.buildGate(k, this.checkpoints.length);
    }
    // No banners in space (nothing to stand them on).
    if (!spline.hasGap) this.buildBanners(taken);
    for (const m of this.meshes) {
      m.isPickable = false;
      if (!m.name.startsWith("cpRing")) m.freezeWorldMatrix();
    }
  }

  // ------------------------------------------------------------------ helpers
  private wallLat(s: TrackSample): number {
    return s.width / 2 + this.def.runoff - 0.2;
  }

  /** Mean |curvature| over ±`half` samples. */
  private bend(k: number, half = 6): number {
    let c = 0;
    for (let i = -half; i <= half; i++) c += Math.abs(this.spline.sample(k + i).curvature);
    return c / (2 * half + 1);
  }

  /** The straightest sample within ±range metres of a distance. */
  private straightestNear(dist: number, range: number): number {
    const sp = this.spline.spacing;
    const center = Math.round(dist / sp);
    let best = center;
    let bestBend = Infinity;
    for (let d = -range; d <= range; d += sp) {
      const k = (((center + Math.round(d / sp)) % this.spline.count) + this.spline.count) % this.spline.count;
      const b = this.bend(k) + Math.abs(d) * 0.00002;
      if (b < bestBend) {
        bestBend = b;
        best = k;
      }
    }
    return best;
  }

  private frame(k: number) {
    const s = this.spline.sample(k);
    const t = new Vector3(s.tangent.x, 0, s.tangent.z).normalize();
    const r = new Vector3(s.right.x, 0, s.right.z).normalize();
    return { s, t, r, base: new Vector3(s.pos.x, s.pos.y, s.pos.z) };
  }

  private add<T extends Mesh>(m: T): T {
    this.meshes.push(m);
    return m;
  }

  private material(name: string, color: Color3, metallic = 0.3, roughness = 0.5): PBRMaterial {
    const m = new PBRMaterial(name, this.scene);
    m.albedoColor = color;
    m.metallic = metallic;
    m.roughness = roughness;
    this.disposables.push(m);
    return m;
  }

  // ------------------------------------------------------------------ checkpoints
  private buildGate(k: number, number: number): void {
    const scene = this.scene;
    const { s, t, r, base } = this.frame(k);
    const lat = this.wallLat(s) + 1.1;
    const height = 7.2;
    const rot = lookRotation(t);
    const dark = this.material(`cpDark${number}`, new Color3(0.08, 0.08, 0.09), 0.6, 0.35);
    const glow = new StandardMaterial(`cpGlow${number}`, scene);
    glow.disableLighting = true;
    glow.emissiveColor = GOLD.clone();
    this.disposables.push(glow);

    for (const side of [-1, 1]) {
      const pylon = this.add(MeshBuilder.CreateBox("cpPylon", { width: 1, height: height + 3, depth: 1 }, scene));
      pylon.position = base.add(r.scale(side * lat)).add(new Vector3(0, (height + 3) / 2 - 3, 0));
      pylon.rotationQuaternion = rot;
      pylon.material = dark;
      // Light strip on the face towards the road, and one on each side face.
      for (const [dx, dz, w, d] of [
        [-side * 0.52, 0, 0.08, 0.5],
        [0, 0.52, 0.5, 0.08],
        [0, -0.52, 0.5, 0.08],
      ] as const) {
        const strip = this.add(MeshBuilder.CreateBox("cpStrip", { width: w, height: height - 0.6, depth: d }, scene));
        strip.position = pylon.position.add(r.scale(dx)).add(t.scale(dz)).add(new Vector3(0, 1.2, 0));
        strip.rotationQuaternion = rot;
        strip.material = glow;
      }
    }
    // Overhead beam with an LED sign on both faces and marquee lights underneath.
    const span = lat * 2 + 1;
    const beam = this.add(MeshBuilder.CreateBox("cpBeam", { width: span, height: 1.5, depth: 0.9 }, scene));
    beam.position = base.add(new Vector3(0, height, 0));
    beam.rotationQuaternion = rot;
    beam.material = dark;
    const signTex = signTexture(scene, `CHECKPOINT ${number}`);
    const signMat = new StandardMaterial(`cpSign${number}`, scene);
    signMat.disableLighting = true;
    signMat.emissiveTexture = signTex;
    signMat.diffuseColor = Color3.Black();
    this.disposables.push(signTex, signMat);
    for (const face of [-1, 1]) {
      const sign = this.add(MeshBuilder.CreatePlane("cpSign", { width: Math.min(span - 2, 16), height: 1.15 }, scene));
      sign.position = beam.position.add(t.scale(face * 0.47));
      sign.rotationQuaternion = lookRotation(t.scale(-face));
      sign.material = signMat;
    }
    const marquee = marqueeTexture(scene);
    marquee.uScale = Math.round(span / 1.2);
    const marqueeMat = new StandardMaterial(`cpMarquee${number}`, scene);
    marqueeMat.disableLighting = true;
    marqueeMat.emissiveTexture = marquee;
    marqueeMat.opacityTexture = marquee;
    marqueeMat.backFaceCulling = false;
    this.disposables.push(marquee, marqueeMat);
    const lights = this.add(MeshBuilder.CreatePlane("cpMarquee", { width: span - 1.2, height: 0.5 }, scene));
    lights.position = beam.position.add(new Vector3(0, -0.78, 0));
    lights.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.atan2(t.x, t.z), Math.PI / 2, 0);
    lights.material = marqueeMat;

    // Chevrons across the road that sweep forward (texture scroll).
    const roadTex = chevronTexture(scene);
    const road = new StandardMaterial(`cpRoad${number}`, scene);
    road.disableLighting = true;
    road.emissiveTexture = roadTex;
    road.opacityTexture = roadTex;
    road.zOffset = -3;
    road.backFaceCulling = false;
    this.disposables.push(roadTex, road);
    const strip = this.add(this.roadQuad(k, 3, 0.035, "cpRoadStrip"));
    strip.material = road;
    roadTex.uScale = Math.max(2, Math.round(s.width / 3));

    // Ring of light that expands from the gate when it is passed.
    const ringMat = new StandardMaterial(`cpRingMat${number}`, scene);
    ringMat.disableLighting = true;
    ringMat.emissiveColor = GOLD.clone();
    ringMat.alpha = 0;
    this.disposables.push(ringMat);
    const ring = this.add(MeshBuilder.CreateTorus("cpRing", { diameter: span * 0.62, thickness: 0.35, tessellation: 48 }, scene));
    ring.position = base.add(new Vector3(0, height * 0.5, 0));
    ring.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.atan2(t.x, t.z), Math.PI / 2, 0);
    ring.material = ringMat;
    ring.setEnabled(false);
    this.gates.push({ glow, road, roadTex, marquee, marqueeMat, ring, ringMat, flash: 0, ringT: -1 });
  }

  /** A quad lying on the road across its full width, `half` metres either side of sample k. */
  private roadQuad(k: number, half: number, lift: number, name: string): Mesh {
    const steps = Math.max(1, Math.round(half / this.spline.spacing));
    const a = this.spline.sample(k - steps);
    const b = this.spline.sample(k + steps);
    const corner = (s: TrackSample, side: number) => {
      const l = (side * s.width) / 2;
      return [s.pos.x + s.right.x * l + s.up.x * lift, s.pos.y + s.right.y * l + s.up.y * lift, s.pos.z + s.right.z * l + s.up.z * lift];
    };
    const vd = new VertexData();
    vd.positions = [...corner(a, -1), ...corner(a, 1), ...corner(b, 1), ...corner(b, -1)];
    // u across the road, v along it.
    vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
    vd.indices = [0, 2, 1, 0, 3, 2];
    vd.normals = [];
    VertexData.ComputeNormals(vd.positions, vd.indices, vd.normals);
    const m = new Mesh(name, this.scene);
    vd.applyToMesh(m);
    return m;
  }

  /** Flash checkpoint `i` (the player went through it). */
  trigger(i: number): void {
    const g = this.gates[i];
    if (!g) return;
    g.flash = 1;
    g.ringT = 0;
    g.ring.setEnabled(true);
  }

  /** Materials changed every frame (pulsing, scrolling): these must not be frozen. */
  get animatedMaterials(): Material[] {
    return this.gates.flatMap((g) => [g.glow, g.road, g.marqueeMat, g.ringMat]);
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      const pulse = 0.55 + 0.45 * Math.sin(this.time * 3.2 + i * 1.7);
      const f = g.flash;
      // Gold pulse; a flash goes white-hot, then fades back.
      g.glow.emissiveColor.set(GOLD.r * (pulse + f * 2.5) + f, GOLD.g * (pulse + f * 2.5) + f, GOLD.b * (pulse + f * 2.5) + f * 0.8);
      g.roadTex.vOffset = (g.roadTex.vOffset - dt * (0.9 + f * 2.5)) % 1;
      g.marquee.uOffset = (g.marquee.uOffset + dt * (0.6 + f * 2)) % 1;
      g.road.alpha = 0.75 + 0.25 * f;
      g.flash = Math.max(0, f - dt * 1.4);
      if (g.ringT >= 0) {
        g.ringT += dt;
        const p = g.ringT / 0.8;
        const sc = 0.4 + p * 1.3;
        g.ring.scaling.set(sc, sc, sc);
        g.ringMat.alpha = Math.max(0, 1 - p) * 0.9;
        if (p >= 1) {
          g.ringT = -1;
          g.ring.setEnabled(false);
        }
      }
    }
  }

  // ------------------------------------------------------------------ banners
  private buildBanners(taken: number[]): void {
    const scene = this.scene;
    const sp = this.spline;
    const L = sp.length;
    const near = (d: number, min: number) => taken.some((x) => Math.min(Math.abs(x - d), L - Math.abs(x - d)) < min);
    const mats = BANNER_TEXTS.map((text, i) => {
      const tex = bannerTexture(scene, text, i);
      const m = new PBRMaterial(`banner${i}`, scene);
      m.albedoTexture = tex;
      m.emissiveTexture = tex;
      m.emissiveColor = new Color3(0.32, 0.3, 0.28);
      m.metallic = 0;
      m.roughness = 0.65;
      this.disposables.push(tex, m);
      return m;
    });
    // Billboards with the champion's photo (every other billboard).
    const photoTex = photoBillboardTexture(scene);
    const photoMat = new PBRMaterial("bannerPhoto", scene);
    photoMat.albedoTexture = photoTex;
    photoMat.emissiveTexture = photoTex;
    photoMat.emissiveColor = new Color3(0.32, 0.3, 0.28);
    photoMat.metallic = 0;
    photoMat.roughness = 0.6;
    this.disposables.push(photoTex, photoMat);
    const steel = this.material("bannerSteel", new Color3(0.55, 0.56, 0.58), 0.8, 0.35);
    const backMat = this.material("bannerBack", new Color3(0.12, 0.1, 0.09), 0, 0.8);

    // 1. Two overhead banner gantries on the straightest stretches.
    let gantries = 0;
    for (const f of [0.12, 0.62, 0.38, 0.88]) {
      if (gantries >= 2) break;
      const k = this.straightestNear(f * L, 120);
      const d = sp.samples[k].dist;
      if (near(d, 150)) continue;
      taken.push(d);
      this.buildGantry(k, mats[gantries % 3], mats[(gantries + 1) % 3], steel);
      gantries++;
    }

    // 2. Billboards along the straights, alternating sides and slogans.
    let side = 1;
    let next = 0;
    let count = 0;
    const step = Math.round(10 / sp.spacing);
    for (let k = 0; k < sp.count && count < 16; k += step) {
      const d = sp.samples[k].dist;
      if (d < next || near(d, 70) || this.bend(k, 10) > 0.006) continue;
      this.buildBillboard(k, side, count % 2 === 1 ? photoMat : mats[(count >> 1) % 3], steel, backMat);
      side = -side;
      count++;
      next = d + 115;
    }

    // 3. Cloth banners on the barriers: along the start straight, and on the
    // outside of the bigger corners (where the camera looks).
    const placements: Record<number, Matrix[]> = { 0: [], 1: [], 2: [] };
    let n = 0;
    const put = (k: number, sideOf: number) => {
      const s = sp.sample(k);
      const { r } = this.frame(k);
      const l = this.wallLat(s) - 0.06;
      const p = new Vector3(s.pos.x + s.right.x * l * sideOf, s.pos.y + 0.62, s.pos.z + s.right.z * l * sideOf);
      // The text faces the road.
      const q = lookRotation(r.scale(sideOf));
      placements[n++ % 3].push(Matrix.Compose(Vector3.One(), q, p));
    };
    const every = Math.round(7 / sp.spacing);
    for (let k = -Math.round(120 / sp.spacing); k <= Math.round(160 / sp.spacing); k += every) {
      if (Math.abs(k * sp.spacing) < 14) continue; // not under the arch
      put(k, -1);
      put(k, 1);
    }
    for (let k = 0; k < sp.count; k += Math.round(4 / sp.spacing)) {
      const c = sp.samples[k].curvature;
      if (Math.abs(c) < 0.018 || this.bend(k, 4) < 0.015) continue;
      // Outside of the corner: left turn (c < 0) → right side.
      if ((k / Math.round(4 / sp.spacing)) % 2 === 0) put(k, c < 0 ? 1 : -1);
    }
    for (let i = 0; i < 3; i++) {
      if (!placements[i].length) continue;
      const cloth = this.add(MeshBuilder.CreatePlane(`clothBanner${i}`, { width: 6, height: 0.75 }, scene));
      cloth.material = mats[i];
      cloth.thinInstanceAdd(placements[i]);
      cloth.alwaysSelectAsActiveMesh = false;
      cloth.thinInstanceRefreshBoundingInfo(false);
    }
  }

  private buildGantry(k: number, front: PBRMaterial, back: PBRMaterial, steel: PBRMaterial): void {
    const scene = this.scene;
    const { s, t, r, base } = this.frame(k);
    const lat = this.wallLat(s) + 0.9;
    const height = 6.6;
    for (const side of [-1, 1]) {
      const post = this.add(MeshBuilder.CreateCylinder("gantryPost", { diameter: 0.45, height: height + 4, tessellation: 12 }, scene));
      post.position = base.add(r.scale(side * lat)).add(new Vector3(0, (height + 4) / 2 - 4, 0));
      post.material = steel;
    }
    const span = lat * 2;
    for (const y of [height - 0.05, height + 1.85]) {
      const bar = this.add(MeshBuilder.CreateCylinder("gantryBar", { diameter: 0.22, height: span, tessellation: 10 }, scene));
      bar.position = base.add(new Vector3(0, y, 0));
      bar.rotationQuaternion = lookRotation(t).multiply(Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 2));
      bar.material = steel;
    }
    for (const [face, mat] of [
      [1, front],
      [-1, back],
    ] as const) {
      // Drivers approach from behind (−t), so the "front" banner faces −t.
      const b = this.add(MeshBuilder.CreatePlane("gantryBanner", { width: Math.min(span - 1, 18), height: 1.8 }, scene));
      b.position = base.add(new Vector3(0, height + 0.9, 0)).add(t.scale(-face * 0.06));
      b.rotationQuaternion = lookRotation(t.scale(face));
      b.material = mat;
    }
  }

  private buildBillboard(k: number, side: number, mat: PBRMaterial, steel: PBRMaterial, backMat: PBRMaterial): void {
    const scene = this.scene;
    const { s, t, r, base } = this.frame(k);
    const lat = this.wallLat(s) + 3.2;
    const pos = base.add(r.scale(side * lat));
    // Face the road, turned towards oncoming cars.
    const facing = r.scale(-side * 0.75).add(t.scale(-0.66)).normalize();
    const q = lookRotation(facing.negate());
    const w = 9;
    const h = 2.6;
    const bottom = 1.6;
    const right = Vector3.Cross(Vector3.Up(), facing).normalize();
    for (const sx of [-1, 1]) {
      const post = this.add(MeshBuilder.CreateBox("bbPost", { width: 0.22, height: bottom + h + 4, depth: 0.22 }, scene));
      post.position = pos.add(right.scale(sx * w * 0.36)).add(new Vector3(0, (bottom + h + 4) / 2 - 4, 0)).add(facing.scale(-0.2));
      post.material = steel;
    }
    const board = this.add(MeshBuilder.CreatePlane("bbFace", { width: w, height: h }, scene));
    board.position = pos.add(new Vector3(0, bottom + h / 2, 0));
    board.rotationQuaternion = q;
    board.material = mat;
    const back = this.add(MeshBuilder.CreateBox("bbBack", { width: w + 0.2, height: h + 0.2, depth: 0.12 }, scene));
    back.position = board.position.add(facing.scale(-0.08));
    back.rotationQuaternion = q;
    back.material = backMat;
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

// ------------------------------------------------------------------ textures
function canvasTex(scene: Scene, name: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, alpha = false): DynamicTexture {
  const tex = new DynamicTexture(name, { width: w, height: h }, scene, true);
  tex.hasAlpha = alpha;
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  draw(ctx);
  tex.update(true);
  return tex;
}

/**
 * Billboard with the champion's portrait (public/roma-art-banner.jpg) in a gold frame and
 * his name. The board is drawn at once; the photo appears when it has loaded.
 */
function photoBillboardTexture(scene: Scene): DynamicTexture {
  const W = 1024;
  const H = 296;
  const ph = H - 56;
  const pw = Math.round(ph * 0.96);
  const px = 40;
  const py = 28;
  const tex = canvasTex(scene, "banner-photo", W, H, (c) => {
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#7a1410");
    g.addColorStop(1, "#2e0604");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = "#e0aa45";
    c.lineWidth = 10;
    c.strokeRect(9, 9, W - 18, H - 18);
    // Photo frame (filled in when the image arrives).
    c.fillStyle = "#1a0503";
    c.fillRect(px - 8, py - 8, pw + 16, ph + 16);
    c.strokeStyle = "#f2c25c";
    c.lineWidth = 8;
    c.strokeRect(px - 8, py - 8, pw + 16, ph + 16);
    // Name and title.
    const cx = px + pw + (W - px - pw) / 2;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.shadowColor = "rgba(0,0,0,0.5)";
    c.shadowBlur = 6;
    c.fillStyle = "#ffd77a";
    c.font = "italic bold 118px Georgia, 'Times New Roman', serif";
    c.fillText("ROMAN", cx, H * 0.4);
    c.font = "bold 46px Georgia, 'Times New Roman', serif";
    c.fillStyle = "#f6e3b4";
    c.fillText("THE  CHAMPION", cx, H * 0.75);
    c.shadowBlur = 0;
    // Laurel dots either side of the title.
    c.fillStyle = "#e0aa45";
    for (const dx of [-250, 250]) {
      for (let i = 0; i < 5; i++) {
        c.beginPath();
        c.ellipse(cx + dx + (dx < 0 ? i * 9 : -i * 9), H * 0.27 + i * 22, 13, 6, (dx < 0 ? -1 : 1) * (0.9 - i * 0.18), 0, Math.PI * 2);
        c.fill();
      }
    }
  });
  const img = new Image();
  img.onload = () => {
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    // Cover the frame, cropping the longer side.
    const s = Math.max(pw / img.width, ph / img.height);
    const sw = pw / s;
    const sh = ph / s;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, px, py, pw, ph);
    tex.update(true);
  };
  img.src = `${import.meta.env.BASE_URL}roma-art-banner.jpg`;
  return tex;
}

/** The three slogan styles: Roman red & gold, marble white & red, black & gold. */
function bannerTexture(scene: Scene, text: string, style: number): DynamicTexture {
  const W = 1024;
  const H = 128;
  return canvasTex(scene, `banner-${text}`, W, H, (c) => {
    const styles = [
      { bg: ["#7a1410", "#3a0806"], border: "#e0aa45", fg: "#f6d78e", deco: "#e0aa45" },
      { bg: ["#f4ecdc", "#d9ccb1"], border: "#8a1c14", fg: "#8a1c14", deco: "#b8892e" },
      { bg: ["#151515", "#050505"], border: "#d9a441", fg: "#ffcf5a", deco: "#b3261e" },
    ][style % 3];
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, styles.bg[0]);
    g.addColorStop(1, styles.bg[1]);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = styles.border;
    c.lineWidth = 7;
    c.strokeRect(7, 7, W - 14, H - 14);
    // Laurel-ish marks and stripes at both ends.
    c.fillStyle = styles.deco;
    for (const x of [60, W - 60]) {
      c.beginPath();
      c.arc(x, H / 2, 26, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = styles.bg[1];
      c.font = "bold 34px Georgia, serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("R", x, H / 2 + 2);
      c.fillStyle = styles.deco;
    }
    for (let i = 0; i < 3; i++) {
      c.fillRect(110 + i * 14, 24, 6, H - 48);
      c.fillRect(W - 128 - i * 14, 24, 6, H - 48);
    }
    c.fillStyle = styles.fg;
    c.font = `italic bold ${Math.round(H * 0.6)}px Georgia, 'Times New Roman', serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.shadowColor = "rgba(0,0,0,0.45)";
    c.shadowBlur = 6;
    c.fillText(text, W / 2, H / 2 + 4);
  });
}

function signTexture(scene: Scene, text: string): DynamicTexture {
  return canvasTex(scene, "cpSign", 1024, 128, (c) => {
    c.fillStyle = "#07090c";
    c.fillRect(0, 0, 1024, 128);
    // LED dot grid look
    c.fillStyle = "rgba(255,190,80,0.08)";
    for (let y = 4; y < 128; y += 8) for (let x = 4; x < 1024; x += 8) c.fillRect(x, y, 3, 3);
    c.fillStyle = "#ffc24a";
    c.shadowColor = "#ff9d00";
    c.shadowBlur = 18;
    c.font = "bold 78px 'Segoe UI', Arial, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(`▶ ${text} ◀`, 512, 68);
  });
}

/** Repeating chevrons pointing along +v (the driving direction), with alpha. */
function chevronTexture(scene: Scene): DynamicTexture {
  const tex = canvasTex(
    scene,
    "cpChevrons",
    128,
    128,
    (c) => {
      c.clearRect(0, 0, 128, 128);
      c.fillStyle = "rgba(255,200,70,0.95)";
      c.beginPath();
      // A chevron pointing to v = 1 (the top of the canvas is v = 1).
      c.moveTo(14, 112);
      c.lineTo(64, 40);
      c.lineTo(114, 112);
      c.lineTo(88, 112);
      c.lineTo(64, 78);
      c.lineTo(40, 112);
      c.closePath();
      c.fill();
    },
    true,
  );
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.vScale = 2;
  return tex;
}

/** A row of bulbs for the chase lights under the checkpoint beam. */
function marqueeTexture(scene: Scene): DynamicTexture {
  const tex = canvasTex(
    scene,
    "cpMarquee",
    128,
    32,
    (c) => {
      c.clearRect(0, 0, 128, 32);
      for (let i = 0; i < 4; i++) {
        const on = i === 0;
        const g = c.createRadialGradient(16 + i * 32, 16, 1, 16 + i * 32, 16, 13);
        g.addColorStop(0, on ? "rgba(255,255,230,1)" : "rgba(255,190,80,0.9)");
        g.addColorStop(1, "rgba(255,150,0,0)");
        c.fillStyle = g;
        c.fillRect(i * 32, 0, 32, 32);
      }
    },
    true,
  );
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  return tex;
}
