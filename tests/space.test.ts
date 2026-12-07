import { describe, expect, it } from "vitest";
import { getCustomMap, isCustomMap } from "../src/game/CustomMaps";
import { ASTEROID_HIT_SLOWDOWN, CRATER_SLOWDOWN } from "../src/game/Asteroids";
import { SPACE, TRACKS, ownLight } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
// Space.ts BUBBLE_DIST and ARRIVAL_DIST (kept here: Space.ts pulls in the whole scene code)
const BUBBLE_DIST = 14, ARRIVAL_DIST = 30;
import { EARTH, MOON, PLANETS } from "../src/tracks/SpaceLayout";
import { newSave } from "../src/save/SaveManager";

describe("space map", () => {
  it("is a custom map with its own light", () => {
    expect(isCustomMap("space")).toBe(true);
    const m = getCustomMap("space")!;
    expect(m.environment).toBe("space");
    expect(m.fixedSky).toBe(true);
    expect(ownLight(SPACE)).toBe(true);
  });

  it("is open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("space");
  });

  it("an asteroid hit costs 40% of the speed, a crater less", () => {
    expect(ASTEROID_HIT_SLOWDOWN).toBeCloseTo(0.4);
    expect(CRATER_SLOWDOWN).toBeGreaterThan(0);
    expect(CRATER_SLOWDOWN).toBeLessThan(ASTEROID_HIT_SLOWDOWN);
  });
});

describe("space track", () => {
  const t = TRACKS.find((x) => x.environment === SPACE)!;
  const spline = new TrackSpline(t.points, t.width, 2);
  const S = spline.samples;
  const road = S.filter((s) => !s.gap);

  it("starts on the Earth and finishes on the Moon, with no road in between", () => {
    expect(spline.hasGap).toBe(true);
    expect(spline.startDist).toBeGreaterThan(500);
    const start = S[spline.startIndex];
    expect(start.gap).toBe(false);
    expect(Math.hypot(start.pos.x - EARTH.x, start.pos.y - EARTH.y, start.pos.z - EARTH.z)).toBeLessThan(EARTH.r + 10);
    const finish = S[0];
    expect(finish.gap).toBe(false);
    expect(Math.hypot(finish.pos.x - MOON.x, finish.pos.y - MOON.y, finish.pos.z - MOON.z)).toBeLessThan(MOON.r + 10);
  });

  it("is one road from the start to the finish", () => {
    for (let d = spline.startDist; d < spline.length - 1; d += spline.spacing) {
      expect(S[spline.indexAt(d)].gap, `${d}`).toBe(false);
    }
    expect(spline.inRace(spline.startIndex + 10, 0)).toBe(true);
  });

  it("puts the bubbles on the road", () => {
    expect(S[spline.indexAt(BUBBLE_DIST)].gap).toBe(false);
    expect(S[spline.indexAt(spline.startDist + ARRIVAL_DIST)].gap).toBe(false);
  });

  it("keeps the road outside the Earth, the Moon and the planets", () => {
    for (const s of road) {
      for (const b of [EARTH, MOON]) {
        expect(Math.hypot(s.pos.x - b.x, s.pos.y - b.y, s.pos.z - b.z)).toBeGreaterThan(b.r - 1);
      }
      for (const p of PLANETS) {
        expect(Math.hypot(s.pos.x - p.x, s.pos.y - p.y, s.pos.z - p.z), p.kind).toBeGreaterThan(p.r + 25);
      }
    }
  });

  it("has no wall-like climbs", () => {
    for (let i = 0; i < S.length; i++) {
      const a = S[i];
      const b = S[(i + 1) % S.length];
      if (a.gap || b.gap) continue;
      const run = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
      expect(Math.abs(b.pos.y - a.pos.y) / run, `${i}`).toBeLessThan(0.18); // steepest: the run-out down the Moon past the finish
    }
  });
});
