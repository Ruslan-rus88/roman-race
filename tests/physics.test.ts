import { describe, expect, it } from "vitest";
import { computeTireForces, pacejka, LATERAL_CURVE, loadSensitiveMu, type TireForceOutput } from "../src/physics/Tire";
import { Drivetrain, torqueAt, peakPowerKw } from "../src/physics/Drivetrain";
import { dragForce, GRAVITY, rollingResistance } from "../src/physics/Aero";
import { surfaceGrip } from "../src/physics/Surfaces";
import { CARS, type CarDef } from "../src/vehicles/CarDefinitions";

const out = (): TireForceOutput => ({ fx: 0, fy: 0, longSlip: 0, slipAngle: 0, sliding: 0, circleLimited: false });

describe("tire model", () => {
  it("magic formula peaks near 1 and keeps grip at large slip", () => {
    let peak = 0;
    for (let a = 0; a < 0.5; a += 0.005) peak = Math.max(peak, pacejka(a, LATERAL_CURVE));
    expect(peak).toBeGreaterThan(0.98);
    expect(pacejka(0.8, LATERAL_CURVE)).toBeGreaterThan(0.85);
    expect(pacejka(-0.1, LATERAL_CURVE)).toBeCloseTo(-pacejka(0.1, LATERAL_CURVE));
  });

  it("lateral force opposes sideways sliding", () => {
    const r = computeTireForces(
      { vLong: 20, vLat: 2, fz: 4000, mu: 1, fxDemand: 0, handbrake: false, lateralScale: 1, cornerMass: 350, dt: 1 / 120 },
      out(),
    );
    expect(r.fy).toBeLessThan(0);
    expect(Math.abs(r.fy)).toBeLessThanOrEqual(4000);
  });

  it("too much drive force spins the wheel and costs side grip (friction circle)", () => {
    const base = { vLong: 10, vLat: 1.5, fz: 4000, mu: 1, handbrake: false, lateralScale: 1, cornerMass: 350, dt: 1 / 120 };
    const grip = computeTireForces({ ...base, fxDemand: 0 }, out());
    const spin = computeTireForces({ ...base, fxDemand: 8000 }, out());
    expect(spin.longSlip).toBeGreaterThan(0);
    expect(spin.fx).toBeLessThan(4000);
    expect(Math.abs(spin.fy)).toBeLessThan(Math.abs(grip.fy));
  });

  it("handbrake locks the wheel and opposes motion", () => {
    const r = computeTireForces(
      { vLong: 15, vLat: 0, fz: 3000, mu: 1, fxDemand: 0, handbrake: true, lateralScale: 1, cornerMass: 350, dt: 1 / 120 },
      out(),
    );
    expect(r.fx).toBeLessThan(0);
    expect(r.longSlip).toBe(1);
  });

  it("load sensitivity lowers the friction coefficient under high load", () => {
    expect(loadSensitiveMu(1, 6000, 3000)).toBeLessThan(loadSensitiveMu(1, 3000, 3000));
  });

  it("wet asphalt has less grip than dry, ice is slippery", () => {
    expect(surfaceGrip("asphalt", 1)).toBeLessThan(surfaceGrip("asphalt", 0));
    expect(surfaceGrip("ice", 0)).toBeLessThan(0.3);
  });
});

describe("drivetrain", () => {
  const car = CARS[0];
  it("interpolates the torque curve", () => {
    const spec = { idleRpm: 1000, redlineRpm: 6000, engineBrakeNm: 50, torqueCurve: [[1000, 100], [3000, 300], [5000, 200]] as [number, number][] };
    expect(torqueAt(spec, 3000)).toBe(300);
    expect(torqueAt(spec, 4000)).toBeCloseTo(250);
    expect(torqueAt(spec, 500)).toBe(100);
  });

  it("shifts up automatically near the redline", () => {
    const d = new Drivetrain(car.engine, car.gearbox);
    // wheel speed that puts 1st gear above the redline
    const omega = (car.engine.redlineRpm / 60) * 2 * Math.PI / (car.gearbox.ratios[0] * car.gearbox.finalDrive);
    for (let i = 0; i < 120; i++) d.update(1 / 120, omega, 1, 0);
    expect(d.gear).toBeGreaterThan(1);
  });

  it("gives no drive torque while shifting", () => {
    const d = new Drivetrain(car.engine, car.gearbox);
    d.shiftUp();
    expect(d.update(1 / 120, 50, 1, 0)).toBe(0);
  });
});

/** Straight-line sim: same longitudinal physics as the 3D car, no steering. */
function straightLine(car: CarDef) {
  const d = new Drivetrain(car.engine, car.gearbox);
  const dt = 1 / 120;
  let v = 0;
  let t = 0;
  let t100 = 0;
  let top = 0;
  const drivenLoad =
    car.drive === "AWD" ? car.mass * GRAVITY : car.mass * GRAVITY * (car.drive === "FWD" ? car.frontWeight - 0.05 : 1 - car.frontWeight + 0.05);
  for (let i = 0; i < 120 * 90; i++) {
    const drive = d.update(dt, v / car.wheelRadius, 1, 0) / car.wheelRadius;
    const traction = drivenLoad * car.tires.mu;
    const f = Math.min(drive, traction) - dragForce(car.aero.cdA, v) - rollingResistance(0.013, car.mass * GRAVITY);
    v += (f / car.mass) * dt;
    t += dt;
    if (!t100 && v >= 100 / 3.6) t100 = t;
    top = Math.max(top, v);
  }
  return { t100, topKmh: top * 3.6 };
}

describe("car performance matches the data cards (±12 %)", () => {
  for (const car of CARS) {
    it(`${car.name}`, () => {
      const r = straightLine(car);
      expect(peakPowerKw(car.engine)).toBeGreaterThan(80);
      expect(r.t100).toBeGreaterThan(car.stats.zeroTo100 * 0.88);
      expect(r.t100).toBeLessThan(car.stats.zeroTo100 * 1.12);
      expect(r.topKmh).toBeGreaterThan(car.stats.topSpeedKmh * 0.88);
      expect(r.topKmh).toBeLessThan(car.stats.topSpeedKmh * 1.12);
    });
  }
});

export { straightLine };
