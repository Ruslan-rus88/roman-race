import { describe, expect, it } from "vitest";
import { CUSTOM_MAPS, isCustomMap } from "../src/game/CustomMaps";
import { FOREST, TRACKS, ownLight } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { distanceToTrunk, forestLayout } from "../src/tracks/ForestLayout";
import { BLOCK_CLEARANCE, RacingLine } from "../src/ai/RacingLine";
import { newSave } from "../src/save/SaveManager";

describe("forest map", () => {
  it("is a Quick Race track with a sky to pick, not a Custom Race map", () => {
    expect(isCustomMap("forest")).toBe(false);
    expect(CUSTOM_MAPS.some((m) => m.environment === "forest")).toBe(false);
    const keys = TRACKS.map((t) => t.key);
    expect(keys).toContain("forest_bosco");
    // Listed with the classic tracks, before the special maps.
    expect(keys.indexOf("forest_bosco")).toBeLessThan(keys.indexOf("antarctic_polo"));
    expect(ownLight(FOREST)).toBe(false);
  });

  it("is open in a new save", () => {
    expect(newSave().progress.unlockedTracks).toContain("forest");
  });
});

for (const t of TRACKS.filter((x) => x.environment === FOREST)) {
  describe(`forest track ${t.key}`, () => {
    const spline = new TrackSpline(t.points, t.width, 2);
    const S = spline.samples;
    const layout = forestLayout(spline, t.key);
    const line = new RacingLine(spline, 1.6, layout.blocks);

    it("never crosses itself", () => {
      const n = S.length;
      let closest = Infinity;
      for (let i = 0; i < n; i += 2) {
        for (let j = i + 60; j < n; j += 2) {
          if (n - (j - i) < 60) continue;
          closest = Math.min(closest, Math.hypot(S[i].pos.x - S[j].pos.x, S[i].pos.z - S[j].pos.z));
        }
      }
      // Two road widths plus the run-offs and a row of trees between them.
      expect(closest).toBeGreaterThan(t.width + 2 * t.runoff + 20);
    });

    it("has no wall-like climbs", () => {
      for (let i = 0; i < S.length; i++) {
        const a = S[i];
        const b = S[(i + 1) % S.length];
        expect(Math.abs(b.pos.y - a.pos.y) / Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z)).toBeLessThan(0.08);
      }
    });

    it("has fallen trees from both sides, away from the start", () => {
      expect(layout.trees.length).toBeGreaterThanOrEqual(3);
      expect(layout.trees.some((x) => x.side > 0)).toBe(true);
      expect(layout.trees.some((x) => x.side < 0)).toBe(true);
      for (const tree of layout.trees) {
        expect(tree.k0 * spline.spacing).toBeGreaterThan(300);
        expect(tree.k1 * spline.spacing).toBeLessThan(spline.length - 100);
      }
    });

    it("each tree blocks about half the road and leaves a lane on the other side", () => {
      for (const tree of layout.trees) {
        const k = Math.round((tree.k0 + tree.k1) / 2);
        const w = S[k].width;
        const blocked = Math.min(w / 2, tree.lat1) - Math.max(-w / 2, tree.lat0);
        expect(blocked / w).toBeGreaterThan(0.45);
        expect(blocked / w).toBeLessThan(0.7);
        // The free lane fits a car with room to spare.
        expect(line.hi[k] - line.lo[k]).toBeGreaterThan(2.5);
        // A car's centre on the line keeps clear of the trunk.
        for (let j = tree.k0; j <= tree.k1; j++) {
          const p = line.points[j];
          expect(distanceToTrunk(tree, p.x, p.z).d, `${t.key} tree at ${k}`).toBeGreaterThan(BLOCK_CLEARANCE - 0.2);
        }
      }
    });

    it("the racing line goes round on the free side", () => {
      for (const tree of layout.trees) {
        const k = Math.round((tree.k0 + tree.k1) / 2);
        if (tree.side > 0) expect(line.offsets[k]).toBeLessThan(tree.lat0 - BLOCK_CLEARANCE + 1e-6);
        else expect(line.offsets[k]).toBeGreaterThan(tree.lat1 + BLOCK_CLEARANCE - 1e-6);
      }
      const v = line.computeSpeeds({ margin: 1.6, mu: 1.1, maxSpeed: 80, brakeDecel: 8 });
      expect(Math.min(...v)).toBeGreaterThan(8);
    });

    it("grows grass on the road away from the trees", () => {
      expect(layout.grass.length).toBeGreaterThanOrEqual(4);
      for (const g of layout.grass) {
        for (const tree of layout.trees) expect(g.k1 < tree.k0 || g.k0 > tree.k1).toBe(true);
        expect(Math.abs(g.lat) - g.halfWidth).toBeLessThan(S[g.k0].width / 2);
      }
    });
  });
}
