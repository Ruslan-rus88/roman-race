import { describe, expect, it } from "vitest";
import { getCustomMap, isCustomMap } from "../src/game/CustomMaps";
import { FISH_SLOWDOWN, LEAK_SLOWDOWN } from "../src/game/OceanLeaks";
import { OCEAN, TRACKS, ownLight } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { TUBE_CENTRE, TUBE_EXTRA } from "../src/tracks/Ocean";
import { newSave } from "../src/save/SaveManager";

describe("ocean map", () => {
  it("is a custom map with its own light", () => {
    expect(isCustomMap("ocean")).toBe(true);
    const m = getCustomMap("ocean")!;
    expect(m.environment).toBe("ocean");
    expect(m.fixedSky).toBe(true);
    expect(ownLight(OCEAN)).toBe(true);
  });

  it("is open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("ocean");
  });

  it("leaks take 30% of the speed, fish less", () => {
    expect(LEAK_SLOWDOWN).toBeCloseTo(0.3);
    expect(FISH_SLOWDOWN).toBeGreaterThan(0);
    expect(FISH_SLOWDOWN).toBeLessThan(LEAK_SLOWDOWN);
  });
});

describe("ocean track", () => {
  const tracks = TRACKS.filter((t) => t.environment === OCEAN);

  it("has a Grand Prix and a Reverse layout", () => {
    expect(tracks.map((t) => t.layout).sort()).toEqual(["Grand Prix", "Reverse"]);
  });

  for (const t of tracks) {
    const spline = new TrackSpline(t.points, t.width, 2);

    it(`keeps the whole tube well under the surface on ${t.layout}`, () => {
      const top = (t.width / 2 + t.runoff - 0.2 + TUBE_EXTRA) + TUBE_CENTRE;
      for (const s of spline.samples) expect(OCEAN.waterSurface! - (s.pos.y + top)).toBeGreaterThan(40);
    });

    it(`stays on the shelf, short of the drop-off and the cliffs on ${t.layout}`, () => {
      for (const s of spline.samples) {
        expect(s.pos.x + 0.3 * s.pos.z).toBeLessThan(480);
        expect(Math.hypot(s.pos.x, s.pos.z)).toBeLessThan(580);
      }
    });

    it(`never brings two parts of the tube through each other on ${t.layout}`, () => {
      // Samples far apart along the lap must be more than two tube radii apart.
      const R = t.width / 2 + t.runoff - 0.2 + TUBE_EXTRA;
      const S = spline.samples;
      const n = S.length;
      const gap = Math.ceil((Math.PI * R * 1.2) / spline.spacing);
      for (let i = 0; i < n; i += 3) {
        for (let j = 0; j < n; j += 3) {
          const along = Math.min(Math.abs(i - j), n - Math.abs(i - j));
          if (along < gap) continue;
          expect(Math.hypot(S[i].pos.x - S[j].pos.x, S[i].pos.z - S[j].pos.z), `${i}/${j}`).toBeGreaterThan(2 * R);
        }
      }
    });
  }
});
