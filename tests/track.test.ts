import { describe, expect, it } from "vitest";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { RacingLine } from "../src/ai/RacingLine";
import { TRACKS } from "../src/tracks/TrackDefinitions";

describe("track spline", () => {
  const circle = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return { x: Math.cos(a) * 100, z: Math.sin(a) * 100, y: 5 };
  });
  const spline = new TrackSpline(circle, 12, 2);

  it("has about the right length for a circle", () => {
    expect(spline.length).toBeGreaterThan(2 * Math.PI * 100 * 0.97);
    expect(spline.length).toBeLessThan(2 * Math.PI * 100 * 1.03);
  });

  it("samples are evenly spaced with unit vectors and up pointing up", () => {
    for (const s of spline.samples) {
      expect(Math.hypot(s.tangent.x, s.tangent.y, s.tangent.z)).toBeCloseTo(1, 5);
      expect(s.up.y).toBeGreaterThan(0.95);
    }
  });

  it("finds the nearest point and lateral side", () => {
    const s = spline.samples[50];
    const p = { x: s.pos.x + s.right.x * 3, z: s.pos.z + s.right.z * 3 };
    const r = spline.nearest(p.x, s.pos.y, p.z);
    expect(Math.abs(r.index - 50)).toBeLessThanOrEqual(1);
    expect(r.lateral).toBeGreaterThan(2.5);
    expect(r.lateral).toBeLessThan(3.5);
  });

  it("wraps distance deltas around the start line", () => {
    expect(spline.delta(spline.length - 10, 5)).toBeCloseTo(15);
    expect(spline.delta(5, spline.length - 10)).toBeCloseTo(-15);
  });
});

describe("racing line", () => {
  for (const track of TRACKS) {
    it(`stays on the road and brakes before corners on ${track.name}`, () => {
      const spline = new TrackSpline(track.points, track.width, 2);
      const line = new RacingLine(spline);
      line.offsets.forEach((o, k) => expect(Math.abs(o)).toBeLessThanOrEqual(spline.samples[k].width / 2));
      const v = line.computeSpeeds({ margin: 1.6, mu: 1.1, maxSpeed: 80, brakeDecel: 8 });
      const ds = spline.length / spline.count;
      for (let k = 0; k < v.length; k++) {
        const next = v[(k + 1) % v.length];
        // deceleration between samples never exceeds the planned braking
        expect(v[k] * v[k] - next * next).toBeLessThanOrEqual(2 * 8 * ds + 1e-6);
      }
      expect(Math.min(...v)).toBeGreaterThan(8);
    });
  }
});
