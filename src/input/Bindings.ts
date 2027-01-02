/** Remappable keyboard controls: each action has up to two keys (KeyboardEvent.code). */

export type BindAction =
  | "accelerate"
  | "brake"
  | "left"
  | "right"
  | "handbrake"
  | "shiftUp"
  | "shiftDown"
  | "camera"
  | "lookBack"
  | "lights"
  | "weapon"
  | "boost"
  | "fly"
  | "reset"
  | "pause";

export type KeyBindings = Record<BindAction, string[]>;

export const BIND_ACTIONS: { id: BindAction; label: string }[] = [
  { id: "accelerate", label: "Accelerate" },
  { id: "brake", label: "Brake / reverse" },
  { id: "left", label: "Steer left" },
  { id: "right", label: "Steer right" },
  { id: "handbrake", label: "Handbrake" },
  { id: "shiftUp", label: "Shift up (manual)" },
  { id: "shiftDown", label: "Shift down (manual)" },
  { id: "camera", label: "Change camera view" },
  { id: "lookBack", label: "Look back" },
  { id: "lights", label: "Headlights on / off" },
  { id: "weapon", label: "Use weapon" },
  { id: "boost", label: "Booster" },
  { id: "fly", label: "Fly (NEXUS R-1)" },
  { id: "reset", label: "Reset to track" },
  { id: "pause", label: "Pause" },
];

export function defaultBindings(): KeyBindings {
  return {
    accelerate: ["KeyW", "ArrowUp"],
    brake: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    // Right Shift next to the arrows: most laptop keyboards can't send
    // ↑ + ← + Space together (key ghosting), but modifier keys never ghost.
    handbrake: ["Space", "ShiftRight"],
    shiftUp: ["KeyE", "ShiftLeft"],
    shiftDown: ["KeyQ", "ControlLeft"],
    camera: ["KeyC", "KeyV"],
    lookBack: ["KeyB"],
    lights: ["KeyL"],
    weapon: ["KeyF"],
    boost: ["KeyN"],
    fly: ["KeyH"],
    reset: ["KeyR"],
    pause: ["Escape", "KeyP"],
  };
}

/** Fills in missing actions (older saves) and drops anything that is not a list of codes. */
export function normalizeBindings(raw: unknown): KeyBindings {
  const def = defaultBindings();
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  for (const { id } of BIND_ACTIONS) {
    const v = r[id];
    if (Array.isArray(v) && v.every((c) => typeof c === "string")) def[id] = (v as string[]).slice(0, 2);
  }
  // Saves from before the NEXUS R-1 have no key to fly: H, unless the player uses it for something else.
  if (!Array.isArray(r.fly)) {
    const used = new Set(BIND_ACTIONS.flatMap(({ id }) => (id === "fly" ? [] : def[id])));
    def.fly = ["KeyH", "KeyG", "KeyT", "KeyJ", "KeyK", "KeyY", "KeyU", "KeyM", "KeyX", "KeyZ", "KeyO", "KeyI"].filter((k) => !used.has(k)).slice(0, 1);
  }
  return def;
}

/** Adds keys that later versions made default (if the player hasn't used them for something else). */
export function addNewDefaults(b: KeyBindings): KeyBindings {
  const used = new Set(BIND_ACTIONS.flatMap((a) => b[a.id]));
  if (!used.has("KeyV") && b.camera.length < 2) b.camera.push("KeyV");
  if (!used.has("KeyL") && b.lights.length === 0) b.lights.push("KeyL");
  if (!used.has("KeyF") && b.weapon.length === 0) b.weapon.push("KeyF");
  if (!used.has("ShiftRight") && b.handbrake.length < 2) b.handbrake.push("ShiftRight");
  return b;
}

/**
 * Binds `code` to slot `slot` of `action`. A key can only do one thing, so it
 * is removed from any other action first. Escape stays on Pause so the game
 * can always be paused.
 */
export function rebind(b: KeyBindings, action: BindAction, slot: number, code: string): KeyBindings {
  const next = normalizeBindings(b);
  for (const { id } of BIND_ACTIONS) next[id] = next[id].filter((c) => c !== code);
  const list = next[action];
  if (slot < list.length) list[slot] = code;
  else list.push(code);
  next[action] = list.slice(0, 2);
  if (!next.pause.includes("Escape")) next.pause = ["Escape", ...next.pause].slice(0, 2);
  return next;
}

export function clearBinding(b: KeyBindings, action: BindAction, slot: number): KeyBindings {
  const next = normalizeBindings(b);
  // Every action keeps at least one key (and Pause keeps Escape).
  if (next[action].length <= 1 || (action === "pause" && next.pause[slot] === "Escape")) return next;
  next[action].splice(slot, 1);
  return next;
}

/** Readable key name: "KeyW" → "W", "ArrowLeft" → "←". */
export function keyLabel(code: string | undefined): string {
  if (!code) return "—";
  const special: Record<string, string> = {
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Space: "Space",
    Escape: "Esc",
    ShiftLeft: "L-Shift",
    ShiftRight: "R-Shift",
    ControlLeft: "L-Ctrl",
    ControlRight: "R-Ctrl",
    AltLeft: "L-Alt",
    AltRight: "R-Alt",
    Enter: "Enter",
    Backspace: "Backspace",
    Tab: "Tab",
  };
  if (special[code]) return special[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return "Num " + code.slice(6);
  return code;
}
