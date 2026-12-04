import { describe, expect, it } from "vitest";
import { AbstractEngine, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { Pickups } from "../src/game/Pickups";

function fakeCanvas(width: number, height: number) {
  const ctx = new Proxy({} as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  return { width, height, getContext: () => ctx, style: {} };
}
(AbstractEngine as unknown as { _CreateCanvas: (w: number, h: number) => unknown })._CreateCanvas = fakeCanvas;

describe("boost pads and coins", () => {
  for (const track of TRACKS) {
    it(`${track.key}: pads on straights, coins on the road`, () => {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      const spline = new TrackSpline(track.points, track.width, 2);
      const p = new Pickups(scene, spline, track.key);
      expect(p.pads.length).toBeGreaterThanOrEqual(2);
      expect(p.coinCount).toBeGreaterThan(15);
      expect(p.lapValue).toBeGreaterThan(300);
      expect(p.lapValue).toBeLessThan(3000);
      for (const pad of p.pads) expect(Math.abs(pad.lat) + pad.halfWidth).toBeLessThan(spline.sample(pad.k0).width / 2);
      // Driving down the centre picks some coins up, and only once per lap.
      let got = 0;
      for (let k = 0; k < spline.count; k++) {
        const s = spline.sample(k);
        got += p.collect(new Vector3(s.pos.x, s.pos.y + 0.5, s.pos.z), k, 2, k).length;
      }
      expect(got).toBeGreaterThan(0);
      const value = p.collectedValue;
      for (let k = 0; k < spline.count; k++) {
        const s = spline.sample(k);
        p.collect(new Vector3(s.pos.x, s.pos.y + 0.5, s.pos.z), k, 2, k);
      }
      expect(p.collectedValue).toBe(value);
      expect(p.bank()).toBe(value);
      expect(p.bank()).toBe(0);
      p.respawn();
      expect(p.padAt(p.pads[0].k0 + 1, p.pads[0].lat)).toBe(p.pads[0]);
      expect(p.padAt(p.pads[0].k0 + 1, p.pads[0].lat + 6)).toBeNull();
      p.dispose();
      scene.dispose();
      engine.dispose();
    });
  }
});
