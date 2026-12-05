import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, Vector3 } from "@babylonjs/core";
import type { TrackSpline } from "../tracks/TrackSpline";
import { lookRotation } from "../core/MathUtil";

/** Coin kinds, cheapest first. The gem is rare and sits on the inside of tight corners. */
export const COIN_KINDS = [
  { name: "bronze", value: 10, color: new Color3(0.8, 0.45, 0.2), size: 0.78 },
  { name: "silver", value: 25, color: new Color3(0.86, 0.88, 0.92), size: 0.84 },
  { name: "gold", value: 50, color: new Color3(1.0, 0.74, 0.16), size: 0.94 },
  { name: "gem", value: 200, color: new Color3(0.1, 0.95, 0.5), size: 0.9 },
] as const;
export type CoinKind = 0 | 1 | 2 | 3;

interface Coin {
  kind: CoinKind;
  index: number;
  pos: Vector3;
  phase: number;
  /** Race time it was picked up (-1 = still there) */
  takenAt: number;
}

export interface BoostPad {
  /** First and last spline sample the pad covers */
  k0: number;
  k1: number;
  /** Lateral offset of its centre (m, + = right) */
  lat: number;
  halfWidth: number;
}

/** Seconds of push a boost pad gives */
export const BOOST_TIME = 1.8;

const COIN_HEIGHT = 0.95;
const PAD_LENGTH = 7;
const PAD_WIDTH = 3.4;

/** Small deterministic RNG so a track always has the same layout. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/**
 * Boost pads on the straights and coins along the road. Coins are only for
 * the player: picked up by driving through them, they come back each lap and
 * are paid out as credits at the end of the race. Boost pads push any car
 * that drives over them.
 */
