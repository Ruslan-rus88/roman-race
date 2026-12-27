import type { TrackControlPoint } from "./TrackSpline";
import { SPACE_ROAD } from "./SpaceLayout";

export type TimeOfDay = "morning" | "noon" | "sunset" | "night";
export type Weather = "clear" | "cloudy" | "rain" | "fog" | "snow";

/** Relative density of each plant species and of rocks (1 = the coastal default). */
export interface FloraDef {
  pine?: number;
  cypress?: number;
  olive?: number;
  shrub?: number;
  oleander?: number;
  grass?: number;
  fir?: number;
  palm?: number;
  oak?: number;
  birch?: number;
  fern?: number;
  rock?: number;
}

export interface EnvironmentDef {
  id: string;
  name: string;
  /** Sea level (m), or null for no water */
  seaLevel: number | null;
  /** Terrain style */
  terrain: "coastal" | "alpine" | "desert" | "hills" | "antarctic" | "volcano" | "ocean" | "space" | "forest" | "sky" | "pyramids";
  description: string;
  grassColor: [number, number, number];
  rockColor: [number, number, number];
  sandColor: [number, number, number];
  fogDensity: number;
  /** Vegetation density 0..1 */
  vegetation: number;
  /** Roman ruins scattered along the track */
  ruins: boolean;
  flora: FloraDef;
  /** 0 = lush, 1 = parched (bleaches shrubs) */
  dryness: number;
  /** Height above which the ground is snow-covered (m) */
  snowLine: number;
  /** Weather that can happen here */
  weathers: Weather[];
  /** Wildlife beside the track */
  fauna?: "penguins";
  /** The road (and curbs) are ice */
  icyRoad?: boolean;
  /**
   * Inside a volcano: a lake of flowing lava at this height (m), lava rivers
   * beside the road, fire everywhere and lava falling onto the road. Its own
   * smoky red light: the time of day and the weather do not apply.
   */
  lavaLevel?: number;
  /**
   * Under the sea: the road runs in a glass tube on the sea bed, the water
   * surface is this high (m). Fish and sharks outside, leaks in the roof.
   * Its own blue light: the time of day and the weather do not apply.
   */
  waterSurface?: number;
  /** Extra metres between the road and the scenery (rocks), e.g. to keep them outside the tube */
  decorKeepOut?: number;
  /**
   * Space: a one-way road from the Earth to the Moon past the planets, with
   * nothing under it. Asteroids fall on the road; a bubble past the finish
   * line carries the cars back to the start. Its own light (the Sun).
   */
  space?: boolean;
  /**
   * A deep forest: trees right up to the road, log cabins and deer beside
   * it, grass growing over the asphalt and fallen trees blocking part of it.
   */
  forest?: boolean;
  /**
   * Unicorns: a road floating high in a sunset sky over a sea of clouds,
   * with a rainbow, cloud islands and unicorns flying round it. Popcorn falls
   * on the road. Its own light (the setting sun).
   */
  sky?: boolean;
  /**
   * Pyramids: golden dunes with pyramids, sphinxes and statues of the
   * pharaohs; eagles in the sky, rocks falling on the road and drifts of
   * sand across it.
   */
  pyramids?: boolean;
}

/** The map lights itself (volcano, ocean): no time of day or weather to pick. */
export const ownLight = (e: EnvironmentDef): boolean => e.lavaLevel !== undefined || e.waterSurface !== undefined || !!e.space || !!e.sky;

export interface TrackDef {
  id: string;
  /** Unique key for records and ghosts (track + layout) */
  key: string;
  name: string;
  layout: string;
  description: string;
  environment: EnvironmentDef;
  width: number;
  /** Width of the grass/sand run-off beyond the curbs (m) */
  runoff: number;
  points: TrackControlPoint[];
  defaultTime: TimeOfDay;
}

