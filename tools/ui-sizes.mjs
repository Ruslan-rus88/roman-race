// Every menu at several window sizes: a desktop, a small window, a phone held
// sideways and a phone held upright (the game turns itself, Rotate.ts).
// Screenshots each one and checks that every button can be reached (scrolled
// to) and is on top where it is drawn, so a tap on it hits it.
// Usage: node tools/ui-sizes.mjs [sizeName ...]   → .playwright/ui-<size>-<screen>.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const SIZES = {
  desktop: { viewport: { width: 1280, height: 720 } },
  small: { viewport: { width: 869, height: 519 } },
  phone: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  upright: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
const only = process.argv.slice(2);

const server = await createServer({ root, server: { port: 5199, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
let failed = 0;

/** Buttons and fields of the open dialog (else of the screen) that can't be reached or tapped */
const unreachable = (page) =>
  page.evaluate(async () => {
    const top = document.querySelector(".choice-dialog") ?? document.querySelector("#ui > .screen:last-of-type");
    if (!top) return ["no screen"];
    const bad = [];
    const items = [...top.querySelectorAll("button, input, select, .opt, .gs-arrow")].filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== "hidden");
    for (const b of items) {
      b.scrollIntoView({ block: "center", inline: "center" });
      await new Promise((r) => requestAnimationFrame(r));
      const r = b.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const offscreen = x < 0 || y < 0 || x > innerWidth || y > innerHeight;
      if (offscreen || !hit || !(b === hit || b.contains(hit) || hit.contains(b))) bad.push(`${b.tagName.toLowerCase()}.${[...b.classList].join(".")} "${(b.textContent || b.getAttribute("aria-label") || "").trim().slice(0, 24)}"${offscreen ? " off screen" : ` covered by ${hit?.tagName.toLowerCase()}.${hit ? [...hit.classList].join(".") : ""}`}`);
    }
    top.querySelectorAll(".screen, .choice-body, .lobby-side").forEach((s) => (s.scrollTop = 0));
    if (top.scrollTop !== undefined) top.scrollTop = 0;
    return bad;
  });

for (const [name, opts] of Object.entries(SIZES).filter(([n]) => !only.length || only.includes(n))) {
  const context = await browser.newContext(opts);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto(server.resolvedUrls.local[0] + "?quality=low");
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
  console.log(`--- ${name} ${opts.viewport.width}x${opts.viewport.height} rotated=${await page.evaluate(() => document.documentElement.classList.contains("rotated"))}`);
  const look = async (screen) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `ui-${name}-${screen}.png`) });
    const bad = await unreachable(page);
    console.log(`${bad.length ? "FAIL" : "ok  "} ${screen}${bad.length ? ": " + bad.join("; ") : ""}`);
    failed += bad.length ? 1 : 0;
  };
  const run = (fn, arg) => page.evaluate(fn, arg);
  const click = async (sel) => {
    await page.locator(sel).first().click();
    await page.waitForTimeout(300);
  };
  const closeDialog = () => page.keyboard.press("Escape");

  await run(() => window.romanRace.showMenu());
  await look("menu");
  await run(() => window.romanRace.showSetup("quick"));
  await look("setup");
  await click(".track-pick .pick-btn");
  await look("setup-tracks");
  await click(".choice-dialog .choice:nth-child(3)");
  await click(".weapon-btn");
  await look("setup-weapons");
  await closeDialog();
  await click(".car-pick .pick-btn");
  await look("setup-cars");
  await closeDialog();
  await run(() => window.romanRace.showCustomMaps());
  await look("custom");
  await run(() => window.romanRace.showMultiplayer());
  await look("online");
  await run(() => {
    const g = window.romanRace;
    const carId = g.save.data.garage.selected;
    const room = {
      code: "TXDQ",
      name: "Via Appia",
      hostId: "me",
      players: [
        { id: "me", name: "Rus", carId, paint: "#c02020", weapon: "electro" },
        { id: "b", name: "Bravo", carId, paint: "#2050c0", weapon: "fire" },
        // The longest names there are, and a car built in the Workshop.
        { id: "c", name: "WWWWWWWWWWWWWWWW", carId, build: { id: "my_1", v: 1, name: "MMMMMMMMMMMMMMMM", parts: {}, sizes: {}, look: {} }, paint: "#20c050", weapon: "fire" },
      ],
      setup: null,
      cars: "all",
      weapons: true,
      locked: true,
    };
    g.menus.showLobby({ room, you: "me", carId, preview: (id) => g.previewCar(id), changeSetup: () => {}, changeCar: () => {}, changeMe: () => {}, ready: () => {}, start: () => {}, leave: () => {} });
  });
  await look("lobby");
  await click(".lobby-loadout .pick-btn");
  await look("lobby-loadout");
  await closeDialog();
  await click(".lobby-track .pick-btn");
  await look("lobby-tracks");
  await closeDialog();
  await run(() => {
    const g = window.romanRace;
    const carId = g.save.data.garage.selected;
    g.menus.showLobby({
      room: { code: "ABCD", name: "Colosseo", hostId: "b", players: [{ id: "me", name: "Rus", carId, paint: "#c02020" }, { id: "b", name: "Bravo", carId, paint: "#2050c0" }], setup: { trackKey: "volcano_cratere", laps: 3, timeOfDay: "noon", weather: "clear" }, cars: "owned", weapons: false, locked: false },
      you: "me", carId, preview: (id) => g.previewCar(id), changeSetup: () => {}, changeCar: () => {}, changeMe: () => {}, ready: () => {}, start: () => {}, leave: () => {},
    });
  });
  await look("lobby-guest");
  await run(() => window.romanRace.showSettings(() => window.romanRace.showMenu()));
  await look("settings");
  await run(() => window.romanRace.showGarage(undefined, true));
  await look("workshop-empty");
  await run(() => {
    const g = window.romanRace;
    g.save.data.garage.selected = g.save.saveBuild({ name: "Long name here 1", parts: { engine: "v8", nose: "shark" } });
    g.showGarage(g.save.data.garage.selected, true);
  });
  await look("workshop-car");
  await run(() => window.romanRace.showBuilder(window.romanRace.save.builtCars()[0].id));
  for (const t of ["Body", "Wheels", "Extras"]) {
    await click(`.bd-tab:has-text("${t}")`);
    await look(`builder-${t.toLowerCase()}`);
  }
  await run(() => window.romanRace.showCareer());
  await look("career");
  await run(() => window.romanRace.showChampionships());
  await look("champs");
  await context.close();
}
await browser.close();
await server.close();
console.log(failed ? `${failed} screens with unreachable buttons` : "all buttons reachable");
process.exit(failed ? 1 : 0);
