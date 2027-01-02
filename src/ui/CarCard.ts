import type { CarDef } from "../vehicles/CarDefinitions";
import { peakPowerKw } from "../physics/Drivetrain";
import { performanceIndex } from "../vehicles/Upgrades";
import { escapeHtml } from "./dom";

/** A car in numbers, as HTML: stars, bars and the specification sheet (Garage, race setup, Workshop). */

export function statBar(label: string, value: number, text: string): string {
  return `<div class="stat"><span>${label}</span><div class="bar"><div style="width:${Math.round(Math.max(0.05, Math.min(1, value)) * 100)}%"></div></div><b>${text}</b></div>`;
}

/**
 * Five stars (the gold part is clipped to the rating); the star cars above 5
 * show as many stars as they have, in rows of 10.
 */
export function rating(r: number): string {
  if (r > 10) return `<span class="rating-rows" role="img" aria-label="${Math.round(r * 10) / 10} stars">${rating(10)}${rating(r - 10)}</span>`;
  const n = Math.max(5, Math.ceil(r - 1e-6));
  const row = "★".repeat(n);
  return `<span class="rating" role="img" aria-label="${Math.round(r * 10) / 10} stars"><span>${row}</span><span class="rating-on" style="width:${(r / n) * 100}%">${row}</span></span>`;
}

/** Stars as plain text, for the small cards of a list (a number when there are many) */
export const starText = (r: number): string => (r > 10 ? `★ × ${Math.floor(r)}` : "★".repeat(Math.floor(r)));

/** Garage "Details": the full specification sheet. */
export function specSheet(base: CarDef, car: CarDef, upgraded: boolean): string {
  const hp = Math.round(peakPowerKw(car.engine) * 1.341);
  let torque = 0;
  let torqueRpm = 0;
  for (const [rpm, t] of car.engine.torqueCurve) if (t > torque) [torque, torqueRpm] = [t, rpm];
  const rows: [string, string][] = [
    ["Drive", car.drive === "FWD" ? "Front-wheel drive" : car.drive === "RWD" ? "Rear-wheel drive" : "All-wheel drive"],
    ["Engine", car.engine.electric ? "Electric motor" : `${car.cylinders} cylinders`],
    ["Torque", `${Math.round(torque)} Nm at ${torqueRpm.toLocaleString()} rpm`],
    ["Redline", `${car.engine.redlineRpm.toLocaleString()} rpm`],
    ["Gearbox", `${car.gearbox.ratios.length}-speed, ${Math.round(car.gearbox.shiftTime * 1000)} ms shifts`],
    ["Power to weight", `${Math.round(hp / (car.mass / 1000))} hp per tonne`],
    ["Balance (front/rear)", `${Math.round(car.frontWeight * 100)} / ${Math.round((1 - car.frontWeight) * 100)}`],
    ["Drag", `${car.aero.cdA.toFixed(2)} m²`],
    ["Brakes", `${Math.round(car.brakes.torque).toLocaleString()} Nm per wheel, ${Math.round(car.brakes.frontBias * 100)}% front`],
    ["Length × width", `${car.body.length.toFixed(2)} × ${car.body.width.toFixed(2)} m`],
    ["Wheelbase", `${car.wheelbase.toFixed(2)} m`],
    ["Price", base.price ? `${base.price.toLocaleString()} ¢` : "Free"],
  ];
  return `${carCard(car)}
    <table class="spec-table">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(v)}</td></tr>`).join("")}</table>
    ${upgraded ? `<p class="hint">Figures include your upgrades.</p>` : ""}`;
}

export function carCard(car: CarDef): string {
  const kw = peakPowerKw(car.engine);
  return `<div class="car-name">${escapeHtml(car.name)} <span class="pi">PI ${performanceIndex(car)}</span></div>
    <div class="car-tag">Class ${car.carClass} · ${car.drive}${car.engine.electric ? " · Electric" : ""} — ${escapeHtml(car.tagline)}</div>
    ${statBar("Power", kw / 600, `${Math.round(kw * 1.341)} hp`)}
    ${statBar("Top speed", car.stats.topSpeedKmh / 350, `${car.stats.topSpeedKmh} km/h`)}
    ${statBar("0-100 km/h", (9 - car.stats.zeroTo100) / 6.5, `${car.stats.zeroTo100.toFixed(1)} s`)}
    ${statBar("Grip", (car.tires.mu - 0.9) / 0.45, `${car.tires.mu.toFixed(2)} μ`)}
    ${statBar("Downforce", car.aero.clA / 2, `${car.aero.clA.toFixed(2)}`)}
    ${statBar("Weight", car.mass / 1900, `${Math.round(car.mass)} kg`)}`;
}
