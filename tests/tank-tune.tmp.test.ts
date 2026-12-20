import { it } from "vitest";
import { Drivetrain } from "../src/physics/Drivetrain";
import { dragForce, GRAVITY, rollingResistance } from "../src/physics/Aero";
import { getCar, type CarDef } from "../src/vehicles/CarDefinitions";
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
it("tune", () => { throw new Error(JSON.stringify(straightLine(getCar("tank")))); });
