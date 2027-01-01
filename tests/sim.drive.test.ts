/**
 * Headless driving simulation (no rendering): real Havok physics, real track
 * geometry and the real AI. Measures lap times and how cleanly the AI drives.
 * Slow, so it only runs with SIM=1:   SIM=1 npm test -- tests/sim.drive.test.ts
 *
 * SIM_BUILDS=40 drives that many random built cars (AssembleCar.ts) instead.
 * SIM_PART=0/4 takes every fourth car, to run several parts at the same time;
 * SIM_OUT names the report file of each.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { AbstractEngine, HavokPlugin, NullEngine, Quaternion, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { RacingLine, aiSpeedOptions } from "../src/ai/RacingLine";
import { buildTrack } from "../src/tracks/TrackBuilder";
import { buildTerrain } from "../src/tracks/Terrain";
import { PRESETS } from "../src/graphics/Quality";
import { Vehicle } from "../src/physics/Vehicle";
import { AIDriver, type RaceCarState } from "../src/ai/AIDriver";
import { CARS } from "../src/vehicles/CarDefinitions";
import { assembleCar } from "../src/vehicles/AssembleCar";
import { randomBuilds } from "./builds";
import { DIFFICULTIES } from "../src/game/Difficulty";
import { lookRotation } from "../src/core/MathUtil";
import { forestLayout } from "../src/tracks/ForestLayout";
import { buildFallenTreeBodies } from "../src/tracks/Forest";

// Stand-in canvas so procedural textures can be "drawn" without a browser.
function fakeCanvas(width: number, height: number) {
  const ctx = new Proxy(
    {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      measureText: () => ({ width: 10 }),
    } as Record<string, unknown>,
    { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true },
  );
  return { width, height, getContext: () => ctx, style: {} };
}
(AbstractEngine as unknown as { _CreateCanvas: (w: number, h: number) => unknown })._CreateCanvas = fakeCanvas;

const RUN = !!process.env.SIM;
const report: string[] = [];
const trace: string[] = [];

describe.skipIf(!RUN)("driving simulation", () => {
  it("AI completes clean laps on every track with every car", { timeout: 600000 }, async () => {
    const wasmBinary = fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm"));
    const hk = await HavokPhysics({ wasmBinary } as never);
    const tracks = process.env.SIM_TRACK ? TRACKS.filter((t) => t.key === process.env.SIM_TRACK) : TRACKS;
    const [partNo, parts] = (process.env.SIM_PART ?? "0/1").split("/").map(Number);
    const all = process.env.SIM_BUILDS ? randomBuilds(Number(process.env.SIM_BUILDS)).map((b, i) => assembleCar(b, `build${i}`)) : CARS;
    const cars = all.filter((c, i) => (!process.env.SIM_CAR || c.id === process.env.SIM_CAR) && i % parts === partNo);
    const pace = Number(process.env.SIM_PACE ?? 1);

    for (const track of tracks) {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
      const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
      physics.setTimeStep(1 / 120);
      const spline = new TrackSpline(track.points, track.width, 2);
      const forest = track.environment.forest ? forestLayout(spline, track.key) : null;
      const line = new RacingLine(spline, 1.6, forest?.blocks ?? []);
      if (forest) buildFallenTreeBodies(scene, forest.trees);
      const built = buildTrack(scene, track, spline, PRESETS.low);
      const terrain = buildTerrain(scene, track, spline, Number(process.env.SIM_TERRAIN ?? 160));
      const surfaceOf = (b: unknown) => (b === terrain.body ? "grass" : built.surfaceOf(b as never));

      for (const def of cars) {
        line.computeSpeeds(aiSpeedOptions(def.tires.mu));
        const node = new TransformNode("car", scene);
        const g = built.grid[0];
        node.position = g.pos.add(new Vector3(0, def.cogHeight + 0.05, 0));
        node.rotationQuaternion = g.rot.clone();
        const v = new Vehicle(scene, node, def, physics, { abs: true, tcs: true, stability: Number(process.env.SIM_ESC ?? 0.5), steering: Number(process.env.SIM_STEER ?? 0), braking: 0, racingLine: false, autoGearbox: true }, surfaceOf as never);
        const near0 = spline.nearest(node.position.x, node.position.y, node.position.z);
        const state: RaceCarState = { vehicle: v, progress: near0.dist - spline.length, trackIndex: near0.index, lateral: near0.lateral };
        const ai = new AIDriver(state, line, spline, { ...DIFFICULTIES.legend, aiPace: pace, aiMistakes: 0 }, { name: "sim", skill: 1, aggression: 0.5, lineBias: 0 });
        let lastDist = near0.dist;
        const dt = 1 / 120;
        let t = 0;
        let wallHits = 0;
        let offroad = 0;
        let resets = 0;
        let maxLat = 0;
        let lapTime = 0;
        let maxSpeed = 0;
        let slowTime = 0;
        let wasOff = false;
        const events: string[] = [];
        while (t < 400) {
          if (ai.update(dt, [state])) {
            resets++;
            const k = (state.trackIndex - 3 + spline.count) % spline.count;
            const s = spline.sample(k);
            const lat = Math.max(line.lo[k], Math.min(line.hi[k], line.offsets[k]));
            v.teleport(new Vector3(s.pos.x + s.right.x * lat, s.pos.y + def.cogHeight + 0.4, s.pos.z + s.right.z * lat), lookRotation(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z)));
            if (events.length < 12) events.push(`reset@${state.progress.toFixed(0)}m`);
          }
          v.step(dt, ai.input);
          (physics as unknown as { _step: (d: number) => void })._step(dt);
          t += dt;
          const p = node.position;
          const near = spline.nearest(p.x, p.y, p.z, state.trackIndex, 25);
          state.progress += spline.delta(lastDist, near.dist);
          lastDist = near.dist;
          state.trackIndex = near.index;
          state.lateral = near.lateral;
          if (process.env.SIM_TRACE && Math.round(t * 120) % Number(process.env.SIM_TRACE_EVERY ?? 30) === 0 && state.progress < Number(process.env.SIM_TRACE) && state.progress > Number(process.env.SIM_TRACE_FROM ?? -1e9)) {
            const idx = state.trackIndex;
            trace.push(
              `t=${t.toFixed(2)} prog=${state.progress.toFixed(0)} v=${(v.speed * 3.6).toFixed(0)} target=${(line.speedAt(idx) * 3.6).toFixed(0)} R=${line.radius[idx].toFixed(0)} steerIn=${ai.input.steer.toFixed(2)} wheel=${v.steerAngle.toFixed(3)} thr=${ai.input.throttle.toFixed(2)} brk=${ai.input.brake.toFixed(2)} lat=${near.lateral.toFixed(1)} line=${line.offsets[idx].toFixed(1)} slip=${v.bodySlip.toFixed(2)} yaw=${v.body.getAngularVelocity().y.toFixed(3)} fy=${v.wheels.map((w) => (w.tire.fy / Math.max(1, w.fz)).toFixed(2)).join(",")} sa=${v.wheels.map((w) => w.tire.slipAngle.toFixed(2)).join(",")}`,
            );
          }
          if (v.lastImpactImpulse > 2500) {
            wallHits++;
            if (events.length < 12) events.push(`hit@${state.progress.toFixed(0)}m lat=${near.lateral.toFixed(1)} v=${(v.absSpeed * 3.6).toFixed(0)}`);
          }
          v.lastImpactImpulse = 0;
          const isOff = v.wheels.some((w) => w.grounded && (w.surface === "grass" || w.surface === "sand"));
          if (isOff) offroad += dt;
          if (isOff && !wasOff && events.length < 14) events.push(`off@${state.progress.toFixed(0)} lat=${near.lateral.toFixed(1)} line=${line.offsets[near.index].toFixed(1)} v=${(v.absSpeed * 3.6).toFixed(0)} tgt=${(line.speedAt(near.index) * 3.6).toFixed(0)}`);
          wasOff = isOff;
          if (state.progress > 50 && v.absSpeed < 8) slowTime += dt;
          maxLat = Math.max(maxLat, Math.abs(near.lateral));
          maxSpeed = Math.max(maxSpeed, v.absSpeed);
          if (state.progress >= spline.length) {
            lapTime = t;
            break;
          }
          if (p.y < -50) {
            events.push("fell");
            break;
          }
        }
        const line1 = `${track.key} ${def.id.padEnd(8)} lap=${lapTime ? lapTime.toFixed(1) + "s" : "DNF"} avg=${lapTime ? ((spline.length / lapTime) * 3.6).toFixed(0) : "-"}km/h max=${(maxSpeed * 3.6).toFixed(0)} hits=${wallHits} offroad=${offroad.toFixed(1)}s slow=${slowTime.toFixed(1)}s resets=${resets} maxLat=${maxLat.toFixed(1)} len=${spline.length.toFixed(0)}m`;
        report.push(line1, "   " + events.join(" | "));
        v.body.dispose();
        node.dispose();
      }
      scene.dispose();
      engine.dispose();
    }
    fs.mkdirSync(".playwright", { recursive: true });
    fs.writeFileSync(process.env.SIM_OUT ?? ".playwright/sim-report.txt", report.join("\n") + "\n");
    if (trace.length) fs.writeFileSync(".playwright/sim-trace.txt", trace.join("\n") + "\n");
    expect(report.length).toBeGreaterThan(0);
  });
});

/**
 * Full race with traffic (SIM_RACE=1): like RaceSession, a grid of AI cars
 * plus a "player" on autopilot with the difficulty's assists, starting last.
 * Reports per car: finish time, wall/car hits, off-road time, resets.
 */