export const COASTAL: EnvironmentDef = {
  id: "coastal",
  name: "Coastal Cliffs",
  description: "Sea cliffs, stone pines and olive groves on the Tyrrhenian coast.",
  seaLevel: 0,
  terrain: "coastal",
  grassColor: [0.36, 0.42, 0.2],
  rockColor: [0.62, 0.56, 0.48],
  sandColor: [0.86, 0.78, 0.6],
  fogDensity: 0.0009,
  vegetation: 1,
  ruins: true,
  flora: { pine: 1, cypress: 1, olive: 1, shrub: 1, oleander: 1, grass: 1, rock: 1 },
  dryness: 0,
  snowLine: 230,
  weathers: ["clear", "cloudy", "rain", "fog"],
};

export const ALPINE: EnvironmentDef = {
  id: "alpine",
  name: "Alpine Pass",
  description: "Hairpins under snowy peaks, fir forests and cold mountain air.",
  seaLevel: null,
  terrain: "alpine",
  grassColor: [0.28, 0.4, 0.2],
  rockColor: [0.52, 0.52, 0.54],
  sandColor: [0.6, 0.58, 0.55],
  fogDensity: 0.0008,
  vegetation: 1,
  ruins: false,
  flora: { fir: 1.3, shrub: 0.5, grass: 1, rock: 1.4 },
  dryness: 0,
  snowLine: 135,
  weathers: ["clear", "cloudy", "fog", "snow"],
};

export const DESERT: EnvironmentDef = {
  id: "desert",
  name: "Desert Canyon",
  description: "Red mesas, palm oases and the ruins of a forgotten frontier town.",
  seaLevel: null,
  terrain: "desert",
  grassColor: [0.66, 0.56, 0.34],
  rockColor: [0.66, 0.36, 0.22],
  sandColor: [0.86, 0.7, 0.48],
  fogDensity: 0.0007,
  vegetation: 0.6,
  ruins: true,
  flora: { palm: 1, shrub: 0.5, grass: 0.45, olive: 0.08, rock: 2.2 },
  dryness: 1,
  snowLine: 9999,
  weathers: ["clear", "cloudy"],
};

export const HILLS: EnvironmentDef = {
  id: "hills",
  name: "Tuscan Hills",
  description: "Rolling farmland, cypress avenues and hilltop villas.",
  seaLevel: null,
  terrain: "hills",
  grassColor: [0.4, 0.45, 0.2],
  rockColor: [0.6, 0.55, 0.46],
  sandColor: [0.8, 0.72, 0.55],
  fogDensity: 0.0008,
  vegetation: 1,
  ruins: true,
  flora: { cypress: 1.8, olive: 1.2, pine: 0.5, shrub: 0.8, oleander: 0.5, grass: 1.2, rock: 0.4 },
  dryness: 0.25,
  snowLine: 9999,
  weathers: ["clear", "cloudy", "rain", "fog"],
};

export const ANTARCTIC: EnvironmentDef = {
  id: "antarctic",
  name: "Antarctica",
  description: "Ice cliffs, drifting icebergs and penguin colonies at the bottom of the world.",
  seaLevel: 0,
  terrain: "antarctic",
  grassColor: [0.9, 0.93, 0.97],
  rockColor: [0.2, 0.2, 0.22],
  sandColor: [0.66, 0.8, 0.9],
  fogDensity: 0.0006,
  vegetation: 1,
  ruins: false,
  flora: { rock: 0.25 },
  dryness: 0,
  snowLine: -60,
  weathers: ["clear", "cloudy", "fog", "snow"],
  fauna: "penguins",
  icyRoad: true,
};

export const VOLCANO: EnvironmentDef = {
  id: "volcano",
  name: "Volcano",
  description: "A basalt causeway inside a live crater: rivers of lava, walls of fire and a smoking cone.",
  seaLevel: null,
  terrain: "volcano",
  grassColor: [0.17, 0.155, 0.145],
  rockColor: [0.13, 0.105, 0.095],
  sandColor: [0.1, 0.085, 0.08],
  fogDensity: 0.0017,
  vegetation: 1,
  ruins: false,
  flora: { rock: 1.6 },
  dryness: 1,
  snowLine: 9999,
  weathers: ["clear"],
  lavaLevel: 11,
};

