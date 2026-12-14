import { describe, expect, it } from "vitest";
import { getCustomMap, isCustomMap } from "../src/game/CustomMaps";
import { POPCORN_SPEED } from "../src/game/Popcorn";
import { TRACKS, UNICORNS, ownLight } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { newSave } from "../src/save/SaveManager";

describe("unicorns map", () => {
  it("is a custom map with its own light", () => {
    expect(isCustomMap("unicorns")).toBe(true);
    const m = getCustomMap("unicorns")!;
    expect(m.environment).toBe("unicorns");
    expect(m.fixedSky).toBe(true);
    expect(ownLight(UNICORNS)).toBe(true);
  });

  it("is open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("unicorns");
  });

  it("popcorn slows a car down to 18 km/h", () => {
    expect(POPCORN_SPEED * 3.6).toBeCloseTo(18);
  });
});

describe("unicorns track", () => {
  for (const t of TRACKS.filter((x) => x.environment === UNICORNS)) {
    const spline = new TrackSpline(t.points, t.width, 2);
    it(`${t.layout}: a closed loop high in the sky`, () => {
      expect(spline.hasGap).toBe(false);
      for (const s of spline.samples) expect(s.pos.y).toBeGreaterThan(120);
      expect(spline.length).toBeGreaterThan(2500);
      expect(spline.length).toBeLessThan(4200);
    });
    it(`${t.layout}: climbs and dips gently`, () => {
      for (const s of spline.samples) expect(Math.abs(s.tangent.y)).toBeLessThan(0.12);
    });
  }
});