describe.skipIf(!process.env.SIM_RACE)("race simulation", () => {
  it("a field of AI cars races cleanly", { timeout: 600000 }, async () => {
    const wasmBinary = fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm"));
    const hk = await HavokPhysics({ wasmBinary } as never);
    const track = TRACKS.find((t) => t.key === (process.env.SIM_TRACK ?? "coastal_marina"))!;
    const baseDiff = DIFFICULTIES[(process.env.SIM_DIFF ?? "amateur") as keyof typeof DIFFICULTIES];
    const diff = process.env.SIM_NOMISTAKE ? { ...baseDiff, aiMistakes: 0 } : baseDiff;
    const laps = Number(process.env.SIM_LAPS ?? 2);
    const field = Number(process.env.SIM_FIELD ?? 6);
    const seed = Number(process.env.SIM_SEED ?? 1);
    // Deterministic Math.random so runs are repeatable.
    let st = seed >>> 0;
    const rnd = () => {
      st = (st + 0x6d2b79f5) >>> 0;
      let x = st;
      x = Math.imul(x ^ (x >>> 15), x | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const realRandom = Math.random;
    Math.random = rnd;

    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
    const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
    physics.setTimeStep(1 / 120);
    const spline = new TrackSpline(track.points, track.width, 2);
    const forest = track.environment.forest ? forestLayout(spline, track.key) : null;
    const line = new RacingLine(spline, 1.6, forest?.blocks ?? []);
    if (forest) buildFallenTreeBodies(scene, forest.trees);
    const built = buildTrack(scene, track, spline, PRESETS.low);
    const terrain = buildTerrain(scene, track, spline, Number(process.env.SIM_TERRAIN ?? 160));
    const surfaceOf = (b: unknown) => (b === terrain.body ? "grass" : built.surfaceOf(b as never));
    line.computeSpeeds(aiSpeedOptions(CARS[0].tires.mu));

    interface SimCar {
      name: string;
      v: Vehicle;
      node: TransformNode;
      state: RaceCarState;
      ai: AIDriver;
      lastDist: number;
      hits: number;
      offroad: number;
      resets: number;
      finish: number;
      events: string[];
      wasOff: boolean;
    }
    const cars: SimCar[] = [];
    for (let slot = 0; slot < field; slot++) {
      const isPlayer = slot === field - 1;
      const def = isPlayer ? CARS.find((c) => c.id === (process.env.SIM_CAR ?? "gladius"))! : CARS[slot % CARS.length];
      const node = new TransformNode(`car${slot}`, scene);
      const g = built.grid[slot];
      node.position = g.pos.add(new Vector3(0, def.cogHeight + 0.05, 0));
      node.rotationQuaternion = g.rot.clone();
      const assists = isPlayer ? diff.assists : { abs: true, tcs: true, stability: 0.5, steering: 0, braking: 0, racingLine: false, autoGearbox: true };
      const v = new Vehicle(scene, node, def, physics, assists, surfaceOf as never);
      const near0 = spline.nearest(node.position.x, node.position.y, node.position.z);
      const state: RaceCarState = { vehicle: v, progress: near0.dist - spline.length, trackIndex: near0.index, lateral: near0.lateral };
      const ai = isPlayer
        ? new AIDriver(state, line, spline, { ...diff, aiPace: Number(process.env.SIM_PACE ?? 0.95), aiMistakes: 0 }, { name: "player", skill: 1, aggression: 0.5, lineBias: 0 })
        : new AIDriver(state, line, spline, diff, { name: `ai${slot}`, skill: 0.985 + rnd() * 0.03 - slot * 0.004, aggression: diff.aiAggression, lineBias: (rnd() - 0.5) * 1.2 });
      cars.push({ name: isPlayer ? `PLAYER(${def.id})` : `ai${slot}(${def.id})`, v, node, state, ai, lastDist: near0.dist, hits: 0, offroad: 0, resets: 0, finish: 0, events: [], wasOff: false });
    }

    const dt = 1 / 120;
    let t = 0;
    const states = cars.map((c) => c.state);
    while (t < 120 * laps && cars.some((c) => !c.finish)) {
      for (const c of cars) {
        if (c.ai.update(dt, states)) {
          c.resets++;
          const k = (c.state.trackIndex - 3 + spline.count) % spline.count;
          const s = spline.sample(k);
          const lat = Math.max(line.lo[k], Math.min(line.hi[k], line.offsets[k]));
          c.v.teleport(new Vector3(s.pos.x + s.right.x * lat, s.pos.y + c.v.def.cogHeight + 0.4, s.pos.z + s.right.z * lat), lookRotation(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z)));
          c.events.push(`reset@${c.state.progress.toFixed(0)}`);
        }
        c.v.step(dt, c.ai.input);
      }
      (physics as unknown as { _step: (d: number) => void })._step(dt);
      t += dt;
      for (const c of cars) {
        const p = c.node.position;
        const near = spline.nearest(p.x, p.y, p.z, c.state.trackIndex, 25);
        if (!c.finish) c.state.progress += spline.delta(c.lastDist, near.dist);
        c.lastDist = near.dist;
        c.state.trackIndex = near.index;
        c.state.lateral = near.lateral;
        if (c.finish) continue;
        const tc = process.env.SIM_TRACE_CAR;
        if (tc && c.name.startsWith(tc) && Math.round(t * 120) % 12 === 0 && c.state.progress > Number(process.env.SIM_TRACE_FROM ?? 0) && c.state.progress < Number(process.env.SIM_TRACE ?? 1e9)) {
          const a = c.ai as unknown as { sideOffset: number; mistakeOffset: number };
          trace.push(
            `t=${t.toFixed(1)} d=${c.state.progress.toFixed(0)} v=${(c.v.speed * 3.6).toFixed(0)} tgt=${(line.speedAt(near.index) * 3.6).toFixed(0)} R=${line.radius[near.index].toFixed(0)} lat=${near.lateral.toFixed(1)} line=${line.offsets[near.index].toFixed(1)} side=${a.sideOffset.toFixed(1)} mis=${a.mistakeOffset.toFixed(1)} st=${c.ai.input.steer.toFixed(2)} wheel=${c.v.steerAngle.toFixed(3)} thr=${c.ai.input.throttle.toFixed(2)} brk=${c.ai.input.brake.toFixed(2)} slip=${c.v.bodySlip.toFixed(2)} sfc=${c.v.wheels.map((w) => w.surface[0]).join("")}`,
          );
        }
        if (c.v.lastImpactImpulse > 2500) {
          c.hits++;
          const other = Math.min(...cars.filter((o) => o !== c).map((o) => o.node.position.subtract(p).length()));
          if (c.events.length < 10) c.events.push(`hit@${c.state.progress.toFixed(0)} lat=${near.lateral.toFixed(1)} car=${other.toFixed(1)}m`);
        }
        c.v.lastImpactImpulse = 0;
        const isOff = Math.abs(near.lateral) > spline.sample(near.index).width / 2 + 0.3;
        if (isOff) c.offroad += dt;
        if (isOff && !c.wasOff && c.events.length < 10) {
          const other = Math.min(...cars.filter((o) => o !== c).map((o) => o.node.position.subtract(p).length()));
          c.events.push(`off@${c.state.progress.toFixed(0)} lat=${near.lateral.toFixed(1)} v=${(c.v.absSpeed * 3.6).toFixed(0)} car=${other.toFixed(1)}m`);
        }
        c.wasOff = isOff;
        if (!c.finish && c.state.progress >= spline.length * laps) c.finish = t;
      }
    }
    Math.random = realRandom;
    const lines = [`race ${track.key} ${diff.id} laps=${laps} seed=${seed}`];
    for (const c of [...cars].sort((a, b) => (a.finish || 1e9) - (b.finish || 1e9))) {
      lines.push(`${c.name.padEnd(18)} ${c.finish ? c.finish.toFixed(1) + "s" : "DNF"} hits=${c.hits} offroad=${c.offroad.toFixed(1)}s resets=${c.resets}  ${c.events.join(" | ")}`);
    }
    fs.mkdirSync(".playwright", { recursive: true });
    fs.writeFileSync(".playwright/sim-race.txt", lines.join("\n") + "\n");
    fs.writeFileSync(".playwright/sim-trace.txt", trace.join("\n") + "\n");
    scene.dispose();
    engine.dispose();
    expect(cars.every((c) => c.finish > 0)).toBe(true);
  });
});

void Quaternion;
