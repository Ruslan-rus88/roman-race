/**
 * A "keyboard player" bot: drives laps using only digital keys (A/D/W/S),
 * through the same KeyboardFilter as the game, with human-like reaction time.
 * Compares the steering limiter and response presets. Slow: KBSIM=1 only.
 * Report: .playwright/kbsim.txt
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { AbstractEngine, HavokPlugin, NullEngine, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { RacingLine, aiSpeedOptions } from "../src/ai/RacingLine";
import { buildTrack } from "../src/tracks/TrackBuilder";
import { buildTerrain } from "../src/tracks/Terrain";
import { PRESETS } from "../src/graphics/Quality";
import { Vehicle, emptyInput } from "../src/physics/Vehicle";
import { getCar } from "../src/vehicles/CarDefinitions";
import { DIFFICULTIES, type DifficultyId } from "../src/game/Difficulty";
import { KeyboardFilter, STEER_RESPONSE, type SteerResponseId } from "../src/input/Filters";
import { lookRotation } from "../src/core/MathUtil";
import { surfaceGrip } from "../src/physics/Surfaces";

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

describe.skipIf(!process.env.KBSIM)("keyboard driver", () => {
  it("drives laps with keys only", { timeout: 1200000 }, async () => {
    const hk = await HavokPhysics({ wasmBinary: fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm")) } as never);
    const report: string[] = [];
    const tracks = (process.env.KBSIM_TRACKS ?? "coastal_marina,alpine_aquila").split(",");
    const cars = (process.env.KBSIM_CARS ?? "gladius,aurelia").split(",");
    const diffs = (process.env.KBSIM_DIFFS ?? "amateur,legend").split(",") as DifficultyId[];
    const configs: { name: string; limiter: boolean; response: SteerResponseId }[] = [
      { name: "limiter OFF normal", limiter: false, response: "normal" },
      { name: "limiter ON  smooth", limiter: true, response: "smooth" },
      { name: "limiter ON  normal", limiter: true, response: "normal" },
      { name: "limiter ON  quick ", limiter: true, response: "quick" },
    ];
    for (const key of tracks) {
      const track = TRACKS.find((t) => t.key === key)!;
      const engine = new NullEngine();
      const scene = new Scene(engine);
      scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
      const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
      physics.setTimeStep(1 / 120);
      const spline = new TrackSpline(track.points, track.width, 2);
      const line = new RacingLine(spline);
      const built = buildTrack(scene, track, spline, PRESETS.low);
      const terrain = buildTerrain(scene, track, spline, 160);
      const icy = !!track.environment.icyRoad;
      const surfaceOf = (b: unknown) => {
        if (b === terrain.body) return track.environment.terrain === "antarctic" ? "snow" : "grass";
        const s = built.surfaceOf(b as never);
        return icy && (s === "asphalt" || s === "curb") ? "iceRoad" : s;
      };
      const roadGrip = surfaceGrip(icy ? "iceRoad" : "asphalt", 0);
      for (const carId of cars) {
        const def = getCar(carId);
        line.computeSpeeds(aiSpeedOptions(def.tires.mu * roadGrip));
        for (const diff of diffs) {
          for (const cfg of configs) {
            const node = new TransformNode("car", scene);
            const g = built.grid[0];
            node.position = g.pos.add(new Vector3(0, def.cogHeight + 0.05, 0));
            node.rotationQuaternion = g.rot.clone();
            const v = new Vehicle(scene, node, def, physics, { ...DIFFICULTIES[diff].assists, autoGearbox: true }, surfaceOf as never);
            v.keyAssist = cfg.limiter;
            v.roadSurface = icy ? "iceRoad" : "asphalt";
            v.steerRateScale = { smooth: 0.8, normal: 1, quick: 1.25 }[cfg.response];
            const kb = new KeyboardFilter(STEER_RESPONSE[cfg.response]);
            const input = emptyInput();
            const dt = 1 / 120;
            const near0 = spline.nearest(node.position.x, node.position.y, node.position.z);
            let idx = near0.index;
            let lastDist = near0.dist;
            let progress = near0.dist - spline.length;
            let t = 0;
            let off = 0;
            let hits = 0;
            let resets = 0;
            let spins = 0;
            let keyL = false;
            let keyR = false;
            let keyW = false;
            let keyS = false;
            let decide = 0;
            let stuck = 0;
            let lap = 0;
            while (t < 300) {
              // A human looks and decides ~15 times a second.
              if ((decide -= dt) <= 0) {
                decide = 1 / 15;
                const sp = Math.max(5, v.absSpeed);
                const k = (idx + Math.round((7 + sp * 0.5) / spline.spacing)) % spline.count;
                const tp = line.pointAt(k);
                const m = node.getWorldMatrix();
                const fwd = Vector3.TransformNormal(Vector3.Forward(), m);
                const right = Vector3.TransformNormal(Vector3.Right(), m);
                const dir = new Vector3(tp.x - node.position.x, 0, tp.z - node.position.z).normalize();
                const err = Math.atan2(Vector3.Dot(dir, right), Vector3.Dot(dir, fwd));
                if (err > 0.05) [keyL, keyR] = [false, true];
                else if (err < -0.05) [keyL, keyR] = [true, false];
                else if (Math.abs(err) < 0.02) keyL = keyR = false;
                const kt = (idx + Math.round((sp * 0.45) / spline.spacing)) % spline.count;
                const target = Math.min(line.speedAt(idx), line.speedAt(kt));
                keyW = v.speed < target * 0.99;
                keyS = v.speed > target * 1.07;
              }
              const f = kb.update(dt, keyL, keyR, keyW, keyS);
              input.steer = f.steer;
              input.throttle = f.throttle;
              input.brake = f.brake;
              v.step(dt, input);
              (physics as unknown as { _step: (d: number) => void })._step(dt);
              t += dt;
              const p = node.position;
              const near = spline.nearest(p.x, p.y, p.z, idx, 25);
              progress += spline.delta(lastDist, near.dist);
              lastDist = near.dist;
              idx = near.index;
              if (v.lastImpactImpulse > 2500) hits++;
              v.lastImpactImpulse = 0;
              if (v.wheels.some((w) => w.grounded && (w.surface === "grass" || w.surface === "sand" || w.surface === "snow"))) {
                off += dt;
              }
              if (Math.abs(v.bodySlip) > 0.6 && v.absSpeed > 8) spins += dt;
              // Stuck or facing the wrong way: reset like the R key.
              stuck = v.absSpeed < 3 && progress > 30 ? stuck + dt : 0;
              if (stuck > 3 || Math.abs(near.lateral) > spline.sample(idx).width / 2 + 25) {
                resets++;
                const s = spline.sample(idx - 3);
                v.teleport(new Vector3(s.pos.x, s.pos.y + def.cogHeight + 0.4, s.pos.z), lookRotation(new Vector3(s.tangent.x, s.tangent.y, s.tangent.z)));
                kb.reset();
                stuck = 0;
              }
              if (progress >= spline.length) {
                lap = t;
                break;
              }
            }
            report.push(`${key.padEnd(15)} ${carId.padEnd(8)} ${diff.padEnd(8)} ${cfg.name} lap=${lap ? lap.toFixed(1) : "DNF"} off=${off.toFixed(1)}s slide>34°=${spins.toFixed(1)}s hits=${hits} resets=${resets}`);
            v.body.dispose();
            node.dispose();
          }
        }
      }
      scene.dispose();
      engine.dispose();
    }
    fs.mkdirSync(".playwright", { recursive: true });
    fs.writeFileSync(".playwright/kbsim.txt", report.join("\n") + "\n");
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  });
});