export const OCEAN: EnvironmentDef = {
  id: "ocean",
  name: "Ocean",
  description: "A glass tube on the sea bed: reefs, kelp forests, fish schools and sharks all round.",
  seaLevel: null,
  terrain: "ocean",
  grassColor: [0.72, 0.66, 0.5],
  rockColor: [0.36, 0.38, 0.36],
  sandColor: [0.78, 0.72, 0.56],
  fogDensity: 0.0052,
  vegetation: 1,
  ruins: false,
  flora: { rock: 1.3 },
  dryness: 0,
  snowLine: 9999,
  weathers: ["clear"],
  waterSurface: 92,
  decorKeepOut: 7,
};

export const SPACE: EnvironmentDef = {
  id: "space",
  name: "Space",
  description: "A road of light from the Earth to the Moon, past Mars, Saturn and Jupiter.",
  seaLevel: null,
  terrain: "space",
  grassColor: [0.2, 0.22, 0.3],
  rockColor: [0.45, 0.43, 0.42],
  sandColor: [0.5, 0.5, 0.52],
  fogDensity: 0.00006,
  vegetation: 0,
  ruins: false,
  flora: {},
  dryness: 0,
  snowLine: 9999,
  weathers: ["clear"],
  space: true,
};

export const FOREST: EnvironmentDef = {
  id: "forest",
  name: "Forest",
  description: "An old mixed forest: oaks, birches, firs and pines, log cabins and deer.",
  seaLevel: null,
  terrain: "forest",
  grassColor: [0.15, 0.22, 0.08],
  rockColor: [0.42, 0.44, 0.38],
  sandColor: [0.42, 0.34, 0.22],
  fogDensity: 0.0012,
  vegetation: 1,
  ruins: false,
  flora: { fir: 1.45, oak: 1.15, birch: 1.05, shrub: 0.9, fern: 1.3, grass: 0.7, rock: 0.4 },
  dryness: 0,
  snowLine: 9999,
  weathers: ["clear", "cloudy", "rain", "fog"],
  forest: true,
};

export const UNICORNS: EnvironmentDef = {
  id: "unicorns",
  name: "Unicorns",
  description: "A road in the sky at sunset, over a sea of pink clouds: a rainbow, cloud islands and flying unicorns.",
  seaLevel: null,
  terrain: "sky",
  grassColor: [0.95, 0.85, 0.95],
  rockColor: [0.9, 0.85, 0.95],
  sandColor: [0.95, 0.9, 0.95],
  fogDensity: 0.0009,
  vegetation: 0,
  ruins: false,
  flora: {},
  dryness: 0,
  snowLine: 9999,
  weathers: ["clear"],
  sky: true,
};

export const PYRAMIDS: EnvironmentDef = {
  id: "pyramids",
  name: "Pyramids",
  description: "Golden dunes under the pyramids: sphinxes, statues of the pharaohs, palms and eagles overhead.",
  seaLevel: null,
  terrain: "pyramids",
  grassColor: [0.8, 0.6, 0.34],
  rockColor: [0.72, 0.56, 0.36],
  sandColor: [0.9, 0.76, 0.5],
  fogDensity: 0.0006,
  vegetation: 0.7,
  ruins: false,
  flora: { palm: 0.8, shrub: 0.25, grass: 0.25, rock: 0.7 },
  dryness: 1,
  snowLine: 9999,
  weathers: ["clear", "cloudy"],
  pyramids: true,
};

/** Via Marina: start on the seafront, climb into the hills, sweep back down. ~3.1 km. */
const VIA_MARINA: TrackControlPoint[] = [
  { x: -200, z: -300, y: 12 },
  { x: 50, z: -322, y: 12 },
  { x: 250, z: -305, y: 13 },
  { x: 360, z: -240, y: 16, width: 14 },
  { x: 400, z: -120, y: 22 },
  { x: 360, z: -10, y: 28 },
  { x: 270, z: 40, y: 33 },
  { x: 190, z: 110, y: 38, width: 13 },
  { x: 220, z: 210, y: 42 },
  { x: 140, z: 290, y: 45 },
  { x: 20, z: 260, y: 44 },
  { x: -60, z: 180, y: 40 },
  { x: -150, z: 220, y: 36 },
  { x: -260, z: 250, y: 32 },
  { x: -360, z: 180, y: 28 },
  { x: -385, z: 60, y: 24 },
  { x: -320, z: -40, y: 20 },
  { x: -375, z: -150, y: 16 },
  { x: -330, z: -260, y: 13, width: 14 },
];

