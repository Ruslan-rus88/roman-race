// Hu-Changer check: a quick race, the magic spark hits the car ahead and it
// turns into a running human for 20 s, then back into a car. Photographs the
// flight, the change, the human running (close up) and the change back, and
// prints how fast the human goes and how long it lasts.
// Usage: node tools/human-shots.mjs [timeOfDay]   → .playwright/human-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const timeOfDay = process.argv[2] ?? "noon";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5196, strictPort: false }, logLevel: "error" });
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
  await page.screenshot({ path: path.join(out, `human-${name}.png`) });
  console.log("shot", name);
};

await page.evaluate((tod) => {
  const g = window.romanRace;
  g.save.data.settings.weapon = "human";
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, timeOfDay);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(3000);

const fired = await page.evaluate(() => {
  const g = window.romanRace;
  const w = g.session.weapons;
  w.charge = 1;
  // Slow motion for the weapon only (the photos are slower than the flight).
  w._update = w.update;
  w.update = (dt) => w._update(dt * 0.1);
  g.useWeapon();
  return w.busy;
});
console.log("fired:", fired);
for (let i = 0; i < 3; i++) {
  await page.waitForTimeout(500);
  await shot(`flight-${i}`);
}
// Through the hit and the change in slow motion.
await page.waitForFunction(() => window.romanRace.session.cars.some((c) => c.vehicle.speedCap === 7), null, { timeout: 20000 });
await page.waitForTimeout(800);
await shot("change");
await page.evaluate(() => {
  const w = window.romanRace.session.weapons;
  w.update = w._update;
});
const t0 = Date.now();

const look = async (dx, dy, dz) =>
  page.evaluate(
    ([dx, dy, dz]) => {
      const g = window.romanRace;
      const target = g.session.cars.find((c) => c.vehicle.speedCap === 7);
      if (!target) return null;
      const cam = g.world.camera;
      if (!cam._held) {
        cam._held = cam.update;
        cam.update = () => undefined;
      }
      const p = target.pose.position;
      const f = target.pose.forward;
      const r = target.pose.right;
      const c = cam.camera;
      c.position.set(p.x + f.x * dz + r.x * dx, p.y + dy, p.z + f.z * dz + r.z * dx);
      c.setTarget(p.add(new p.constructor(0, 0.2, 0)));
      return { id: target.id, kmh: Math.round(Math.abs(target.vehicle.speed) * 3.6), carShown: target.visual.root.isEnabled() };
    },
    [dx, dy, dz],
  );
await page.waitForTimeout(1500);
console.log("human:", JSON.stringify(await look(2.5, 1.2, 4.5)));
await page.waitForTimeout(150);
await shot("front");
console.log("human:", JSON.stringify(await look(-4, 1.1, -0.5)));
await page.waitForTimeout(150);
await shot("side");
console.log("human:", JSON.stringify(await look(-3, 2.2, -5)));
await page.waitForTimeout(150);
await shot("behind");

// Wait for the change back.
let last = null;
let changing = false;
for (;;) {
  const s = await look(-4.5, 1.6, -3);
  if (!s) break;
  last = s;
  if (Date.now() - t0 > 30000) break;
  if (!changing && s.carShown) {
    changing = true;
    await shot("back");
  }
  await page.waitForTimeout(200);
}
console.log("human for about", ((Date.now() - t0) / 1000 + 0.3).toFixed(1), "s; last", JSON.stringify(last));
await page.waitForTimeout(400);
await shot("after");
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
