/**
 * What of a save goes to the player's account, and how two copies of one
 * account's progress (two devices, or this device's guest progress) become one.
 *
 * Synced: profile, garage, career, records, and the player's name and weapon.
 * Not synced: the other settings (graphics, steering, volume… differ between
 * a phone and a computer) and ghost laps (large, and made again by racing).
 */
import { getCareerEvent } from "../game/Career";
import { migrate, type EventResult, type LapRecord, type SaveData, type Settings } from "./SaveManager";

export type SyncedSettings = Pick<Settings, "playerName" | "weapon">;
export type SyncedSave = Omit<SaveData, "settings"> & { settings: SyncedSettings };

/** The part of a save kept on the server. */
export function syncedPart(d: SaveData): SyncedSave {
  const { settings, ...rest } = d;
  return structuredClone({ ...rest, settings: { playerName: settings.playerName, weapon: settings.weapon } });
}

/** A save from the server, with this device's own settings (its name and weapon come from the account). */
export function fromSynced(remote: unknown, device: Settings, isMobile: boolean): SaveData {
  const r = remote && typeof remote === "object" ? (structuredClone(remote) as Record<string, unknown>) : {};
  const synced = (r.settings && typeof r.settings === "object" ? r.settings : {}) as Partial<SyncedSettings>;
  return migrate({ ...r, settings: { ...structuredClone(device), ...pick(synced) } }, isMobile);
}

const pick = (s: Partial<SyncedSettings>): Partial<SyncedSettings> => {
  const out: Partial<SyncedSettings> = {};
  if (typeof s.playerName === "string") out.playerName = s.playerName;
  if (typeof s.weapon === "string") out.weapon = s.weapon;
  return out;
};

/** True if the player has done anything with this save (a fresh one is not worth keeping). */
export function hasProgress(d: SaveData): boolean {
  const p = d.profile;
  return p.races > 0 || p.xp > 0 || p.credits !== 5000 || Object.keys(d.garage.builds).length > 0 || Object.keys(d.progress.career).length > 0 || Object.keys(d.records).length > 0;
}

/** The progress of a save as text, without its dates: equal for equal progress. */
export function progressKey(d: SaveData): string {
  return JSON.stringify({ ...syncedPart(d), updatedAt: "", createdAt: "" });
}

/** Whether two saves hold the same progress (the settings that are not synced aside). */
export function sameProgress(a: SaveData, b: SaveData): boolean {
  return progressKey(a) === progressKey(b);
}

const union = <T>(a: readonly T[] = [], b: readonly T[] = []): T[] => [...new Set([...a, ...b])];

function unionPerKey(a: Record<string, string[]>, b: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const k of union(Object.keys(a), Object.keys(b))) out[k] = union(a[k], b[k]);
  return out;
}

const validTime = (t: number | undefined): t is number => typeof t === "number" && t > 0 && Number.isFinite(t);

function mergeRecord(a: LapRecord | undefined, b: LapRecord | undefined): LapRecord {
  if (!a || !b) return { ...(a ?? b)! };
  const lap = !validTime(b.bestLap) || (validTime(a.bestLap) && a.bestLap <= b.bestLap) ? a : b;
  const race = [a.bestRace, b.bestRace].filter(validTime);
  return { bestLap: lap.bestLap, carId: lap.carId, date: lap.date, bestRace: race.length ? Math.min(...race) : 0 };
}

function mergeEvent(id: string, a: EventResult | undefined, b: EventResult | undefined): EventResult {
  if (!a || !b) return { ...(a ?? b)! };
  // Drift scores: higher is better; times and positions: lower.
  const lowerIsBetter = getCareerEvent(id)?.type !== "drift";
  const best = lowerIsBetter ? Math.min(a.best, b.best) : Math.max(a.best, b.best);
  return { stars: Math.max(a.stars, b.stars), best };
}

