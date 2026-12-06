import { describe, expect, it } from "vitest";
import { CUSTOM_MAPS, getCustomMap, isCustomMap } from "../src/game/CustomMaps";
import { TRACKS, VOLCANO } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { VOLCANO_CONE } from "../src/tracks/Terrain";
import { newSave } from "../src/save/SaveManager";

describe("custom race maps", () => {
  it("every map has tracks of its own", () => {
    for (const m of CUSTOM_MAPS) {
      expect(TRACKS.filter((t) => t.environment.id === m.environment).length, m.name).toBeGreaterThan(0);
    }
  });

  it("knows its map ids and nothing else", () => {
    expect(isCustomMap("volcano")).toBe(true);
    expect(isCustomMap("antarctica")).toBe(true);
    expect(isCustomMap("quick")).toBe(false);
    expect(getCustomMap("volcano")?.fixedSky).toBe(true);
  });

  it("volcano tracks are open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("volcano");
  });
});

describe("volcano track", () => {
  const tracks = TRACKS.filter((t) => t.environment === VOLCANO);

  it("has a Grand Prix and a Reverse layout", () => {
    expect(tracks.map((t) => t.layout).sort()).toEqual(["Grand Prix", "Reverse"]);
  });

  for (const t of tracks) {
    const spline = new TrackSpline(t.points, t.width, 2);

    it(`keeps the road above the lava on ${t.layout}`, () => {
      const lava = VOLCANO.lavaLevel!;
      // The lava rivers sit ~0.6 m under the road edge: the road must clear the lake by more.
      for (const s of spline.samples) expect(s.pos.y - lava).toBeGreaterThan(3);
    });

    it(`stays clear of the cone and inside the crater walls on ${t.layout}`, () => {
      for (const s of spline.samples) {
        const toCone = Math.hypot(s.pos.x - VOLCANO_CONE.x, s.pos.z - VOLCANO_CONE.z);
        expect(toCone).toBeGreaterThan(VOLCANO_CONE.radius + 40);
        // The walls start rising 560 m out.
        expect(Math.hypot(s.pos.x, s.pos.z * 0.92)).toBeLessThan(480);
      }
    });
  }
});
