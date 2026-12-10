// Snow Cannon check: a race with the gRSport, the cannon fires a snowflake at
// the car ahead; photographs the flight, the car buried in snow (close up),
// how long it is held, and the heap melting away.
// Usage: node tools/snow-shots.mjs [timeOfDay]   → .playwright/snow-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
const timeOfDay = process.argv[2] ?? "noon";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5195, strictPort: false }, logLevel: "error" });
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
  await page.screenshot({ path: path.join(out, `snow-${name}.png`) });
  console.log("shot", name);
};

await page.evaluate((tod) => {
  const g = window.romanRace;
  const s = g.save.data;
  if (!s.garage.owned.includes("grsport")) s.garage.owned.push("grsport");
  s.settings.weapon = "snow";
  g.setup.carId = "grsport";
  g.setup.paint = undefined;
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup, paint: s.garage.paint.grsport ?? "#f2f2f2" }, { kind: "quick" });
}, timeOfDay);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(3000);

// Fire.
const fired = await page.evaluate(() => {
  const g = window.romanRace;
  g.session.weapons.charge = 1;
  // Slow motion for the weapon only (the photos are slower than the flight).
  const w = g.session.weapons;
  w._update = w.update;
  w.update = (dt) => w._update(dt * 0.1);
  g.useWeapon();
  return w.busy;
});
console.log("fired:", fired);
for (let i = 0; i < 4; i++) {
  await page.waitForTimeout(500);
  await shot(`flight-${i}`);
}
await page.evaluate(() => {
  const w = window.romanRace.session.weapons;
  w.update = w._update;
});
await page.waitForFunction(() => window.romanRace.session.cars.some((c) => c.vehicle.stunTime > 0), null, { timeout: 5000 });
const t0 = Date.now();
await page.waitForTimeout(400);
await shot("hit");

// Close-up of the buried car: hold the race camera and look at it.
const look = async (dx, dy, dz) =>
  page.evaluate(
    ([dx, dy, dz]) => {
      const g = window.romanRace;
      const target = g.session.cars.find((c) => c.vehicle.stunTime > 0);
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
      c.setTarget(p.add(new p.constructor(0, 0.3, 0)));
      return { id: target.id, stun: target.vehicle.stunTime.toFixed(1), kmh: Math.round(target.vehicle.speedKmh ?? 0) };
    },
    [dx, dy, dz],
  );
console.log("buried:", JSON.stringify(await look(4.5, 2.2, 5)));
await page.waitForTimeout(500);
await shot("buried-front");
console.log("buried:", JSON.stringify(await look(-5.5, 1.6, -3)));
await page.waitForTimeout(1500);
await shot("buried-side");

// Wait for the end: the heap melts, the car drives on.
let last = null;
for (;;) {
  const s = await look(-5.5, 1.6, -3);
  if (!s) break;
  last = s;
  if (Date.now() - t0 > 30000) break;
  if (Number(s.stun) < 0.5) {
    await shot("melting");
  }
  await page.waitForTimeout(250);
}
console.log("held for about", ((Date.now() - t0) / 1000).toFixed(1), "s; last", JSON.stringify(last));
await page.waitForTimeout(400);
await shot("after");
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
