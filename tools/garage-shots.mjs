// Garage customisation check: opens the Garage, tries on and buys a window
// tint, rims and an underglow, and photographs each step; then starts a night
// race to see the underglow on the road.
// Usage: node tools/garage-shots.mjs [carId]   → .playwright/garage-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
const carId = process.argv[2] ?? "gladius";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5194, strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
const shot = async (name) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(out, `garage-${name}.png`) });
  console.log("shot", name);
};
const credits = () => page.evaluate(() => window.romanRace.save.data.profile.credits);
const tab = (label) => page.locator(".gs-actions button", { hasText: new RegExp(`^${label}$`) }).click();

await page.evaluate((id) => {
  const g = window.romanRace;
  g.save.data.profile.credits = 50000;
  g.save.data.garage.selected = id;
  g.setup.carId = id;
  g.showGarage();
}, carId);
await page.waitForSelector(".garage-show");
await shot("0-start");

// Window tint: try Ruby on, then buy it.
await tab("Glass");
await page.click('.gs-drawer button[aria-label^="Ruby"]');
await shot("1-glass-try");
let before = await credits();
await page.locator(".paint-bar button", { hasText: "Unlock" }).click();
console.log("glass bought:", before - (await credits()), "credits, tint now", await page.evaluate((id) => window.romanRace.save.glassOf(id), carId));
await shot("2-glass-bought");

// Rims: gold.
await tab("Rims");
await page.click('.gs-drawer button[aria-label^="Gold"]');
before = await credits();
await page.locator(".paint-bar button", { hasText: "Unlock" }).click();
console.log("rims bought:", before - (await credits()), "credits, rims now", await page.evaluate((id) => window.romanRace.save.rimOf(id), carId));
await shot("3-rims-bought");

// Underglow: try Cyan, buy it, then try Rainbow (animated) and cancel.
await tab("Underglow");
await page.click('.gs-drawer button[aria-label^="Cyan"]');
await shot("4-glow-try");
before = await credits();
await page.locator(".paint-bar button", { hasText: "Unlock" }).click();
console.log("glow bought:", before - (await credits()), "credits, glow now", await page.evaluate((id) => window.romanRace.save.glowOf(id), carId));
await shot("5-glow-bought");
await page.click('.gs-drawer button[aria-label^="Rainbow"]');
await shot("6-rainbow-try");
await page.locator(".paint-bar button", { hasText: "Cancel" }).click();
console.log("after cancel glow is", await page.evaluate((id) => window.romanRace.save.glowOf(id), carId));

// Low camera at the car: tubes and the pool on the ground.
await page.evaluate(() => {
  document.getElementById("ui").style.visibility = "hidden";
  const g = window.romanRace;
  g.showcase = null;
  const node = g.showcaseNode;
  const m = node.getWorldMatrix();
  const V = node.position.constructor;
  const cam = g.world.camera.camera;
  cam.position.copyFrom(V.TransformCoordinates(new V(3.6, 0.55, 3.2), m));
  cam.setTarget(V.TransformCoordinates(new V(0, -0.2, 0), m));
});
await shot("7-glow-close");
await page.evaluate(() => (document.getElementById("ui").style.visibility = ""));

// Phone in landscape: the garage with a drawer open.
await page.setViewportSize({ width: 844, height: 390 });
await shot("9-phone");
await page.setViewportSize({ width: 1280, height: 720 });

// Rainbow on, then a night race: the underglow goes with the car.
await page.evaluate((id) => window.romanRace.save.unlockGlow(id, "rainbow"), carId);
await page.locator(".gs-back button").click();
await page.waitForSelector(".main-menu");
await page.evaluate(() => {
  const g = window.romanRace;
  g.setup.timeOfDay = "night";
  g.setup.opponents = 3;
  void g.startRace(g.setup, { kind: "quick" });
});
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
await page.evaluate(() => window.romanRace.session.enableAutopilot?.(0.8));
for (let i = 0; i < 3; i++) {
  await page.waitForTimeout(2500);
  await shot(`8-night-${i}`);
}
console.log("race glow:", await page.evaluate(() => { const ss = window.romanRace.session; return JSON.stringify({ cfg: ss.config.underglow, rim: ss.config.rim, glass: ss.config.glass, cars: ss.cars?.map((c) => [c.isPlayer ?? c.name, c.visual?.glowId]), player: Object.keys(ss.player ?? {}).slice(0, 12) }); }));

console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
