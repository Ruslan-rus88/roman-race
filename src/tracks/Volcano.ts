import { Color4, Material, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Scene, ShaderMaterial, Texture, Vector3, VertexData } from "@babylonjs/core";
import { mulberry32 } from "../core/Noise";
import type { TrackDef } from "./TrackDefinitions";
import type { TrackSpline } from "./TrackSpline";
import { VOLCANO_CONE, type BuiltTerrain } from "./Terrain";
import type { QualityPreset } from "../graphics/Quality";
import { createLavaMaterial, updateLava } from "../graphics/Lava";
import { createFireMaterial } from "../game/Hazards";

/** A cross-section point of a strip beside the road: metres beyond the barrier, metres above the road edge. */
interface Profile {
  out: number;
  h: number;
}

/** Lava river beside the road: from just past the barrier to the rocky rim. */
const RIVER: Profile[] = [
  { out: 0.9, h: -0.55 },
  { out: 4.6, h: -0.6 },
  { out: 8.6, h: -0.55 },
];
/** Rim between the river and the lava lake. */
const RIM: Profile[] = [
  { out: 8.3, h: -0.75 },
  { out: 9.0, h: 0.25 },
  { out: 10.0, h: 0.35 },
  { out: 12.5, h: -3.6 },
];

/**
 * Scenery inside the volcano:
 * - a lake of lava filling the crater, slowly turning round the cone;
 * - rivers of lava flowing beside the road on both sides, behind a rocky rim;
 * - lava falls pouring down the crater walls and down the sides of the cone;
 * - fire everywhere: on the rims, on the islands and on the lava itself;
 * - a column of smoke from the cone, which erupts now and then;
 * - embers rising and ash drifting round the camera.
 */
export class Volcano {
  readonly meshes: Mesh[] = [];
  /** Changed every frame: never frozen */
  readonly animatedMaterials: Material[] = [];
  private readonly lavaMats: ShaderMaterial[] = [];
  private readonly fireMat: ShaderMaterial;
  private readonly systems: ParticleSystem[] = [];
  private readonly bombs: ParticleSystem;
  private readonly emberCentre = new Vector3();
  private time = 0;
  private nextEruption = 6;

  constructor(
    readonly scene: Scene,
    def: TrackDef,
    private readonly spline: TrackSpline,
    terrain: BuiltTerrain,
    q: QualityPreset,
    particleTexture: Texture,
  ) {
    const lava = def.environment.lavaLevel ?? 0;
    const rnd = mulberry32(7171);
    const density = Math.max(0.4, q.vegetationScale);
    const wallLat = (w: number) => w / 2 + def.runoff - 0.2;
    const lavaMat = (name: string, speed: number, scale: number, alongUv: boolean) => {
      const m = createLavaMaterial(scene, q.tier, name, { speed, scale, alongUv });
      this.lavaMats.push(m);
      this.animatedMaterials.push(m);
      return m;
    };

    // ---- The lake: one big plane, the shader does the flow.
    const lake = MeshBuilder.CreateGround("lavaLake", { width: 2000, height: 2000, subdivisions: 1 }, scene);
    lake.position.y = lava;
    lake.material = lavaMat("lavaLakeMat", 0.7, 0.11, false);
    this.add(lake);

    // ---- Rivers beside the road and the rim that holds them in.
    const riverMat = lavaMat("lavaRiverMat", -1.3, 0.32, true);
    const rimMat = new PBRMaterial("lavaRimMat", scene);
    rimMat.albedoColor.set(0.06, 0.05, 0.045);
    rimMat.emissiveColor.set(0.05, 0.012, 0.004);
    rimMat.metallic = 0;
    rimMat.roughness = 0.92;
    rimMat.backFaceCulling = false;
    rimMat.twoSidedLighting = true;
    const tm = scene.getMaterialByName("terrainMat") as PBRMaterial | null;
    if (tm?.bumpTexture) rimMat.bumpTexture = tm.bumpTexture;
    for (const side of [-1, 1]) {
      this.add(this.strip(`lavaRiver${side}`, side, RIVER, wallLat, riverMat)).receiveShadows = false;
      const rim = this.add(this.strip(`lavaRim${side}`, side, RIM, wallLat, rimMat));
      rim.receiveShadows = true;
    }

    // ---- Lava falls down the crater walls, rivulets down the cone.
    const fallMat = lavaMat("lavaFallMat", 7, 0.14, true);
    // Falling lava is thin and fresh: hotter, less crust.
    fallMat.setFloat("heat", 1.5);
    const falls = 10;
    for (let i = 0; i < falls; i++) {
      const a = (i / falls) * Math.PI * 2 + rnd() * 0.4;
      this.addFall(terrain, a, 920, 440, 12 + rnd() * 16, lava, fallMat, `lavaFall${i}`);
    }
    const c = VOLCANO_CONE;
    const ventY = terrain.heightAt(c.x, c.z);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rnd() * 0.5;
      this.addFall(terrain, a, 0, c.radius + 30, 4 + rnd() * 4, lava, fallMat, `coneFlow${i}`, c, c.vent * 0.9);
    }
    // The glowing pool in the vent.
    const vent = MeshBuilder.CreateDisc("ventLava", { radius: c.vent * 0.95, tessellation: 32 }, scene);
    vent.rotation.x = Math.PI / 2;
    vent.position.set(c.x, ventY + 3, c.z);
    vent.material = lake.material;
    this.add(vent);

