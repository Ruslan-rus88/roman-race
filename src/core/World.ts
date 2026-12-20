import { AbstractEngine, PhysicsBody, Scene, Texture, Vector3, HavokPlugin, type PhysicsEngineV2 as PhysicsEngine } from "@babylonjs/core";
import { ownLight, type TrackDef, type TimeOfDay, type Weather } from "../tracks/TrackDefinitions";
import { WeatherFx } from "../graphics/Weather";
import { Color3, PBRMaterial } from "@babylonjs/core";
import { TrackSpline } from "../tracks/TrackSpline";
import { buildTrack, type BuiltTrack } from "../tracks/TrackBuilder";
import { buildTerrain, type BuiltTerrain } from "../tracks/Terrain";
import { decorate } from "../tracks/Decorator";
import { Environment } from "../graphics/Environment";
import type { QualityPreset } from "../graphics/Quality";
import { RacingLine } from "../ai/RacingLine";
import { RaceCamera } from "../graphics/Cameras";
import { PostFX } from "../graphics/PostFX";
import { Trackside } from "../tracks/Trackside";
import { Antarctica } from "../tracks/Antarctica";
import { Volcano } from "../tracks/Volcano";
import { Ocean } from "../tracks/Ocean";
import { Space, spaceFloor } from "../tracks/Space";
import { buildSpaceTrack } from "../tracks/SpaceTrack";
import { Forest, forestSites } from "../tracks/Forest";
import { forestLayout, type ForestLayout } from "../tracks/ForestLayout";
import { buildSkyTrack } from "../tracks/SkyTrack";
import { Unicorns } from "../tracks/Unicorns";
import { Pyramids, pyramidSites } from "../tracks/Pyramids";
import { SandDrifts } from "../tracks/SandDrifts";
import { SkidMarks, Sparks, createParticleTexture } from "../graphics/Effects";
import type { SurfaceId } from "../physics/Surfaces";
import type { CarVisual } from "../vehicles/CarVisual";
import type { TransformNode } from "@babylonjs/core";

/** Headlight beam direction in car space: ahead, tilted a little towards the road. */
const HEAD_DIR = new Vector3(0, -0.07, 1).normalize();

export const PHYSICS_DT = 1 / 120;

/** Everything that makes up one loaded track: scene, physics, geometry, lighting. */
export class World {
  physics!: PhysicsEngine;
  spline!: TrackSpline;
  line!: RacingLine;
  track!: BuiltTrack;
  terrain!: BuiltTerrain;
  env!: Environment;
  camera!: RaceCamera;
  post!: PostFX;
  skids!: SkidMarks;
  sparks!: Sparks;
  particleTexture!: Texture;
  weatherFx!: WeatherFx;
  trackside!: Trackside;
  /** Wildlife and ice (Antarctica only) */
  fauna: Antarctica | null = null;
  /** Lava, fire and smoke (Volcano only) */
  volcano: Volcano | null = null;
  /** The glass tube and the sea round it (Ocean only) */
  ocean: Ocean | null = null;
  /** Planets, bubbles, ships and rockets (Space only) */
  space: Space | null = null;
  /** Cabins, deer, grass on the road and the fallen trees (Forest only) */
  forest: Forest | null = null;
  /** Where the fallen trees and the grass on the road are (Forest only) */
  forestLayout: ForestLayout | null = null;
  /** Cloud islands, the rainbow and the flying unicorns (Unicorns only) */
  unicorns: Unicorns | null = null;
  /** Pyramids, sphinxes, statues and eagles (Pyramids only) */
  pyramids: Pyramids | null = null;
  /** Sand blown over the road (Pyramids only) */
  sand: SandDrifts | null = null;

  private constructor(
    readonly engine: AbstractEngine,
    readonly scene: Scene,
    readonly def: TrackDef,
    readonly timeOfDay: TimeOfDay,
    readonly weather: Weather,
    readonly quality: QualityPreset,
  ) {}

