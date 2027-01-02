import { Color3, Color4, DynamicTexture, Matrix, Mesh, MeshBuilder, ParticleSystem, StandardMaterial, TransformNode, Vector3, type Scene, type Texture } from "@babylonjs/core";
import type { CarDef } from "../vehicles/CarDefinitions";
import type { QualityPreset } from "./Quality";

/** Light that adds to what is behind it. */
function glow(scene: Scene, name: string, color: Color3, texture: Texture): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true;
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.emissiveColor = color;
  m.alphaMode = 1; // ALPHA_ADD
  m.alpha = 0;
  m.backFaceCulling = false;
  m.disableDepthWrite = true;
  m.fogEnabled = false;
  m.opacityTexture = texture;
  return m;
}

/**
 * NEXUS R-1 flying: a stream of energy under each wheel, its light on the road
 * and sparks falling from it. Made once per car; drawn only in the air.
 */
export class FlyEffects {
  private readonly root: TransformNode;
  private readonly fade: DynamicTexture;
  private readonly streams: Mesh;
  private readonly streamMat: StandardMaterial;
  private readonly pool: Mesh;
  private readonly poolMat: StandardMaterial;
  private readonly dust: ParticleSystem;
  private readonly dustAt = new Vector3();
  private clock = 0;

  constructor(
    scene: Scene,
    /** The drawn car: the streams hang on this */
    private readonly pose: TransformNode,
    private readonly def: CarDef,
    particle: Texture,
    private readonly quality: QualityPreset,
  ) {
    const b = def.body;
    this.root = new TransformNode("flyFx", scene);
    this.root.parent = pose;
    const ready = (m: Mesh, material: StandardMaterial) => {
      m.material = material;
      m.isPickable = false;
      m.parent = this.root;
      m.setEnabled(false);
      // Shaders are built now, not in the middle of the race at the first use.
      void material.forceCompilationAsync(m).catch(() => undefined);
      return m;
    };

    // ---- A cone of light under each wheel, brightest at the top.
    this.fade = new DynamicTexture("flyFade", { width: 4, height: 64 }, scene, true);
    const g = this.fade.getContext() as unknown as CanvasRenderingContext2D;
    const k = g.createLinearGradient(0, 0, 0, 64);
    k.addColorStop(0, "rgba(255,255,255,0.95)");
    k.addColorStop(0.4, "rgba(255,255,255,0.4)");
    k.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = k;
    g.fillRect(0, 0, 4, 64);
    this.fade.update(true);
    this.fade.hasAlpha = true;
    this.streamMat = glow(scene, "flyStream", new Color3(0.25, 0.75, 1), this.fade);
    const side = def.track * 0.42;
    const cones: Mesh[] = [];
    for (const x of [-side, side]) for (const z of [def.wheelbase * (1 - def.frontWeight), -def.wheelbase * def.frontWeight]) {
      const c = MeshBuilder.CreateCylinder("flyCone", { diameterTop: 0.34, diameterBottom: 0.72, height: 1, tessellation: 14, cap: Mesh.NO_CAP }, scene);
      c.bakeTransformIntoVertices(Matrix.Translation(x, -0.5, z));
      cones.push(c);
    }
    this.streams = ready(Mesh.MergeMeshes(cones, true)!, this.streamMat);
    this.streams.position.y = -def.cogHeight + 0.22;

    // ---- Their light on the road.
    this.poolMat = glow(scene, "flyPool", new Color3(0.12, 0.42, 1), particle);
    this.poolMat.zOffset = -3;
    this.pool = ready(MeshBuilder.CreateGround("flyPool", { width: b.width * 2.1, height: b.length * 1.35 }, scene), this.poolMat);

    // ---- Sparks falling from them.
    const d = (this.dust = new ParticleSystem("flyDust", Math.max(30, Math.round(160 * quality.particles)), scene));
    d.particleTexture = particle;
    d.emitter = this.dustAt;
    d.blendMode = ParticleSystem.BLENDMODE_ADD;
    d.emitRate = 0;
    d.updateSpeed = 1 / 60;
    d.minEmitBox.set(-0.9, 0, -0.9);
    d.maxEmitBox.set(0.9, 0.1, 0.9);
    d.direction1.set(-0.6, -3.4, -0.6);
    d.direction2.set(0.6, -1.4, 0.6);
    d.minSize = 0.05;
    d.maxSize = 0.14;
    d.minLifeTime = 0.3;
    d.maxLifeTime = 0.8;
    d.color1 = new Color4(0.3, 0.8, 1, 1);
    d.color2 = new Color4(0.3, 0.45, 1, 1);
    d.colorDead = new Color4(0.1, 0.1, 0.8, 0);
    d.start();
  }

  /** Every frame. `fold`: 0 (on its wheels) .. 1 (flying); `height`: how high the car hangs (m). */
  update(dt: number, fold: number, height: number): void {
    const t = (this.clock += dt);
    const up = fold > 0.02;
    if (this.streams.isEnabled(false) !== up) {
      this.streams.setEnabled(up);
      this.pool.setEnabled(up);
    }
    this.dust.emitRate = up ? 110 * fold * this.quality.particles : 0;
    if (!up) return;
    const flicker = 0.85 + 0.15 * Math.sin(t * 31) * Math.sin(t * 17);
    this.streamMat.alpha = 0.75 * fold * flicker;
    this.streams.scaling.y = Math.min(2.4, height + 0.2) * (0.92 + 0.08 * Math.sin(t * 23));
    this.pool.position.y = -this.def.cogHeight - height + 0.06;
    this.poolMat.alpha = fold * 0.75 * flicker * Math.max(0.3, 1 - height / 9);
    this.dustAt.copyFrom(this.pose.position);
    this.dustAt.y -= this.def.cogHeight;
  }

  /** Off at once (the car was put back on the road). */
  clear(): void {
    this.dust.emitRate = 0;
    this.streams.setEnabled(false);
    this.pool.setEnabled(false);
  }

  dispose(): void {
    this.dust.dispose(false); // (the texture is the world's)
    for (const m of [this.streams, this.pool]) m.dispose();
    for (const m of [this.streamMat, this.poolMat]) m.dispose(false, false);
    this.fade.dispose();
    this.root.dispose();
  }
}
