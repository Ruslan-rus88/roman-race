export type SurfaceId = "asphalt" | "curb" | "grass" | "sand" | "gravel" | "dirt" | "snow" | "ice" | "iceRoad" | "sandRoad";

export interface SurfaceDef {
  /** Friction multiplier on top of the tire's own grip */
  grip: number;
  /** Rolling resistance coefficient */
  crr: number;
  /** Random vertical jolt amplitude (N per kN of load) to feel rough surfaces */
  roughness: number;
  /** Wet weather multiplier */
  wetGrip: number;
  /** Particles kicked up when driving on it */
  particles: "smoke" | "dust" | "grass" | "snow" | "none";
  /** Particle color (r, g, b 0..1) */
  particleColor: [number, number, number];
  /** Leaves black skid marks */
  skids: boolean;
}

export const SURFACES: Record<SurfaceId, SurfaceDef> = {
  asphalt: { grip: 1.0, crr: 0.013, roughness: 0, wetGrip: 0.72, particles: "smoke", particleColor: [0.85, 0.85, 0.85], skids: true },
  curb: { grip: 0.92, crr: 0.016, roughness: 0.06, wetGrip: 0.55, particles: "smoke", particleColor: [0.85, 0.85, 0.85], skids: true },
  grass: { grip: 0.55, crr: 0.06, roughness: 0.05, wetGrip: 0.7, particles: "grass", particleColor: [0.35, 0.45, 0.2], skids: false },
  sand: { grip: 0.45, crr: 0.18, roughness: 0.04, wetGrip: 0.95, particles: "dust", particleColor: [0.85, 0.75, 0.55], skids: false },
  gravel: { grip: 0.62, crr: 0.05, roughness: 0.08, wetGrip: 0.85, particles: "dust", particleColor: [0.6, 0.55, 0.5], skids: false },
  dirt: { grip: 0.68, crr: 0.04, roughness: 0.05, wetGrip: 0.6, particles: "dust", particleColor: [0.55, 0.42, 0.3], skids: false },
  snow: { grip: 0.38, crr: 0.05, roughness: 0.02, wetGrip: 1, particles: "snow", particleColor: [0.95, 0.95, 1], skids: false },
  ice: { grip: 0.16, crr: 0.01, roughness: 0, wetGrip: 1, particles: "none", particleColor: [1, 1, 1], skids: false },
  /** Antarctica: the racing surface is hard, rough-cut ice. Slippery, but raceable on tires. */
  iceRoad: { grip: 0.62, crr: 0.011, roughness: 0, wetGrip: 0.92, particles: "snow", particleColor: [0.9, 0.95, 1], skids: false },
  /** Pyramids: sand blown over the road. The wheels sink in and slide: slow and slippery. */
  sandRoad: { grip: 0.55, crr: 0.5, roughness: 0.06, wetGrip: 1, particles: "dust", particleColor: [0.9, 0.76, 0.5], skids: false },
};

/**
 * Effective friction of a surface: 0 = dry, 1 = fully wet. `loose` (0..1) is
 * the share of the lost grip that off-road tires keep off the asphalt.
 */
export function surfaceGrip(id: SurfaceId, wetness: number, loose = 0): number {
  const s = SURFACES[id];
  const grip = s.grip * (1 + (s.wetGrip - 1) * Math.max(0, Math.min(1, wetness)));
  return loose && id !== "asphalt" && id !== "curb" ? grip + (1 - grip) * loose : grip;
}