export class Pickups {
  readonly pads: BoostPad[] = [];
  /** Spline sample ranges taken by pads and coins (other features keep clear) */
  readonly used: [number, number][] = [];
  private readonly coins: Coin[] = [];
  /** Coins by spline sample, for a cheap nearby lookup */
  private readonly byIndex: number[][];
  private readonly coinMeshes: Mesh[] = [];
  private readonly coinMatrices: Float32Array[] = [];
  private readonly coinSlots: number[][] = [[], [], [], []];
  private readonly padMat: PBRMaterial;
  private readonly padTex: DynamicTexture;
  private readonly padMeshes: Mesh[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly mats: PBRMaterial[] = [];
  private clock = 0;
  /** Value picked up and not yet paid out */
  unbanked = 0;
  /** Count and value picked up this race */
  collectedCount = 0;
  collectedValue = 0;

  constructor(
    readonly scene: Scene,
    private readonly spline: TrackSpline,
    seed: string,
  ) {
    const n = spline.count;
    this.byIndex = Array.from({ length: n }, () => []);
    const rand = rng(seed);
    const S = (k: number) => spline.sample(((k % n) + n) % n);
    // Turn direction and sharpness at each sample (from the tangent change 16 m ahead).
    const turn = (k: number) => {
      const a = S(k);
      const b = S(k + 8);
      return (b.tangent.x - a.tangent.x) * a.right.x + (b.tangent.z - a.tangent.z) * a.right.z;
    };
    // Keep the start/finish area and the grid clear.
    const first = Math.round(40 / spline.spacing);
    const last = n - Math.round(110 / spline.spacing);
    const used = this.used;
    const free = (k0: number, k1: number) => used.every(([a, b]) => k1 < a || k0 > b);

    // ---- Boost pads where a long straight begins.
    const padSamples = Math.ceil(PAD_LENGTH / spline.spacing);
    const straight = (k: number, len: number, limit: number) => {
      for (let j = 0; j < len; j++) if (Math.abs(turn(k + j)) > limit) return false;
      return true;
    };
    for (const limit of [0.05, 0.1]) {
      const gap = Math.round(260 / spline.spacing);
      for (let k = first; k < last - padSamples; k++) {
        if (this.pads.some((p) => Math.abs(p.k0 - k) < gap)) continue;
        if (!straight(k, Math.round(90 / spline.spacing), limit)) continue;
        const w = S(k).width;
        const lat = [-0.22, 0, 0.22][Math.floor(rand() * 3)] * w;
        this.pads.push({ k0: k, k1: k + padSamples, lat, halfWidth: PAD_WIDTH / 2 });
        used.push([k - 6, k + padSamples + 6]);
        k += gap;
      }
      if (this.pads.length >= 2) break;
    }

    // ---- Coin rows, a mix of values.
    const step = Math.round(150 / spline.spacing);
    for (let k = first + Math.round(rand() * 20); k < last - 20; k += step + Math.round(rand() * 30)) {
      const r = rand();
      const kind: CoinKind = r < 0.55 ? 0 : r < 0.85 ? 1 : 2;
      const count = [7, 5, 4][kind];
      const spacingK = 2; // 4 m between coins
      if (!free(k, k + count * spacingK)) continue;
      const w = S(k).width;
      let lat = (rand() - 0.5) * 0.6 * w;
      const drift = (rand() - 0.5) * 1.4;
      for (let j = 0; j < count; j++) {
        lat = Math.max(-0.38 * w, Math.min(0.38 * w, lat + (j ? drift : 0)));
        this.addCoin(kind, k + j * spacingK, lat);
      }
      used.push([k, k + count * spacingK]);
    }
    // ---- Gems on the inside of the sharpest corners (worth a tight line).
    const corners: [number, number][] = [];
    for (let k = first; k < last; k++) corners.push([k, turn(k)]);
    corners.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    let gems = 0;
    for (const [k, t] of corners) {
      if (gems >= 2 || Math.abs(t) < 0.15) break;
      const apex = k + 4;
      if (!free(apex - 12, apex + 12)) continue;
      const w = S(apex).width;
      this.addCoin(3, apex, Math.sign(t) * 0.36 * w); // turn < 0 is a left-hander: inside = left
      used.push([apex - 12, apex + 12]);
      gems++;
    }

    // ---- Meshes: one thin-instanced mesh per coin kind.
    for (let kind = 0; kind < 4; kind++) {
      const def = COIN_KINDS[kind];
      const mat = new PBRMaterial(`coin_${def.name}`, scene);
      mat.albedoColor = def.color.toLinearSpace();
      mat.metallic = kind === 3 ? 0.2 : 1;
      mat.roughness = kind === 3 ? 0.05 : 0.22;
      mat.emissiveColor = def.color.scale(kind === 3 ? 0.55 : 0.32);
      this.mats.push(mat);
      let mesh: Mesh;
      if (kind === 3) {
        mesh = MeshBuilder.CreatePolyhedron(`gem`, { type: 1, size: def.size * 0.5 }, scene);
        mesh.scaling.y = 1.5;
        mesh.bakeCurrentTransformIntoVertices();
      } else {
        const disc = MeshBuilder.CreateCylinder(`coin`, { diameter: def.size, height: 0.11, tessellation: 28 }, scene);
        const rim = MeshBuilder.CreateTorus(`coinRim`, { diameter: def.size * 0.96, thickness: 0.1, tessellation: 28 }, scene);
        const star = MeshBuilder.CreateCylinder(`coinMark`, { diameter: def.size * 0.42, height: 0.14, tessellation: 5 }, scene);
        mesh = Mesh.MergeMeshes([disc, rim, star], true)!;
        // Stand the coin up: its face looks along z, it spins about y.
        mesh.bakeTransformIntoVertices(Matrix.RotationX(Math.PI / 2));
      }
      mesh.name = `coins_${def.name}`;
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      const slots = this.coins.map((c, i) => [c, i] as const).filter(([c]) => c.kind === kind).map(([, i]) => i);
      this.coinSlots[kind] = slots;
      const buf = new Float32Array(Math.max(1, slots.length) * 16);
      this.coinMatrices.push(buf);
      mesh.thinInstanceSetBuffer("matrix", buf, 16, false);
      if (!slots.length) mesh.setEnabled(false);
      this.coinMeshes.push(mesh);
      this.meshes.push(mesh);
    }

    // ---- Boost pads: glowing chevrons that scroll forward.
    this.padTex = new DynamicTexture("boostPad", { width: 128, height: 256 }, scene, true);
    const g = this.padTex.getContext() as CanvasRenderingContext2D;
    g.fillStyle = "#101418";
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = "#ffb300";
    g.lineWidth = 8;
    g.strokeRect(4, 4, 120, 248);
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let i = 0; i < 3; i++) {
      // Chevrons point to v = 0, which is the front of the pad.
      const y = 30 + i * 80;
      g.strokeStyle = i === 1 ? "#ffe066" : "#ff8f00";
      g.lineWidth = 18;
      g.beginPath();
      g.moveTo(18, y + 50);
      g.lineTo(64, y);
      g.lineTo(110, y + 50);
      g.stroke();
    }
    this.padTex.update();
    this.padTex.wrapV = 1;
    this.padMat = new PBRMaterial("boostPadMat", scene);
    this.padMat.albedoColor = new Color3(0.2, 0.2, 0.2);
    this.padMat.albedoTexture = this.padTex;
    this.padMat.emissiveTexture = this.padTex;
    this.padMat.emissiveColor = new Color3(1.6, 1.3, 1.0);
    this.padMat.metallic = 0;
    this.padMat.roughness = 0.5;
    this.padMat.zOffset = -3;
    this.mats.push(this.padMat);
    for (const p of this.pads) {
      const mid = S(Math.round((p.k0 + p.k1) / 2));
      const pad = MeshBuilder.CreateGround("boostPad", { width: PAD_WIDTH, height: PAD_LENGTH }, scene);
      const right = new Vector3(mid.right.x, mid.right.y, mid.right.z);
      const up = new Vector3(mid.up.x, mid.up.y, mid.up.z);
      pad.position = new Vector3(mid.pos.x, mid.pos.y, mid.pos.z).add(right.scale(p.lat)).add(up.scale(0.035));
      pad.rotationQuaternion = lookRotation(new Vector3(-mid.tangent.x, -mid.tangent.y, -mid.tangent.z), up);
      pad.material = this.padMat;
      pad.isPickable = false;
      pad.freezeWorldMatrix();
      this.padMeshes.push(pad);
      this.meshes.push(pad);
    }
    this.updateCoins(0);
  }