/** Passo Aquila: a valley straight, then switchbacks up to a crest and a fast descent. */
const PASSO_AQUILA: TrackControlPoint[] = [
  { x: -250, z: -250, y: 40 },
  { x: 0, z: -272, y: 42 },
  { x: 200, z: -250, y: 46 },
  { x: 300, z: -170, y: 50, width: 13 },
  { x: 265, z: -80, y: 55 },
  { x: 130, z: -62, y: 61 },
  { x: 35, z: -25, y: 65, width: 14 },
  { x: 90, z: 50, y: 69 },
  { x: 245, z: 62, y: 75 },
  { x: 330, z: 140, y: 80, width: 13 },
  { x: 285, z: 250, y: 84 },
  { x: 140, z: 292, y: 86 },
  { x: -20, z: 250, y: 82 },
  { x: -120, z: 170, y: 74 },
  { x: -240, z: 200, y: 67 },
  { x: -350, z: 120, y: 60, width: 13 },
  { x: -330, z: 0, y: 53 },
  { x: -385, z: -130, y: 46 },
  { x: -335, z: -232, y: 42 },
];

/** Canyon Rosso: long straights and fast sweepers between the mesas. */
const CANYON_ROSSO: TrackControlPoint[] = [
  { x: -300, z: -200, y: 12 },
  { x: -50, z: -262, y: 12 },
  { x: 200, z: -232, y: 13 },
  { x: 380, z: -120, y: 15, width: 14 },
  { x: 402, z: 40, y: 18 },
  { x: 300, z: 125, y: 20 },
  { x: 180, z: 82, y: 21 },
  { x: 60, z: 140, y: 22 },
  { x: 100, z: 262, y: 24, width: 13 },
  { x: -40, z: 332, y: 25 },
  { x: -200, z: 282, y: 24 },
  { x: -252, z: 160, y: 22 },
  { x: -150, z: 62, y: 20 },
  { x: -262, z: -20, y: 17 },
  { x: -382, z: -62, y: 15, width: 14 },
  { x: -402, z: -162, y: 13 },
];

/** Colli Toscani: rolling crests and blind brows through cypress-lined farmland. */
const COLLI_TOSCANI: TrackControlPoint[] = [
  { x: -200, z: -300, y: 30 },
  { x: 100, z: -302, y: 31 },
  { x: 300, z: -232, y: 35 },
  { x: 332, z: -92, y: 42, width: 13 },
  { x: 220, z: -10, y: 48 },
  { x: 282, z: 100, y: 52 },
  { x: 202, z: 232, y: 56 },
  { x: 50, z: 202, y: 58, width: 13 },
  { x: -20, z: 92, y: 54 },
  { x: -120, z: 150, y: 50 },
  { x: -180, z: 290, y: 46 },
  { x: -322, z: 252, y: 42 },
  { x: -362, z: 102, y: 38, width: 13 },
  { x: -262, z: 2, y: 36 },
  { x: -352, z: -120, y: 33 },
  { x: -322, z: -252, y: 31 },
];

/** Antarctica: along the ice cliffs past the colonies, round a frozen bay and back over the snowfields. ~3.2 km. */
const POLO_SUD: TrackControlPoint[] = [
  { x: -220, z: -292, y: 14 },
  { x: 40, z: -302, y: 14 },
  { x: 260, z: -282, y: 15 },
  { x: 370, z: -200, y: 17, width: 14 },
  { x: 382, z: -60, y: 20 },
  { x: 300, z: 30, y: 23 },
  { x: 330, z: 150, y: 27 },
  { x: 250, z: 262, y: 30, width: 13 },
  { x: 110, z: 232, y: 29 },
  { x: 40, z: 122, y: 26 },
  { x: -60, z: 172, y: 27 },
  { x: -150, z: 292, y: 30 },
  { x: -300, z: 252, y: 28, width: 13 },
  { x: -362, z: 122, y: 24 },
  { x: -282, z: 22, y: 20 },
  { x: -372, z: -100, y: 17 },
  { x: -342, z: -232, y: 15, width: 14 },
];

