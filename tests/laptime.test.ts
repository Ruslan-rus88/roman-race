import { describe, expect, it } from "vitest";
import { TRACKS } from "../src/tracks/TrackDefinitions";
import { TrackSpline } from "../src/tracks/TrackSpline";
import { RacingLine } from "../src/ai/RacingLine";
import { CARS } from "../src/vehicles/CarDefinitions";
import { peakPowerKw } from "../src/physics/Drivetrain";

describe("lap time estimate", () => {
  it("is in a plausible range for every car on every track", () => {
    const out: string[] = [];
    for (const t of TRACKS.filter((t) => !t.key.endsWith("_rev"))) {
      const line = new RacingLine(new TrackSpline(t.points, t.width, 2));
      for (const c of CARS) {
        const est = line.estimateLapTime({ mass: c.mass, peakPowerKw: peakPowerKw(c.engine), mu: c.tires.mu, cdA: c.aero.cdA, clA: c.aero.clA });
        out.push(`${t.key} ${c.id} ${est.toFixed(1)}`);
        expect(est).toBeGreaterThan(40);
        expect(est).toBeLessThan(140);
      }
    }
    console.log(out.join("\n"));
  });
});
