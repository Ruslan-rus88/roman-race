// Rocket check: a quick race in the Tank, its rocket hits the car ahead:
// the blast throws it up and over, then it lies wrecked, burning and smoking,
// for 15 s. Photographs the tank, the flight, the blast and the wreck, then
// skips to the end and checks the car drives on.
// Usage: node tools/rocket-shots.mjs [timeOfDay]   → .playwright/rocket-*.png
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
  await page.screenshot({ path: path.join(out, `rocket-${name}.png`) });
  console.log("shot", name);
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

await page.evaluate((tod) => {
  const g = window.romanRace;
  g.save.data.settings.weapon = "rocket";
  g.setup.carId = "tank";
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, timeOfDay);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("car:", await page.evaluate(() => window.romanRace.session.player.def.id), "weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(4000);
await shot("driving");

// Record how high the blast throws the hit car (every frame).
const target = await page.evaluate(() => {
  const s = window.romanRace.session;
  window.maxY = 0;
  s.player.visual.root.getScene().onBeforeRenderObservable.add(() => {
    for (const c of s.cars) if (c !== s.player) window.maxY = Math.max(window.maxY, c.visual.root.position.y);
  });
  s.weapons.charge = 1;
  window.romanRace.useWeapon();
  return s.weapons.shots[0].target.id;
});
await page.waitForTimeout(120);
await shot("flight");
await page.waitForFunction((id) => window.romanRace.session.cars.find((c) => c.id === id).vehicle.stunTime > 0, target, { timeout: 5000 });
await page.waitForTimeout(150);
await shot("blast");
const stun0 = await page.evaluate((id) => window.romanRace.session.cars.find((c) => c.id === id).vehicle.stunTime, target);
console.log("hit:", target, "stun", stun0.toFixed(2));
check(stun0 > 12 && stun0 <= 15, "the rocket holds the car for 15 s (some of it gone while the picture was taken)");

const state = () =>
  page.evaluate((id) => {
    const c = window.romanRace.session.cars.find((x) => x.id === id);
    const v = c.vehicle.body.getLinearVelocity();
    return { kmh: Math.hypot(v.x, v.z) * 3.6, along: c.vehicle.speed * 3.6, stun: c.vehicle.stunTime, y: c.visual.root.position.y, roll: c.visual.root.rotation.z };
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
      cam.camera.setTarget(p.add(new p.constructor(0, 0.8, 0)));
    },
    [target, dx, dy, dz],
  );
await page.waitForTimeout(800);
const maxY = await page.evaluate(() => window.maxY);
console.log(`thrown up ${maxY.toFixed(2)} m`);
check(maxY > 1.5, "the blast throws the car up");
await look(-8, 3, -9);
await page.waitForTimeout(200);
await shot("burning");
await page.waitForTimeout(1800);
await look(6, 2.5, 4);
await page.waitForTimeout(300);
await shot("wreck");
await page.waitForTimeout(2000);
const s1 = await state();
console.log(`wrecked: ${s1.kmh.toFixed(1)} km/h, ${s1.stun.toFixed(1)} s left, root y ${s1.y.toFixed(2)}`);
check(s1.kmh < 3, "the wreck stays put");
await look(-5, 4, -6);
await page.waitForTimeout(200);
await shot("wreck-behind");

// Skip to the end of the 15 s: the car drives on.
await page.evaluate((id) => {
  const s = window.romanRace.session;
  const c = s.cars.find((x) => x.id === id);
  const h = s.weapons.hits.find((x) => x.car === c);
  h.t = h.length - 0.5;
  c.vehicle.stunTime = 0.5;
}, target);
await page.waitForTimeout(4000);
const s2 = await state();
console.log(`after: ${s2.along.toFixed(1)} km/h, stun ${s2.stun.toFixed(1)} s, root roll ${s2.roll.toFixed(2)}`);
check(s2.stun === 0 && s2.along > 20 && s2.roll === 0, "drives on after the 15 s, upright");
await shot("after");
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