/**
 * Cratere: a loop round the smoking cone in the middle of the crater, on a
 * causeway a few metres above the lava. Kept almost level (the lava is flat). ~3.2 km.
 */
const CRATERE: TrackControlPoint[] = [
  { x: -230, z: -300, y: 16 },
  { x: 40, z: -322, y: 16 },
  { x: 250, z: -292, y: 16.5 },
  { x: 362, z: -192, y: 17, width: 14 },
  { x: 380, z: -42, y: 18 },
  { x: 292, z: 48, y: 18.5 },
  { x: 340, z: 170, y: 18 },
  { x: 252, z: 290, y: 17.5, width: 13 },
  { x: 102, z: 268, y: 17 },
  { x: 22, z: 172, y: 16 },
  { x: -88, z: 228, y: 16 },
  { x: -208, z: 318, y: 16.5 },
  { x: -340, z: 250, y: 17, width: 13 },
  { x: -380, z: 110, y: 17.5 },
  { x: -290, z: 12, y: 17 },
  { x: -380, z: -118, y: 16.5 },
  { x: -350, z: -250, y: 16, width: 14 },
];

/** Abisso: a long straight, a fast S through the reef and a hairpin by the trench. ~3.2 km, level (a tube on the sea bed). */
const ABISSO: TrackControlPoint[] = [
  { x: -260, z: -280, y: 13 },
  { x: 20, z: -302, y: 13 },
  { x: 240, z: -262, y: 13.5 },
  { x: 332, z: -150, y: 14, width: 14 },
  { x: 262, z: -42, y: 14.5 },
  { x: 332, z: 60, y: 15 },
  { x: 382, z: 190, y: 15, width: 13 },
  { x: 272, z: 302, y: 14.5 },
  { x: 122, z: 252, y: 14 },
  { x: 32, z: 122, y: 13.5 },
  { x: -60, z: 42, y: 13 },
  { x: -170, z: 112, y: 13 },
  { x: -222, z: 250, y: 13.5, width: 13 },
  { x: -352, z: 232, y: 14 },
  { x: -392, z: 92, y: 14 },
  { x: -332, z: -40, y: 13.5 },
  { x: -382, z: -170, y: 13 },
  { x: -352, z: -262, y: 13, width: 14 },
];

/**
 * Bosco Antico: through the old forest over a wooded ridge, past the cabins
 * by the stream and back down a long valley. ~2.7 km.
 */
const BOSCO_ANTICO: TrackControlPoint[] = [
  { x: -240, z: -292, y: 30 },
  { x: 20, z: -305, y: 31 },
  { x: 232, z: -272, y: 34 },
  { x: 340, z: -175, y: 38, width: 13 },
  { x: 318, z: -60, y: 43 },
  { x: 382, z: 50, y: 48 },
  { x: 348, z: 178, y: 52 },
  { x: 228, z: 226, y: 53, width: 13 },
  { x: 160, z: 128, y: 50 },
  { x: 52, z: 82, y: 46 },
  { x: -28, z: 172, y: 44 },
  { x: 22, z: 292, y: 45 },
  { x: -112, z: 336, y: 43 },
  { x: -258, z: 272, y: 40, width: 13 },
  { x: -300, z: 140, y: 37 },
  { x: -218, z: 42, y: 35 },
  { x: -330, z: -60, y: 33 },
  { x: -386, z: -180, y: 31 },
  { x: -342, z: -266, y: 30, width: 14 },
];

/**
 * Arcobaleno: a loop high above the clouds, climbing and dipping like a
 * roller coaster through the sunset. ~3.3 km.
 */
