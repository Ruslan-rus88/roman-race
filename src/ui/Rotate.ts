/**
 * A phone held upright shows the game turned a quarter (landscape) instead of
 * asking to turn it, and nothing locks the screen's rotation. #stage (the
 * canvas and every menu) is turned 90° clockwise: turn the phone to the left
 * and it reads the right way up. When the phone itself turns to landscape the
 * stage is upright again.
 *
 * Pointer positions (clientX / clientY) stay in the page's frame: use
 * alongWidth() / stageX() for positions in the game's own frame. The styles
 * measure #stage (container queries), not the window.
 */
let rotated = false;
let stage: HTMLElement | null = null;

export const isRotated = (): boolean => rotated;

/** The element that holds the game (the canvas and the menus) */
export const stageElement = (): HTMLElement => stage ?? document.body;

/** A pointer's x in the game's frame (left to right as the player sees it) */
export function stageX(e: { clientX: number; clientY: number }): number {
  return rotated ? e.clientY : e.clientX;
}

/** Where a pointer is along an element's own width: 0 at its left edge, 1 at its right */
export function alongWidth(el: Element, e: { clientX: number; clientY: number }): number {
  const r = el.getBoundingClientRect();
  return rotated ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
}

/** A text field has the keyboard open: the window shrinks, but the frame must not flip. */
const typing = (): boolean => {
  const a = document.activeElement;
  return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
};

/** Phones (touch, small) held upright: tablets and desktops stay as they are. */
function wantRotation(): boolean {
  const w = window.innerWidth;
  const h = window.innerHeight;
  return window.matchMedia("(pointer: coarse)").matches && h > w && w <= 900;
}

/** Starts watching the window; `changed` runs after the frame changes (resize the engine). */
export function initRotation(el: HTMLElement, changed: () => void): void {
  stage = el;
  let last = "";
  const apply = () => {
    if (rotated && typing()) return;
    const want = wantRotation();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const key = `${want}:${w}x${h}`;
    if (key === last) return;
    last = key;
    rotated = want;
    document.documentElement.classList.toggle("rotated", want);
    if (want) {
      el.style.width = `${h}px`;
      el.style.height = `${w}px`;
      el.style.transform = `translateX(${w}px) rotate(90deg)`;
    } else {
      el.style.width = el.style.height = el.style.transform = "";
    }
    changed();
  };
  window.addEventListener("resize", apply);
  window.addEventListener("orientationchange", () => setTimeout(apply, 300));
  screen.orientation?.addEventListener?.("change", () => setTimeout(apply, 100));
  // After the keyboard closes, catch up with the window.
  document.addEventListener("focusout", () => setTimeout(apply, 350));
  apply();
}