  private addCoin(kind: CoinKind, k: number, lat: number): void {
    const n = this.spline.count;
    const index = ((k % n) + n) % n;
    const s = this.spline.sample(index);
    const pos = new Vector3(
      s.pos.x + s.right.x * lat + s.up.x * COIN_HEIGHT,
      s.pos.y + s.right.y * lat + s.up.y * COIN_HEIGHT,
      s.pos.z + s.right.z * lat + s.up.z * COIN_HEIGHT,
    );
    this.byIndex[index].push(this.coins.length);
    this.coins.push({ kind, index, pos, phase: index * 0.37, takenAt: -1 });
  }

  get coinCount(): number {
    return this.coins.length;
  }

  /** Total value of one lap's coins. */
  get lapValue(): number {
    return this.coins.reduce((s, c) => s + COIN_KINDS[c.kind].value, 0);
  }

  /** Boost pad under a car at this spline sample and lateral offset, if any. */
  padAt(index: number, lateral: number): BoostPad | null {
    const n = this.spline.count;
    for (const p of this.pads) {
      const d = (((index - p.k0) % n) + n) % n;
      if (d <= p.k1 - p.k0 && Math.abs(lateral - p.lat) < p.halfWidth + 0.4) return p;
    }
    return null;
  }

  /**
   * Picks up the coins within `radius` of the car (centre at `pos`, near
   * spline sample `index`). Returns the kinds picked up.
   */
  collect(pos: Vector3, index: number, radius: number, time: number): CoinKind[] {
    const n = this.spline.count;
    let got: CoinKind[] | null = null;
    const r2 = radius * radius;
    for (let d = -2; d <= 2; d++) {
      for (const i of this.byIndex[(((index + d) % n) + n) % n]) {
        const c = this.coins[i];
        if (c.takenAt >= 0) continue;
        if (Vector3.DistanceSquared(c.pos, pos) > r2) continue;
        c.takenAt = time;
        const v = COIN_KINDS[c.kind].value;
        this.unbanked += v;
        this.collectedValue += v;
        this.collectedCount++;
        (got ??= []).push(c.kind);
      }
    }
    return got ?? [];
  }

  /** A new lap: every coin is back. */
  respawn(): void {
    for (const c of this.coins) c.takenAt = -1;
  }

  /** Pays out what was picked up: returns the value and clears it. */
  bank(): number {
    const v = this.unbanked;
    this.unbanked = 0;
    return v;
  }

  /** Spin and bob the coins, play the pick-up pop, scroll the pads. */
  update(dt: number, time: number): void {
    this.clock += dt;
    this.padTex.vOffset = (this.clock * 1.6) % 1;
    this.updateCoins(time);
  }

  private updateCoins(time: number): void {
    const m = new Matrix();
    const q = new Quaternion();
    const s = new Vector3();
    const p = new Vector3();
    for (let kind = 0; kind < 4; kind++) {
      const slots = this.coinSlots[kind];
      if (!slots.length) continue;
      const buf = this.coinMatrices[kind];
      for (let j = 0; j < slots.length; j++) {
        const c = this.coins[slots[j]];
        let scale = 1;
        let lift = Math.sin(this.clock * 2.2 + c.phase) * 0.12;
        let spin = this.clock * 3 + c.phase;
        if (c.takenAt >= 0) {
          // Pop up, spin fast and shrink away.
          const a = (time - c.takenAt) / 0.35;
          scale = a >= 1 ? 0 : 1 - a;
          lift += a * 1.6;
          spin += a * 12;
        }
        Quaternion.RotationYawPitchRollToRef(spin, 0, 0, q);
        s.setAll(scale);
        p.set(c.pos.x, c.pos.y + lift, c.pos.z);
        Matrix.ComposeToRef(s, q, p, m);
        m.copyToArray(buf, j * 16);
      }
      this.coinMeshes[kind].thinInstanceBufferUpdated("matrix");
    }
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    for (const m of this.mats) m.dispose();
    this.padTex.dispose();
  }
}
