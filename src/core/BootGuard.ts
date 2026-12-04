/**
 * Detects a start-up that never finished. On phones (iOS especially) the
 * browser silently kills and reloads a tab that runs out of memory, which
 * looks like "endless loading". We remember the last loading step in
 * localStorage; if the next start finds it unfinished, the game falls back
 * to the lightest quality.
 */
const KEY = "romanRace.boot";
/** A start older than this is not considered part of a crash loop. */
const RECENT_MS = 5 * 60 * 1000;

interface BootRecord {
  t: number;
  done: boolean;
  stage: string;
  attempts: number;
}

function read(): BootRecord | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as BootRecord) : null;
  } catch {
    return null;
  }
}

function write(r: BootRecord): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    /* storage full or blocked: the guard is optional */
  }
}

let current: BootRecord = { t: Date.now(), done: false, stage: "start", attempts: 1 };

/** Call first thing at start-up. Returns the unfinished previous start, if any. */
export function beginBoot(): { crashed: boolean; stage: string; attempts: number } {
  const prev = read();
  const crashed = !!prev && !prev.done && Date.now() - prev.t < RECENT_MS;
  current = { t: Date.now(), done: false, stage: "start", attempts: crashed ? prev!.attempts + 1 : 1 };
  write(current);
  return { crashed, stage: prev?.stage ?? "", attempts: current.attempts };
}

export function bootStage(stage: string): void {
  if (current.done) return;
  current.stage = stage;
  write(current);
}

export function finishBoot(): void {
  if (current.done) return;
  current.done = true;
  write(current);
}
