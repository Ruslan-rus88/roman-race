// Backwards check: a quick race, the rewind spark hits the car ahead and it
// rolls back along the road at 8 km/h. Photographs the flight and the car
// rolling back, prints its speed and how much ground it loses, then skips to
// the end of the 90 s and checks the car drives on.
// Usage: node tools/backwards-shots.mjs [timeOfDay]   → .playwright/backwards-*.png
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

const server = await createServer({ root, server: { port: 5197, strictPort: false }, logLevel: "error" });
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
  await page.screenshot({ path: path.join(out, `backwards-${name}.png`) });
  console.log("shot", name);
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

await page.evaluate((tod) => {
  const g = window.romanRace;
  g.save.data.settings.weapon = "backwards";
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, timeOfDay);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(4000);

await page.evaluate(() => {
  const g = window.romanRace;
  g.session.weapons.charge = 1;
  g.useWeapon();
});
await page.waitForTimeout(250);
await shot("flight");
await page.waitForFunction(() => window.romanRace.session.cars.some((c) => c.vehicle.rollTime > 0), null, { timeout: 5000 });
const target = await page.evaluate(() => window.romanRace.session.cars.find((c) => c.vehicle.rollTime > 0).id);
console.log("hit:", target);

const state = () =>
  page.evaluate((id) => {
    const c = window.romanRace.session.cars.find((x) => x.id === id);
    const v = c.vehicle.body.getLinearVelocity();
    return { progress: c.state.progress, kmh: Math.hypot(v.x, v.z) * 3.6, along: c.vehicle.speed * 3.6, roll: c.vehicle.rollTime, lateral: c.state.lateral };
  }, target);
const look = (dx, dy, dz) =>
  page.evaluate(
    ([id, dx, dy, dz]) => {
      const g = window.romanRace;
      const c = g.session.cars.find((x) => x.id === id);
      const cam = g.world.camera;
      if (!cam._held) {
        cam._held = cam.update;
        cam.update = () => undefined;
      }
      const p = c.pose.position;
      const f = c.pose.forward;
      const r = c.pose.right;
      cam.camera.position.set(p.x + f.x * dz + r.x * dx, p.y + dy, p.z + f.z * dz + r.z * dx);
      cam.camera.setTarget(p.add(new p.constructor(0, 0.6, 0)));
    },
    [target, dx, dy, dz],
  );

// Let it slow down, then measure the roll for 6 s.
await page.waitForTimeout(2000);
const s0 = await state();
await look(-6, 3.5, -7);
await page.waitForTimeout(200);
await shot("rolling-behind");
await look(7, 2.5, 1);
await page.waitForTimeout(3000);
await shot("rolling-side");
await page.waitForTimeout(2800);
const s1 = await state();
const dt = 6;
console.log(`rolling: ${s1.kmh.toFixed(1)} km/h flat, ${s1.along.toFixed(1)} km/h along the car (negative: backwards); lost ${(s0.progress - s1.progress).toFixed(1)} m of the race in ${dt} s; lateral ${s0.lateral.toFixed(1)} → ${s1.lateral.toFixed(1)} m; ${s1.roll.toFixed(1)} s left`);
check(Math.abs(s1.kmh - 8) < 1.5, "rolls at about 8 km/h");
check(s1.along < -5, "rolls backwards, facing the way it was going");
const lost = s0.progress - s1.progress;
check(lost > 10 && lost < 16, "loses about 13 m of the race in 6 s");
check(s1.roll > 80, "the roll lasts 90 s");

// Skip to the end of the 90 s: the car drives on.
await page.evaluate((id) => {
  const s = window.romanRace.session;
  const c = s.cars.find((x) => x.id === id);
  const w = s.weapons;
  const h = w.hits.find((x) => x.car === c);
  h.t = h.length - 0.5;
  c.vehicle.rollTime = 0.5;
}, target);
await page.waitForTimeout(4000);
const s2 = await state();
console.log(`after: ${s2.along.toFixed(1)} km/h, roll ${s2.roll.toFixed(1)} s`);
check(s2.roll === 0 && s2.along > 20, "drives on forward after the roll");
await shot("after");
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