/**
 * One save from two copies of the same player's progress: everything either
 * copy has unlocked, bought or won, the best results of both, the highest
 * level. The things that are not a "best" (credits, the car picked, the
 * championship under way) come from the copy that has played more (more xp;
 * on a tie the later one). Settings are `local`'s (this device's), except the
 * name and weapon, which come with the rest.
 */
export function mergeSaves(local: SaveData, other: SaveData): SaveData {
  const lead = other.profile.xp > local.profile.xp || (other.profile.xp === local.profile.xp && other.updatedAt > local.updatedAt) ? other : local;
  const rest = lead === local ? other : local;
  const lg = lead.garage;
  const rg = rest.garage;

  const upgrades: SaveData["garage"]["upgrades"] = {};
  for (const car of union(Object.keys(lg.upgrades), Object.keys(rg.upgrades))) {
    const a = lg.upgrades[car] ?? {};
    const b = rg.upgrades[car] ?? {};
    const levels: Record<string, number> = {};
    for (const k of union(Object.keys(a), Object.keys(b))) levels[k] = Math.max((a as Record<string, number>)[k] ?? 0, (b as Record<string, number>)[k] ?? 0);
    upgrades[car] = levels;
  }

  const career: Record<string, EventResult> = {};
  for (const id of union(Object.keys(lead.progress.career), Object.keys(rest.progress.career))) career[id] = mergeEvent(id, lead.progress.career[id], rest.progress.career[id]);
  const records: Record<string, LapRecord> = {};
  for (const k of union(Object.keys(lead.records), Object.keys(rest.records))) records[k] = mergeRecord(lead.records[k], rest.records[k]);

  const owned = union(lg.owned, rg.owned);
  // Built cars of both; one that was changed on both: the later change. A scrapped one stays scrapped.
  const scrapped = union(rg.scrapped, lg.scrapped);
  const builds: SaveData["garage"]["builds"] = {};
  for (const id of union(Object.keys(lg.builds), Object.keys(rg.builds))) {
    if (scrapped.includes(id)) delete upgrades[id];
    else builds[id] = [lg.builds[id], rg.builds[id]].filter(Boolean).reduce((a, b) => (b.at > a.at ? b : a));
  }
  const merged: SaveData = structuredClone({
    ...lead,
    createdAt: lead.createdAt < rest.createdAt ? lead.createdAt : rest.createdAt,
    updatedAt: lead.updatedAt > rest.updatedAt ? lead.updatedAt : rest.updatedAt,
    profile: {
      ...lead.profile,
      level: Math.max(lead.profile.level, rest.profile.level),
      xp: Math.max(lead.profile.xp, rest.profile.xp),
      races: Math.max(lead.profile.races, rest.profile.races),
      wins: Math.max(lead.profile.wins, rest.profile.wins),
    },
    garage: {
      owned,
      selected: owned.includes(lg.selected) || lg.selected in builds ? lg.selected : owned[0],
      // What is put on a car: the leader's choice, else the other's.
      paint: { ...rg.paint, ...lg.paint },
      glow: { ...rg.glow, ...lg.glow },
      glass: { ...rg.glass, ...lg.glass },
      rim: { ...rg.rim, ...lg.rim },
      upgrades,
      colors: unionPerKey(lg.colors, rg.colors),
      glows: unionPerKey(lg.glows, rg.glows),
      tints: unionPerKey(lg.tints, rg.tints),
      wheels: unionPerKey(lg.wheels, rg.wheels),
      builds,
      parts: union(lg.parts, rg.parts),
      scrapped,
    },
    progress: {
      ...lead.progress,
      unlockedTracks: union(lead.progress.unlockedTracks, rest.progress.unlockedTracks),
      championshipsWon: union(lead.progress.championshipsWon, rest.progress.championshipsWon),
      career,
    },
    records,
    settings: { ...local.settings, playerName: lead.settings.playerName, weapon: lead.settings.weapon },
  });
  return merged;
}
