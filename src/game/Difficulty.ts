export type DifficultyId = "rookie" | "amateur" | "pro" | "legend";

export interface Assists {
  abs: boolean;
  tcs: boolean;
  /** Stability control strength 0..1 */
  stability: number;
  /** Steering assist strength 0..1 (counter-steer help, speed-sensitive steering) */
  steering: number;
  /** Automatic braking before corners 0..1 */
  braking: number;
  racingLine: boolean;
  autoGearbox: boolean;
}

export interface DifficultyDef {
  id: DifficultyId;
  name: string;
  description: string;
  /** AI target speed relative to the computed racing-line speed */
  aiPace: number;
  /** AI driving aggression 0..1 (overtakes, late braking) */
  aiAggression: number;
  /** AI mistake chance per corner 0..1 */
  aiMistakes: number;
  /** How strongly AI ahead of the player slows down 0..1 */
  rubberBand: number;
  assists: Assists;
  damage: "off" | "visual" | "light" | "full";
  rewardMultiplier: number;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  rookie: {
    id: "rookie",
    name: "Rookie",
    description: "All driving aids on. Calm opponents who wait for you.",
    aiPace: 0.84,
    aiAggression: 0.1,
    aiMistakes: 0.15,
    rubberBand: 1,
    assists: { abs: true, tcs: true, stability: 1, steering: 1, braking: 0.6, racingLine: true, autoGearbox: true },
    damage: "off",
    rewardMultiplier: 1,
  },
  amateur: {
    id: "amateur",
    name: "Amateur",
    description: "ABS, traction control and a racing line in corners.",
    aiPace: 0.91,
    aiAggression: 0.35,
    aiMistakes: 0.08,
    rubberBand: 0.5,
    assists: { abs: true, tcs: true, stability: 0.6, steering: 0.6, braking: 0, racingLine: true, autoGearbox: true },
    damage: "visual",
    rewardMultiplier: 1.25,
  },
  pro: {
    id: "pro",
    name: "Pro",
    description: "Only ABS. Opponents overtake and defend.",
    aiPace: 0.97,
    aiAggression: 0.65,
    aiMistakes: 0.03,
    rubberBand: 0.15,
    assists: { abs: true, tcs: false, stability: 0, steering: 0.25, braking: 0, racingLine: false, autoGearbox: true },
    damage: "light",
    rewardMultiplier: 1.6,
  },
  legend: {
    id: "legend",
    name: "Legend",
    description: "No aids. Fast, aggressive opponents. Pure physics.",
    aiPace: 1.01,
    aiAggression: 0.9,
    aiMistakes: 0.01,
    rubberBand: 0,
    assists: { abs: false, tcs: false, stability: 0, steering: 0, braking: 0, racingLine: false, autoGearbox: true },
    damage: "full",
    rewardMultiplier: 2,
  },
};

export const DIFFICULTY_ORDER: DifficultyId[] = ["rookie", "amateur", "pro", "legend"];