const ARCOBALENO: TrackControlPoint[] = [
  { x: -220, z: -300, y: 160 },
  { x: 40, z: -318, y: 160 },
  { x: 250, z: -280, y: 166 },
  { x: 360, z: -170, y: 176, width: 14 },
  { x: 372, z: -30, y: 188 },
  { x: 300, z: 70, y: 194 },
  { x: 352, z: 190, y: 186 },
  { x: 250, z: 300, y: 172, width: 13 },
  { x: 100, z: 270, y: 160 },
  { x: 20, z: 160, y: 150 },
  { x: -90, z: 220, y: 146 },
  { x: -210, z: 316, y: 152 },
  { x: -342, z: 246, y: 164, width: 13 },
  { x: -382, z: 100, y: 176 },
  { x: -296, z: 6, y: 172 },
  { x: -380, z: -122, y: 166 },
  { x: -352, z: -254, y: 161, width: 14 },
];

/**
 * Via dei Faraoni: through the gate of the colossi, along the avenue of the
 * pharaohs, round the great pyramid in the infield and back over the dunes. ~2.7 km.
 */
const FARAONI: TrackControlPoint[] = [
  { x: -250, z: -300, y: 14 },
  { x: 30, z: -320, y: 14 },
  { x: 260, z: -296, y: 15 },
  { x: 376, z: -196, y: 16.5, width: 14 },
  { x: 392, z: -50, y: 18 },
  { x: 318, z: 46, y: 19.5 },
  { x: 360, z: 168, y: 20.5 },
  { x: 262, z: 290, y: 20, width: 13 },
  { x: 110, z: 268, y: 19 },
  { x: 30, z: 168, y: 17.5 },
  { x: -84, z: 212, y: 17 },
  { x: -206, z: 312, y: 17.5 },
  { x: -346, z: 246, y: 17, width: 13 },
  { x: -392, z: 104, y: 16.5 },
  { x: -306, z: 6, y: 16 },
  { x: -384, z: -122, y: 15 },
  { x: -352, z: -254, y: 14.5, width: 14 },
];

const reverse = (pts: TrackControlPoint[]) => [pts[0], ...pts.slice(1).reverse()];

/** Every road is this much wider than its layout says (more room to overtake) */
const ROAD_WIDTH_SCALE = 1.44;
/** Every grass run-off is scaled by this (walls closer to the road) */
const RUNOFF_SCALE = 0.25;

function track(id: string, key: string, name: string, layout: string, description: string, environment: EnvironmentDef, points: TrackControlPoint[], defaultTime: TimeOfDay, width = 12, runoff = 7): TrackDef {
  const scaled = points.map((p) => (p.width === undefined ? p : { ...p, width: p.width * ROAD_WIDTH_SCALE }));
  return { id, key, name, layout, description, environment, width: width * ROAD_WIDTH_SCALE, runoff: runoff * RUNOFF_SCALE, points: scaled, defaultTime };
}