    // ---- Fire: one mesh of crossed flame quads (one draw call).
    this.fireMat = createFireMaterial(scene, q.tier, "volcanoFire");
    this.animatedMaterials.push(this.fireMat);
    const flames: [Vector3, number, number][] = [];
    const spacing = 15 / density;
    for (const side of [-1, 1]) {
      for (let d = rnd() * spacing; d < spline.length; d += spacing * (0.6 + rnd() * 0.8)) {
        const s = spline.samples[Math.floor(d / spline.spacing) % spline.count];
        const flat = Math.hypot(s.right.x, s.right.z) || 1;
        const out = wallLat(s.width) + 9.5 + rnd() * 0.5;
        const edgeY = s.pos.y + (s.right.y / flat) * (side * s.width) / 2;
        flames.push([new Vector3(s.pos.x + (s.right.x / flat) * out * side, edgeY + 0.15, s.pos.z + (s.right.z / flat) * out * side), 0.8 + rnd() * 1.2, 1.4 + rnd() * 2.4]);
      }
    }
    // On the islands and the lava, away from the road.
    for (let tries = 0; tries < 3000 && flames.length < 700 * density; tries++) {
      const r = 60 + Math.sqrt(rnd()) * 520;
      const a = rnd() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const near = spline.distanceToCenter(x, z, 40);
      if (near.index >= 0) continue;
      const g = terrain.heightAt(x, z);
      if (g > lava + 40) continue;
      const big = rnd() < 0.15;
      flames.push([new Vector3(x, Math.max(g, lava) - 0.2, z), big ? 3 + rnd() * 3 : 1 + rnd() * 2, big ? 6 + rnd() * 8 : 2 + rnd() * 3]);
    }
    // A ring of fire round the vent.
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const x = c.x + Math.cos(a) * c.vent * 1.05;
      const z = c.z + Math.sin(a) * c.vent * 1.05;
      flames.push([new Vector3(x, terrain.heightAt(x, z) - 0.5, z), 4 + rnd() * 3, 7 + rnd() * 6]);
    }
    this.add(this.flameMesh(flames, rnd)).material = this.fireMat;

    // ---- Smoke from the cone, lava bombs when it erupts.
    const top = new Vector3(c.x, ventY + 4, c.z);
    const smoke = new ParticleSystem("volcanoSmoke", Math.round(160 * q.particles) + 40, scene);
    smoke.particleTexture = particleTexture;
    smoke.emitter = top;
    smoke.minEmitBox = new Vector3(-c.vent * 0.6, 0, -c.vent * 0.6);
    smoke.maxEmitBox = new Vector3(c.vent * 0.6, 4, c.vent * 0.6);
    smoke.minSize = 22;
    smoke.maxSize = 46;
    smoke.minLifeTime = 12;
    smoke.maxLifeTime = 18;
    smoke.emitRate = 10 * Math.max(0.5, q.particles);
    smoke.minEmitPower = 5;
    smoke.maxEmitPower = 10;
    smoke.direction1 = new Vector3(-0.3, 1, -0.2);
    smoke.direction2 = new Vector3(0.4, 1.4, 0.3);
    smoke.gravity = new Vector3(0.6, 0.2, 0.3);
    smoke.color1 = new Color4(0.42, 0.14, 0.06, 0.55);
    smoke.color2 = new Color4(0.16, 0.12, 0.11, 0.5);
    smoke.colorDead = new Color4(0.06, 0.05, 0.05, 0);
    smoke.minAngularSpeed = -0.2;
    smoke.maxAngularSpeed = 0.2;
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.preWarmCycles = 120;
    smoke.preWarmStepOffset = 10;
    this.start(smoke);

    const bombs = (this.bombs = new ParticleSystem("lavaBombs", Math.round(300 * q.particles) + 60, scene));
    bombs.particleTexture = particleTexture;
    bombs.emitter = top;
    bombs.minEmitBox = new Vector3(-6, 0, -6);
    bombs.maxEmitBox = new Vector3(6, 2, 6);
    bombs.minSize = 1.2;
    bombs.maxSize = 3.4;
    bombs.minLifeTime = 3;
    bombs.maxLifeTime = 6;
    bombs.minEmitPower = 22;
    bombs.maxEmitPower = 46;
    bombs.direction1 = new Vector3(-0.45, 1, -0.45);
    bombs.direction2 = new Vector3(0.45, 1.3, 0.45);
    bombs.gravity = new Vector3(0, -9.8, 0);
    bombs.color1 = new Color4(1, 0.7, 0.25, 1);
    bombs.color2 = new Color4(1, 0.3, 0.04, 1);
    bombs.colorDead = new Color4(0.3, 0.05, 0, 0);
    bombs.blendMode = ParticleSystem.BLENDMODE_ADD;
    bombs.emitRate = 0;
    bombs.manualEmitCount = 0;
    this.start(bombs);

    // ---- Embers rising and ash drifting round the camera.
    const embers = new ParticleSystem("embers", Math.round(900 * q.particles) + 100, scene);
    embers.particleTexture = particleTexture;
    embers.emitter = this.emberCentre;
    embers.minEmitBox = new Vector3(-45, -6, -45);
    embers.maxEmitBox = new Vector3(45, 10, 45);
    embers.minSize = 0.06;
    embers.maxSize = 0.2;
    embers.minLifeTime = 3;
    embers.maxLifeTime = 7;
    embers.emitRate = 160 * q.particles;
    embers.minEmitPower = 0.5;
    embers.maxEmitPower = 2;
    embers.direction1 = new Vector3(-0.6, 1, -0.6);
    embers.direction2 = new Vector3(0.6, 2, 0.6);
    embers.gravity = new Vector3(0.4, 0.35, 0.2);
    embers.color1 = new Color4(1, 0.62, 0.2, 1);
    embers.color2 = new Color4(1, 0.3, 0.05, 0.9);
    embers.colorDead = new Color4(0.4, 0.05, 0, 0);
    embers.blendMode = ParticleSystem.BLENDMODE_ADD;
    embers.preWarmCycles = 60;
    embers.preWarmStepOffset = 5;
    this.start(embers);

    const ash = new ParticleSystem("ash", Math.round(500 * q.particles) + 60, scene);
    ash.particleTexture = particleTexture;
    ash.emitter = this.emberCentre;
    ash.minEmitBox = new Vector3(-40, 8, -40);
    ash.maxEmitBox = new Vector3(40, 22, 40);
    ash.minSize = 0.08;
    ash.maxSize = 0.22;
    ash.minLifeTime = 6;
    ash.maxLifeTime = 10;
    ash.emitRate = 70 * q.particles;
    ash.minEmitPower = 0.2;
    ash.maxEmitPower = 0.8;
    ash.direction1 = new Vector3(-1, -0.6, -1);
    ash.direction2 = new Vector3(1, -0.3, 1);
    ash.gravity = new Vector3(0.3, -0.5, 0.1);
    ash.color1 = new Color4(0.35, 0.32, 0.3, 0.7);
    ash.color2 = new Color4(0.2, 0.18, 0.17, 0.6);
    ash.colorDead = new Color4(0.15, 0.14, 0.13, 0);
    ash.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ash.preWarmCycles = 60;
    ash.preWarmStepOffset = 5;
    this.start(ash);
  }

  private add(m: Mesh): Mesh {
    m.isPickable = false;
    m.alwaysSelectAsActiveMesh = m.name === "lavaLake";
    m.freezeWorldMatrix();
    this.meshes.push(m);
    return m;
  }

  private start(ps: ParticleSystem): void {
    ps.start();
    this.systems.push(ps);
  }

  /**
   * A strip along the whole lap on one side of the road, following its
   * height: `out` is measured from the barrier, `h` from the road edge.
   */
  private strip(name: string, side: number, profile: Profile[], wallLat: (w: number) => number, mat: Material): Mesh {
    const S = this.spline.samples;
    const n = S.length;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const cols = profile.length;
    for (let j = 0; j <= n; j++) {
      const s = S[j % n];
      const flat = Math.hypot(s.right.x, s.right.z) || 1;
      const rx = s.right.x / flat;
      const rz = s.right.z / flat;
      const edgeY = s.pos.y + (s.right.y / flat) * (side * s.width) / 2;
      const along = j * this.spline.spacing;
      for (const p of profile) {
        const lat = (wallLat(s.width) + p.out) * side;
        pos.push(s.pos.x + rx * lat, edgeY + p.h, s.pos.z + rz * lat);
        uv.push(p.out, along);
      }
      if (j < n) {
        for (let c = 0; c < cols - 1; c++) {
          const a = j * cols + c;
          const b = a + cols;
          if (side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1);
          else idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
    return this.mesh(name, pos, uv, idx, mat);
  }

  /**
   * A ribbon of lava running down the ground along a line from the centre
   * `o` outwards (cone) or from far out inwards (crater walls): it starts at
   * the highest point and ends in the lake.
   */
  private addFall(terrain: BuiltTerrain, angle: number, r0: number, r1: number, width: number, lava: number, mat: Material, name: string, o = { x: 0, z: 0 }, rStart = 0): void {
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const steps = 60;
    const line: { x: number; z: number; y: number }[] = [];
    const from = rStart || r0;
    for (let i = 0; i <= steps; i++) {
      const r = from + ((r1 - from) * i) / steps;
      const x = o.x + dx * r;
      const z = o.z + dz * r;
      line.push({ x, z, y: terrain.heightAt(x, z) });
    }
    // Start at the top: the crest of the wall (or the vent's rim).
    let top = 0;
    for (let i = 0; i < line.length; i++) if (line[i].y > line[top].y) top = i;
    const run = line.slice(top);
    const end = run.findIndex((p, i) => i > 2 && p.y < lava - 0.5);
    const path = end > 0 ? run.slice(0, end + 1) : run;
    if (path.length < 4) return;
    // Across the flow: horizontal, perpendicular to the line.
    const ax = -dz;
    const az = dx;
    // Towards where the lava runs, so it sits on the face (not inside it).
    const toward = r1 > from ? 1 : -1;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let dist = 0;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (i) dist += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y, p.z - path[i - 1].z);
      const t = i / (path.length - 1);
      const w = width * (0.55 + 0.45 * Math.sin(Math.min(1, t * 3) * Math.PI * 0.5)) * (1 + 0.3 * t);
      for (const f of [-1, 0, 1]) {
        const x = p.x + ax * f * w * 0.5 + dx * toward * 1.2;
        const z = p.z + az * f * w * 0.5 + dz * toward * 1.2;
        pos.push(x, terrain.heightAt(x, z) + 0.9, z);
        uv.push(f * w * 0.5, dist);
      }
      if (i < path.length - 1) {
        for (let c = 0; c < 2; c++) {
          const a = i * 3 + c;
          idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        }
      }
    }
    this.add(this.mesh(name, pos, uv, idx, mat));
  }

  /** Crossed vertical quads, each a flame: [base, half width, height]. */
  private flameMesh(flames: [Vector3, number, number][], rnd: () => number): Mesh {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (const [b, hw, h] of flames) {
      const a = rnd() * Math.PI;
      for (const turn of [0, Math.PI / 2]) {
        const cx = Math.cos(a + turn) * hw;
        const cz = Math.sin(a + turn) * hw;
        const u0 = rnd() * 60;
        const base = pos.length / 3;
        pos.push(b.x - cx, b.y, b.z - cz, b.x + cx, b.y, b.z + cz, b.x - cx, b.y + h, b.z - cz, b.x + cx, b.y + h, b.z + cz);
        const u1 = u0 + (hw * 2) / 1.6;
        uv.push(u0, 0, u1, 0, u0, 1, u1, 1);
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
    const m = this.mesh("volcanoFlames", pos, uv, idx, null);
    m.alwaysSelectAsActiveMesh = true;
    return m;
  }

  private mesh(name: string, pos: number[], uv: number[], idx: number[], mat: Material | null): Mesh {
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    vd.uvs = uv;
    vd.indices = idx;
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    vd.normals = normals;
    vd.applyToMesh(m);
    if (mat) m.material = mat;
    return m;
  }

  /** Lava flow, flames, eruptions; embers and ash follow the camera. */
  update(dt: number, camera: Vector3): void {
    this.time += dt;
    for (const m of this.lavaMats) updateLava(m, this.time, camera);
    this.fireMat.setFloat("time", this.time);
    this.emberCentre.copyFrom(camera);
    this.nextEruption -= dt;
    if (this.nextEruption <= 0) {
      this.bombs.manualEmitCount = 40 + Math.floor(Math.random() * 60);
      this.nextEruption = 7 + Math.random() * 9;
    }
  }

  dispose(): void {
    for (const ps of this.systems) ps.dispose();
    for (const m of this.meshes) m.dispose();
    for (const m of this.animatedMaterials) m.dispose();
  }
}
