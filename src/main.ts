import "./ui/styles.css";
import { Game } from "./core/Game";
import { showBanner } from "./ui/Banner";
import { initRotation } from "./ui/Rotate";

// The game code is running: retire the plain-HTML boot screen of index.html.
(window as unknown as { __romanRaceStarted: boolean }).__romanRaceStarted = true;
document.getElementById("boot-screen")?.remove();

// Show unexpected errors on screen: phones have no developer console.
window.addEventListener("error", (e) => showBanner(`Error: ${e.message}`, "error"));
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason as Error | undefined;
  showBanner(`Error: ${r?.message ?? String(e.reason)}`, "error");
});

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const ui = document.getElementById("ui") as HTMLElement;
// A phone held upright: the game turns to landscape by itself.
let game: Game | null = null;
initRotation(document.getElementById("stage") as HTMLElement, () => game?.resize());

// Block browser gestures (pinch zoom, pull-to-refresh) while playing.
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("contextmenu", (e) => e.preventDefault());

game = new Game(canvas, ui);
game.start().catch((err: unknown) => {
  console.error(err);
  ui.innerHTML = `<div class="screen fatal"><h2>Roman Race could not start</h2>
    <p>Your browser or device may not support WebGL2. Try an up-to-date Chrome, Edge, Firefox or Safari.</p>
    <pre>${String((err as Error)?.message ?? err).replace(/</g, "&lt;")}</pre></div>`;
});

// Expose for debugging in the browser console.
(window as unknown as { romanRace: Game }).romanRace = game;
// Console command: setCredits(1000000)
const theGame = game;
(window as unknown as { setCredits: Game["setCredits"] }).setCredits = (credits) => theGame.setCredits(credits);