export const TRACKS: TrackDef[] = [
  track("coastal", "coastal_marina", "Via Marina", "Grand Prix", "A seaside sprint past ancient ruins, up into the olive hills and back down to the cliffs.", COASTAL, VIA_MARINA, "noon"),
  track("coastal", "coastal_marina_rev", "Via Marina", "Reverse", "The same coast run the other way: new braking points, new lines.", COASTAL, reverse(VIA_MARINA), "sunset"),
  track("hills", "hills_colli", "Colli Toscani", "Grand Prix", "Blind crests and flowing bends between cypress avenues.", HILLS, COLLI_TOSCANI, "morning"),
  track("hills", "hills_colli_rev", "Colli Toscani", "Reverse", "Downhill braking zones and late apexes through the vineyards.", HILLS, reverse(COLLI_TOSCANI), "sunset"),
  track("desert", "desert_rosso", "Canyon Rosso", "Grand Prix", "Flat-out straights and fast sweepers between towering red mesas.", DESERT, CANYON_ROSSO, "noon", 13, 9),
  track("desert", "desert_rosso_rev", "Canyon Rosso", "Reverse", "The canyon in reverse: the fastest lap in the game.", DESERT, reverse(CANYON_ROSSO), "sunset", 13, 9),
  track("alpine", "alpine_aquila", "Passo Aquila", "Grand Prix", "Switchbacks up to the eagle's pass and a daring descent.", ALPINE, PASSO_AQUILA, "morning", 12, 6),
  track("alpine", "alpine_aquila_rev", "Passo Aquila", "Reverse", "Climb the descent, dive down the hairpins.", ALPINE, reverse(PASSO_AQUILA), "noon", 12, 6),
  // The Forest is a Quick Race track like the classic ones (the special maps below are in Custom Race).
  track("forest", "forest_bosco", "Bosco Antico", "Grand Prix", "Through the old forest past log cabins and running deer. Fallen trees block half the road: go round them.", FOREST, BOSCO_ANTICO, "morning", 12, 7),
  track("forest", "forest_bosco_rev", "Bosco Antico", "Reverse", "The forest the other way round: new trees down, new lines.", FOREST, reverse(BOSCO_ANTICO), "sunset", 12, 7),
  track("antarctic", "antarctic_polo", "Antarctica", "Grand Prix", "Race the ice cliffs past emperor penguin colonies, round the frozen bay and over the snowfields.", ANTARCTIC, POLO_SUD, "noon", 13, 8),
  track("antarctic", "antarctic_polo_rev", "Antarctica", "Reverse", "The ice run backwards, low polar sun in your eyes.", ANTARCTIC, reverse(POLO_SUD), "morning", 13, 8),
  track("volcano", "volcano_cratere", "Cratere", "Grand Prix", "Round the burning cone on a causeway over rivers of lava. Watch the sky: lava falls on the road.", VOLCANO, CRATERE, "night", 13, 8),
  track("volcano", "volcano_cratere_rev", "Cratere", "Reverse", "The crater the other way round, against the flow of the lava.", VOLCANO, reverse(CRATERE), "night", 13, 8),
  track("ocean", "ocean_abisso", "Abisso", "Grand Prix", "Race through a glass tube on the sea bed. Sharks overhead, leaks in the roof, fish on the road.", OCEAN, ABISSO, "noon", 13, 8),
  track("ocean", "ocean_abisso_rev", "Abisso", "Reverse", "The tube the other way round: the hairpin comes first.", OCEAN, reverse(ABISSO), "noon", 13, 8),
  track("pyramids", "pyramids_faraoni", "Via dei Faraoni", "Grand Prix", "Through the gate of the colossi and round the great pyramid. Rocks fall on the road and sand drifts across it.", PYRAMIDS, FARAONI, "noon", 13, 8),
  track("pyramids", "pyramids_faraoni_rev", "Via dei Faraoni", "Reverse", "The pharaohs' road the other way round, the low sun on the dunes.", PYRAMIDS, reverse(FARAONI), "sunset", 13, 8),
  // One way only: from the Earth to the Moon.
  track("unicorns", "unicorns_arcobaleno", "Arcobaleno", "Grand Prix", "A road in the sunset sky over a sea of clouds, under a rainbow, with flying unicorns. Watch out for the popcorn!", UNICORNS, ARCOBALENO, "sunset", 13, 8),
  track("unicorns", "unicorns_arcobaleno_rev", "Arcobaleno", "Reverse", "The sky road the other way round, the sun in your eyes.", UNICORNS, reverse(ARCOBALENO), "sunset", 13, 8),
  track("space", "space_luna", "Earth to Moon", "Grand Prix", "Launch from the Earth, climb past Mars, Saturn and Jupiter and land on the Moon. Asteroids fall on the road, and a black hole comes for you.", SPACE, SPACE_ROAD, "noon", 13, 8),
];

export const ENVIRONMENTS: EnvironmentDef[] = [COASTAL, HILLS, DESERT, ALPINE, ANTARCTIC, VOLCANO, OCEAN, FOREST, PYRAMIDS, SPACE, UNICORNS];

export function getTrack(key: string): TrackDef {
  return TRACKS.find((t) => t.key === key) ?? TRACKS[0];
}
