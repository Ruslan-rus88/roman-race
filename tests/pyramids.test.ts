import { describe, expect, it } from "vitest";
import { getCustomMap, isCustomMap } from "../src/game/CustomMaps";
import { BOULDER_SLOWDOWN, ROCK_HIT_SLOWDOWN } from "../src/game/FallingRocks";
import { PYRAMIDS, TRACKS, ownLight } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { PYRAMID_SITES, type BuiltTerrain } from "../src/tracks/Terrain";
import { FOOTPRINT, pyramidSites } from "../src/tracks/Pyramids";
import { SandDrifts, sandLayout } from "../src/tracks/SandDrifts";
import { roadPoint } from "../src/tracks/ForestLayout";
import { SURFACES } from "../src/physics/Surfaces";
import { newSave } from "../src/save/SaveManager";

const flatGround = { heightAt: () => 15 } as unknown as BuiltTerrain;

describe("pyramids map", () => {
  it("is a custom map with a sky of its own to pick", () => {
    expect(isCustomMap("pyramids")).toBe(true);
    const m = getCustomMap("pyramids")!;
    expect(m.environment).toBe("pyramids");
    expect(m.fixedSky).toBeFalsy();
    expect(ownLight(PYRAMIDS)).toBe(false);
  });

  it("is open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("pyramids");
  });

  it("rocks slow a car down, a direct hit more than a boulder", () => {
    expect(ROCK_HIT_SLOWDOWN).toBeGreaterThan(BOULDER_SLOWDOWN);
    expect(BOULDER_SLOWDOWN).toBeGreaterThan(0);
  });

  it("sand on the road drags and slides more than asphalt", () => {
    expect(SURFACES.sandRoad.grip).toBeLessThan(SURFACES.asphalt.grip);
    expect(SURFACES.sandRoad.crr).toBeGreaterThan(SURFACES.asphalt.crr * 10);
  });
});

describe("pyramids track", () => {
  const tracks = TRACKS.filter((t) => t.environment === PYRAMIDS);

  it("has a Grand Prix and a Reverse layout", () => {
    expect(tracks.map((t) => t.layout).sort()).toEqual(["Grand Prix", "Reverse"]);
  });

  for (const t of tracks) {
    const spline = new TrackSpline(t.points, t.width, 2);

    it(`${t.layout}: a closed loop of about 3 km, gently rolling`, () => {
      expect(spline.hasGap).toBe(false);
      expect(spline.length).toBeGreaterThan(2500);
      expect(spline.length).toBeLessThan(4200);
      for (const s of spline.samples) expect(Math.abs(s.tangent.y)).toBeLessThan(0.1);
    });

    it(`${t.layout}: the pyramids stand well clear of the road`, () => {
      for (const p of PYRAMID_SITES) {
        for (const s of spline.samples) expect(Math.max(Math.abs(s.pos.x - p.x), Math.abs(s.pos.z - p.z))).toBeGreaterThan(p.base / 2 + 60);
      }
    });

    it(`${t.layout}: sphinxes, colossi, pharaohs and obelisks, none on the road or on each other`, () => {
      const { statues } = pyramidSites(t, spline, flatGround);
      for (const kind of ["sphinx", "colossus", "pharaoh", "obelisk"] as const) expect(statues.filter((s) => s.kind === kind).length, kind).toBeGreaterThan(1);
      for (const s of statues) {
        const near = spline.distanceToCenter(s.x, s.z, 80);
        expect(near.index < 0 || near.d > spline.samples[near.index].width / 2 + t.runoff + 1).toBe(true);
      }
      for (let i = 0; i < statues.length; i++) {
        for (let j = i + 1; j < statues.length; j++) {
          const a = statues[i];
          const b = statues[j];
          const r = Math.min(...FOOTPRINT[a.kind]) + Math.min(...FOOTPRINT[b.kind]);
          expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.kind} / ${b.kind}`).toBeGreaterThan(r);
        }
      }
    });

    it(`${t.layout}: drifts of sand on the road, away from the start, always in the same places`, () => {
      const drifts = sandLayout(spline, t.key);
      expect(drifts.length).toBeGreaterThanOrEqual(5);
      expect(sandLayout(spline, t.key)).toEqual(drifts);
      for (const d of drifts) {
        expect(spline.inRace(d.k0, 140)).toBe(true);
        expect(d.k1).toBeGreaterThan(d.k0);
        expect(Math.abs(d.lat) - d.halfWidth).toBeLessThan(spline.sample(d.k0).width / 2);
      }
      const sand = new SandDrifts(null, spline, t.key);
      const d = drifts[0];
      const mid = roadPoint(spline, Math.round((d.k0 + d.k1) / 2), d.lat);
      expect(sand.covers(mid.x, mid.z)).toBe(true);
      // Half way between two drifts the road is clear.
      const clear = roadPoint(spline, Math.round((d.k1 + drifts[1].k0) / 2), 0);
      expect(sand.covers(clear.x, clear.z)).toBe(false);
    });
  }
});
