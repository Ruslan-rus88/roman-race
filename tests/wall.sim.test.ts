/**
 * Wall escape: the car scrapes along the right-hand barrier, the driver
 * holds LEFT (keys, through the same filter as the game) and keeps the
 * throttle on. How long until it is clear of the wall? Slow: WALLSIM=1 only.
 * Report: .playwright/wallsim.txt
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { AbstractEngine, HavokPlugin, NullEngine, Scene, TransformNode, Vector3, type PhysicsEngineV2 } from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { buildTrack } from "../src/tracks/TrackBuilder";
import { buildTerrain } from "../src/tracks/Terrain";
import { PRESETS } from "../src/graphics/Quality";
import { Vehicle, emptyInput } from "../src/physics/Vehicle";
import { getCar } from "../src/vehicles/CarDefinitions";
import { DIFFICULTIES, type DifficultyId } from "../src/game/Difficulty";
import { KeyboardFilter, STEER_RESPONSE } from "../src/input/Filters";
import { lookRotation } from "../src/core/MathUtil";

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

describe.skipIf(!process.env.WALLSIM)("wall escape", () => {
  it("drives away from the barrier", { timeout: 1200000 }, async () => {
    const hk = await HavokPhysics({ wasmBinary: fs.readFileSync(path.resolve("node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm")) } as never);
    const report: string[] = [];
    const trace: string[] = [];
    const tracks = (process.env.WALLSIM_TRACKS ?? "coastal_marina,antarctic_polo").split(",");
    const cars = (process.env.WALLSIM_CARS ?? "gladius,fiora").split(",");
    const diffs = (process.env.WALLSIM_DIFFS ?? "amateur").split(",") as DifficultyId[];
    for (const key of tracks) {
      const track = TRACKS.find((t) => t.key === key)!;
      const engine = new NullEngine();
      const scene = new Scene(engine);
      scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
      const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
      physics.setTimeStep(1 / 120);
      const spline = new TrackSpline(track.points, track.width, 2);
      const built = buildTrack(scene, track, spline, PRESETS.low);
      const terrain = buildTerrain(scene, track, spline, 160);
      const icy = !!track.environment.icyRoad;
      const surfaceOf = (b: unknown) => {
        if (b === terrain.body) return track.environment.terrain === "antarctic" ? "snow" : "grass";
        const s = built.surfaceOf(b as never);
        return icy && (s === "asphalt" || s === "curb") ? "iceRoad" : s;
      };
      // A straight stretch a little after the start.
      const kStraight = Math.round(60 / spline.spacing);
      // The sharpest LEFT-hand corner: the right wall is the outer one there.
      let kCorner = 0;
      let best = 0;
      for (let k = 0; k < spline.count; k++) {
        const a = spline.sample(k), b = spline.sample(k + 8);
        const d = (b.tangent.x - a.tangent.x) * a.right.x + (b.tangent.z - a.tangent.z) * a.right.z;
        if (d < best) { best = d; kCorner = k; }
      }
      for (const carId of cars) {
        const def = getCar(carId);
        for (const diff of diffs) {
          for (const speed of (process.env.WALLSIM_SPEEDS ?? "8,16,25,35").split(",").map(Number)) {
            for (const where of (process.env.WALLSIM_WHERE ?? "straight,corner").split(",")) {
            const grind = 0.5;
            const k0 = where === "corner" ? (kCorner - Math.round((1.2 * speed + 6) / spline.spacing) + spline.count) % spline.count : kStraight;
              const node = new TransformNode("car", scene);
              const v = new Vehicle(scene, node, def, physics, { ...DIFFICULTIES[diff].assists, autoGearbox: true }, surfaceOf as never);
              v.keyAssist = process.env.WALLSIM_LIMITER !== "0";
              v.roadSurface = icy ? "iceRoad" : "asphalt";
              const s = spline.sample(k0);
              const right = new Vector3(s.right.x, 0, s.right.z).normalize();
              const tan = new Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize();
              // Start 3 m from the right-hand wall, driving along the track.
              const lat = s.width / 2 + track.runoff - 0.2 - def.body.width / 2 - 3;
              const pos = new Vector3(s.pos.x, s.pos.y, s.pos.z).add(right.scale(lat));
              pos.y = Math.max(terrain.heightAt(pos.x, pos.z), s.pos.y) + def.cogHeight + 0.3;
              v.teleport(pos, lookRotation(tan));
              const kb = new KeyboardFilter(STEER_RESPONSE.normal);
              const input = emptyInput();
              const dt = 1 / 120;
              let t = 0;
              let gap = 0;
              let touchAt = 0;
              let leftAt = 0;
              let clearAt = 0;
              const marks: string[] = [];
              let idx = k0;
              while (t < 12) {
                if (t > 0.02 && t < 0.06) {
                  v.body.setLinearVelocity(tan.scale(speed));
                  v.body.setAngularVelocity(Vector3.Zero());
                  v.drivetrain.gear = speed > 30 ? 4 : speed > 20 ? 3 : 2;
                }
                // Phase 1: steer RIGHT into the wall and scrape along it for `grind` s.
                // Phase 2: hold LEFT (throttle stays on) and see how long it takes to get off.
                if (touchAt && !leftAt && t > touchAt + grind) leftAt = t;
                const f = kb.update(dt, !!leftAt, !leftAt && t > 0.2, true, false);
                input.steer = f.steer;
                input.throttle = f.throttle;
                v.step(dt, input);
                (physics as unknown as { _step: (d: number) => void })._step(dt);
                t += dt;
                const p = node.position;
                const near = spline.nearest(p.x, p.y, p.z, idx, 25);
                idx = near.index;
                const w = spline.sample(idx).width / 2 + track.runoff - 0.2;
                gap = w - near.lateral - def.body.width / 2;
                if (!touchAt && gap < 0.25) touchAt = t;
                if (leftAt && !clearAt && gap > 1.5) clearAt = t;
                if (process.env.WALLSIM_TRACE && Math.round(t * 120) % 12 === 0)
                  trace.push(`${key} ${carId} v0=${speed} g=${grind} t=${t.toFixed(2)} ${leftAt ? "L" : "R"} gap=${gap.toFixed(2)} v=${(v.speed * 3.6).toFixed(0)} steerIn=${input.steer.toFixed(2)} steerAng=${v.steerAngle.toFixed(3)} thr=${v.appliedThrottle.toFixed(2)} brk=${v.appliedBrake.toFixed(2)} gear=${v.drivetrain.gear} imp=${v.lastImpactImpulse.toFixed(0)} yaw=${v.body.getAngularVelocity().y.toFixed(2)} esc=${v.wallEscape.toFixed(2)}`);
                v.lastImpactImpulse = 0;
                if (leftAt) for (const m of [1, 2, 3]) if (Math.abs(t - leftAt - m) < dt / 2) marks.push(`${m}s:${gap.toFixed(1)}m@${(v.speed * 3.6).toFixed(0)}`);
                if (clearAt && t > leftAt + 3.2) break;
              }
              report.push(`${key.padEnd(15)} ${carId.padEnd(8)} ${diff.padEnd(8)} v0=${String(speed * 3.6 | 0).padStart(3)}km/h ${where.padEnd(8)} touch=${touchAt ? touchAt.toFixed(1) : "no"}  clear(1.5m)=${clearAt ? (clearAt - leftAt).toFixed(1) + "s" : "NEVER"}  ${marks.join(" ")}`);
              v.body.dispose();
              node.dispose();
            }
          }
        }
      }
      scene.dispose();
      engine.dispose();
    }
    fs.mkdirSync(".playwright", { recursive: true });
    fs.writeFileSync(".playwright/wallsim.txt", report.join("\n") + "\n");
    if (trace.length) fs.writeFileSync(".playwright/walltrace.txt", trace.join("\n") + "\n");
    expect(report.length).toBeGreaterThan(0);
  });
});

