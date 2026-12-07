import type { TrackControlPoint } from "./TrackSpline";

/**
 * Space: where the bodies are and the road between them. Kept apart from the
 * scenery so the track points and the tests can use them too.
 *
 * The road starts on a launch pad on top of the Earth, climbs away from it
 * through space past the planets and ends on top of the Moon. The loop is
 * closed by a stretch with no road (`gap`) from the Moon back to the pad: a
 * bubble past the finish line carries the cars across it.
 */

export interface Sphere {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** The Earth: the launch pad is on its north pole. */
export const EARTH: Sphere = { x: 0, y: -650, z: 0, r: 650 };
/** The Moon: the finish line is near its top. */
export const MOON: Sphere = { x: -150, y: -430, z: -1450, r: 640 };
/** Height of the road above the Moon's surface on the Moon */
export const MOON_ROAD_LIFT = 1.3;

export type PlanetKind = "mars" | "jupiter" | "saturn" | "neptune" | "venus";

export interface Planet extends Sphere {
  kind: PlanetKind;
}

/** The planets the road passes (the Sun is in the sky). */
export const PLANETS: Planet[] = [
  { kind: "mars", x: -470, y: 165, z: 330, r: 75 },
  { kind: "saturn", x: 430, y: 170, z: 560, r: 140 },
  { kind: "jupiter", x: -1700, y: 260, z: 250, r: 290 },
  { kind: "neptune", x: -520, y: 430, z: -420, r: 105 },
  { kind: "venus", x: -660, y: 280, z: -760, r: 62 },
];

/** Direction the Sun shines from (unit vector, towards the Sun). */
export const SUN_DIR = { x: -0.55, y: 0.42, z: -0.72 };

/** Top of the Moon (no lift) */
export const MOON_TOP = { x: MOON.x, y: MOON.y + MOON.r, z: MOON.z };

/**
 * A road point crossing the Moon (heading east) `dx` m from its top, `h` m
 * below the road's height at the top. The road lands on the surface a little
 * before the finish line and runs out onto a deck past it.
 */
function moon(dx: number, h: number, extra: Partial<TrackControlPoint> = {}): TrackControlPoint {
  return { x: MOON.x + dx, y: MOON_TOP.y + MOON_ROAD_LIFT + h, z: MOON.z, ...extra };
}

/** Height of the Moon's surface at (x, z) (its top half), or -Infinity off it. */
export function moonSurfaceY(x: number, z: number): number {
  const d2 = (x - MOON.x) ** 2 + (z - MOON.z) ** 2;
  return d2 >= MOON.r * MOON.r ? -Infinity : MOON.y + Math.sqrt(MOON.r * MOON.r - d2);
}

/**
 * The lap, starting at the finish line on the Moon (distance 0): across the
 * Moon to the base, the gap back to the Earth, the launch pad and the start
 * line, then up into space, round past the planets and down onto the Moon.
 */
export const SPACE_ROAD: TrackControlPoint[] = [
  // ---- On the Moon, heading east: finish line, the bubble just past it, the base.
  moon(-15, 0),
  moon(45, -0.9),
  moon(110, -5.5),
  // Road ends at the Moon base; from here to the pad there is no road.
  moon(165, -12, { gap: true }),
  { x: 300, y: 150, z: -1440, gap: true },
  { x: 420, y: 100, z: -1100, gap: true },
  { x: 200, y: 40, z: -750, gap: true },
  { x: 0, y: 5, z: -420, gap: true },
  // ---- The launch pad on the Earth, heading north.
  { x: 0, y: 1.5, z: -150 },
  { x: 0, y: 1.5, z: -60 },
  { x: 0, y: 1.5, z: 20, start: true },
  // ---- Off the Earth and up into space.
  { x: 0, y: 5, z: 130 },
  { x: 8, y: 15, z: 240 },
  { x: -40, y: 32, z: 390 },
  { x: -170, y: 50, z: 525 },
  { x: -360, y: 68, z: 600 },
  // Round Mars (on the left).
  { x: -580, y: 86, z: 590 },
  { x: -770, y: 104, z: 490 },
  { x: -880, y: 122, z: 320 },
  // South, Jupiter on the right.
  { x: -930, y: 140, z: 110 },
  { x: -900, y: 156, z: -100 },
  { x: -960, y: 170, z: -300 },
  { x: -1060, y: 184, z: -480 },
  { x: -1090, y: 196, z: -700 },
  // Swing east towards the Moon.
  { x: -1020, y: 206, z: -950 },
  { x: -880, y: 212, z: -1180 },
  { x: -720, y: 208, z: -1360 },
  { x: -560, y: 204, z: -1440 },
  // Onto the Moon.
  moon(-300, -9),
  moon(-200, -8),
  moon(-130, -6),
  moon(-70, -2.2),
];