  static async create(
    engine: AbstractEngine,
    def: TrackDef,
    timeOfDay: TimeOfDay,
    weather: Weather,
    quality: QualityPreset,
    havok: unknown,
    progress: (fraction: number, label: string) => Promise<void>,
  ): Promise<World> {
    const scene = new Scene(engine);
    scene.skipPointerMovePicking = true;
    scene.autoClear = true;
    const w = new World(engine, scene, def, timeOfDay, weather, quality);

    await progress(0.05, "Starting physics");
    const plugin = new HavokPlugin(false, havok);
    scene.enablePhysics(new Vector3(0, -9.81, 0), plugin);
    const physics = scene.getPhysicsEngine() as PhysicsEngine;
    physics.setTimeStep(PHYSICS_DT);
    // We step the physics ourselves at a fixed 120 Hz (see Game loop).
    scene.physicsEnabled = false;
    w.physics = physics;

    await progress(0.12, "Tracing the circuit");
    const spline = new TrackSpline(def.points, def.width, 2);
    w.spline = spline;
    // Forest: the racing line goes round the fallen trees.
    const layout = def.environment.forest ? forestLayout(spline, def.key) : null;
    w.forestLayout = layout;
    const line = new RacingLine(spline, 1.6, layout?.blocks ?? []);
    w.line = line;

    await progress(0.25, "Lighting the sky");
    const env = new Environment(scene, def.environment, timeOfDay, quality, weather);
    w.env = env;
    const camera = new RaceCamera(scene);
    scene.activeCamera = camera.camera;
    camera.camera.maxZ = quality.viewDistance * 3;
    w.camera = camera;

    await progress(0.38, "Laying the asphalt");
    const inSpace = !!def.environment.space;
    const inSky = !!def.environment.sky;
    const spaceTrack = inSpace ? buildSpaceTrack(scene, def, spline, quality) : null;
    const track = spaceTrack ?? (inSky ? buildSkyTrack(scene, def, spline, quality) : buildTrack(scene, def, spline, quality));
    w.track = track;
    w.trackside = new Trackside(scene, def, spline);

    await progress(0.55, inSpace ? "Rolling out the road to the Moon" : inSky ? "Laying the road on the clouds" : "Shaping the coast");
    const terrain = inSpace || inSky ? spaceFloor(scene) : buildTerrain(scene, def, spline, quality.terrainResolution);
    w.terrain = terrain;
    camera.groundAt = terrain.heightAt;

    const polar = def.environment.fauna === "penguins";
    const volcanic = def.environment.lavaLevel !== undefined;
    const undersea = def.environment.waterSurface !== undefined;
    const egypt = !!def.environment.pyramids;
    await progress(0.75, polar ? "Waking the penguins" : volcanic ? "Cooling the basalt" : undersea ? "Growing the coral" : inSpace ? "Lighting the stars" : inSky ? "Waking the unicorns" : layout ? "Growing the forest" : egypt ? "Raising the pyramids" : "Planting the olive groves");
    const sites = layout ? forestSites(def, spline, terrain) : null;
    const monuments = egypt ? pyramidSites(def, spline, terrain) : null;
    const decor = inSpace || inSky ? { casters: [], species: {} } : decorate(scene, def, spline, terrain, quality, sites?.clearings ?? monuments?.clearings ?? []);
    if (egypt) w.sand = new SandDrifts(scene, spline, def.key);
    if (layout && sites) {
      w.forest = new Forest(scene, def, spline, terrain, quality, layout, sites, decor.species, env.darkness >= 0.5);
      for (const m of w.forest.casters) env.addShadowCaster(m, false);
    }
    if (polar) {
      w.fauna = new Antarctica(scene, def, spline, terrain, quality);
      for (const m of w.fauna.casters) env.addShadowCaster(m, false);
    }
    for (const m of track.shadowReceivers) m.receiveShadows = true;
    for (const m of track.shadowCasters) env.addShadowCaster(m, false);
    for (const m of decor.casters) env.addShadowCaster(m, false);

    await progress(0.88, "Polishing");
    w.post = new PostFX(scene, camera.camera, quality, env.lighting.exposure);
    const tex = createParticleTexture(scene);
    w.particleTexture = tex;
    if (volcanic) {
      await progress(0.92, "Pouring the lava");
      w.volcano = new Volcano(scene, def, spline, terrain, quality, tex);
    }
    if (undersea) {
      await progress(0.92, "Filling the sea");
      w.ocean = new Ocean(scene, def, spline, terrain, quality, tex, def.id);
    }
    if (spaceTrack) {
      await progress(0.92, "Fuelling the rockets");
      w.space = new Space(scene, def, spline, spaceTrack, quality, tex);
      for (const m of w.space.casters) env.addShadowCaster(m, false);
    }
    if (monuments) {
      await progress(0.92, "Carving the sphinx");
      w.pyramids = new Pyramids(scene, def, spline, quality, monuments, tex);
      for (const m of w.pyramids.casters) env.addShadowCaster(m, false);
    }
    if (inSky) {
      await progress(0.92, "Painting the rainbow");
      w.unicorns = new Unicorns(scene, def, spline, quality);
    }
    w.skids = new SkidMarks(scene, quality.skidmarkCapacity);
    w.sparks = new Sparks(scene, tex);
    w.weatherFx = new WeatherFx(scene, weather, quality, tex, env.lighting.skyColor, env.lighting.night ? 0.16 : 1);
    if (ownLight(def.environment)) w.weatherFx.hideClouds();
    // Wet roads: smoother, darker and more reflective.
    const wet = w.weatherFx.look.wetness;
    if (wet > 0) {
      for (const name of ["road", "curb"]) {
        const m = scene.getMaterialByName(name) as PBRMaterial | null;
        if (!m) continue;
        m.roughness = (m.roughness ?? 1) * (1 - 0.65 * wet);
        m.albedoColor = Color3.White().scale(1 - 0.25 * wet);
        m.environmentIntensity = m.environmentIntensity + 0.3 * wet;
      }
    }

    // Compile shaders before the first frame to avoid a hitch. Some mobile GPUs
    // never report a material as ready (a shader that fails to compile), so
    // never wait more than a few seconds: the scene renders what it can.
    const ready = await Promise.race([
      scene.whenReadyAsync().then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 12000)),
    ]);
    if (!ready) {
      const waiting = scene.meshes.filter((m) => m.isEnabled() && !m.isReady(true)).map((m) => m.name);
      console.warn(`Shaders not ready after 12 s: ${waiting.slice(0, 12).join(", ")}`);
    } else {
      // The scenery's materials never change from here on: freezing them skips
      // the per-draw readiness checks and uniform uploads (CPU time on every
      // frame). Cars, pick-ups and everything animated stay live.
      const animated = new Set([...w.trackside.animatedMaterials, ...env.animatedMaterials, ...w.weatherFx.animatedMaterials, ...(w.volcano?.animatedMaterials ?? []), ...(w.ocean?.animatedMaterials ?? []), ...(w.space?.animatedMaterials ?? []), ...(w.unicorns?.animatedMaterials ?? [])]);
      for (const m of scene.materials) if (!animated.has(m)) m.freeze();
    }
    await progress(1, "Ready");
    return w;
  }

  /** Which surface a wheel ray hit. */
  surfaceOf = (body: PhysicsBody | undefined, point?: Vector3): SurfaceId => {
    if (!body) return "asphalt";
    if (body === this.terrain.body) {
      const t = this.def.environment.terrain;
      return t === "desert" || t === "volcano" ? "dirt" : t === "antarctic" ? "snow" : t === "ocean" || t === "pyramids" ? "sand" : t === "space" || t === "sky" ? "asphalt" : "grass";
    }
    const s = this.track.surfaceOf(body);
    // Pyramids: a drift of sand on the road.
    if (this.sand && point && (s === "asphalt" || s === "curb") && this.sand.covers(point.x, point.z)) return "sandRoad";
    return this.def.environment.icyRoad && (s === "asphalt" || s === "curb") ? "iceRoad" : s;
  };

  /** What the racing surface is made of (grip for the AI, assists and lap targets). */
  get roadSurface(): SurfaceId {
    return this.def.environment.icyRoad ? "iceRoad" : "asphalt";
  }

  /** Per-frame scenery: shadows/water around the focus, weather around the camera. */
  updateEnvironment(dt: number, focus: Vector3): void {
    this.env.update(dt, focus);
    this.trackside.update(dt);
    const cam = this.scene.activeCamera;
    if (cam && this.fauna) this.fauna.update(dt, cam.globalPosition);
    if (cam && this.volcano) this.volcano.update(dt, cam.globalPosition);
    if (cam && this.ocean) this.ocean.update(dt, cam.globalPosition);
    if (cam && this.space) this.space.update(dt, cam.globalPosition);
    if (cam && this.forest) this.forest.update(dt, cam.globalPosition);
    if (cam && this.unicorns) this.unicorns.update(dt, cam.globalPosition);
    if (cam && this.pyramids) this.pyramids.update(dt, cam.globalPosition);
    if (cam) this.weatherFx.update(dt, cam.globalPosition, cam.getDirection(Vector3.Forward()));
  }

  /** Night: moves the real headlight to this car's nose (off when the car's lights are off). */
  aimHeadlight(visual: CarVisual | null): void {
    const spot = this.env.headlight;
    if (!spot) return;
    if (!visual || !visual.headlightsOn || !visual.root.isEnabled()) {
      spot.intensity = 0;
      return;
    }
    (visual.root.parent as TransformNode | null)?.computeWorldMatrix(true);
    const m = visual.root.computeWorldMatrix(true);
    Vector3.TransformCoordinatesToRef(visual.headlightPos, m, spot.position);
    Vector3.TransformNormalToRef(HEAD_DIR, m, spot.direction);
    spot.intensity = 24 * Math.max(0.85, this.env.darkness);
  }

  stepPhysics(): void {
    (this.physics as unknown as { _step: (dt: number) => void })._step(PHYSICS_DT);
  }

  dispose(): void {
    this.weatherFx?.dispose();
    this.trackside?.dispose();
    this.fauna?.dispose();
    this.volcano?.dispose();
    this.ocean?.dispose();
    this.space?.dispose();
    this.forest?.dispose();
    this.unicorns?.dispose();
    this.pyramids?.dispose();
    this.sand?.dispose();
    this.post.dispose();
    this.env.dispose();
    this.scene.dispose();
  }
}
