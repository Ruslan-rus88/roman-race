/** Air density at sea level, kg/m^3 */
export const AIR_DENSITY = 1.225;
export const GRAVITY = 9.81;

/** Aerodynamic drag: F = 1/2 * rho * Cd * A * v^2 (N, opposing motion). */
export function dragForce(cdA: number, speed: number): number {
  return 0.5 * AIR_DENSITY * cdA * speed * speed;
}

/** Downforce: F = 1/2 * rho * Cl * A * v^2 (N, pushing the car down). */
export function downforce(clA: number, speed: number): number {
  return 0.5 * AIR_DENSITY * clA * speed * speed;
}

/** Rolling resistance: F = Crr * N (N). */
export function rollingResistance(crr: number, normalForce: number): number {
  return crr * normalForce;
}
