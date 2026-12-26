// Turn Ice Cream check: a quick race in the Ice Cream car; its weapon turns
// the car ahead into a giant melting ice cream cone that crawls along. The
// time is 10 s a place of the thrower (60 s from the last). Photographs the
// flight, the cone and the melting, then skips to the end and checks the car
// is back and drives on.
// Usage: node tools/icecream-shots.mjs [timeOfDay]   → .playwright/icecream-*.png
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

const server = await createServer({ root, server: { port: 5198, strictPort: false }, logLevel: "error" });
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
  await page.screenshot({ path: path.join(out, `icecream-${name}.png`) });
  console.log("shot", name);
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

await page.evaluate((tod) => {
  const g = window.romanRace;
  g.save.data.settings.weapon = "icecream";
  g.setup.carId = "icecream";
  g.setup.paint = undefined;
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, timeOfDay);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("car:", await page.evaluate(() => window.romanRace.session.player.def.id), "weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(4000);
await shot("driving");

const fired = await page.evaluate(() => {
  const s = window.romanRace.session;
  s.weapons.charge = 1;
  window.romanRace.useWeapon();
  const shotTo = s.weapons.shots[0]?.target;
  return { target: shotTo?.id, place: s.player.position, field: s.cars.length };
});
console.log("fired from place", fired.place, "of", fired.field, "at", fired.target);
const target = fired.target;
await page.waitForTimeout(150);
await shot("flight");
await page.waitForFunction((id) => window.romanRace.session.weapons.hits.some((h) => h.car.id === id), target, { timeout: 5000 });
const hit = await page.evaluate((id) => {
  const s = window.romanRace.session;
  const h = s.weapons.hits.find((x) => x.car.id === id);
  return { length: h.length, cap: h.car.vehicle.speedCap };
}, target);
const want = fired.place >= fired.field ? 60 : Math.min(50, 10 * fired.place);
console.log(`ice cream for ${hit.length} s (want ${want}), speed cap ${hit.cap} m/s`);
check(hit.length === want, "the time is set by the thrower's place");
check(hit.cap <= 3, "the cone only crawls");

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
      cam.camera.setTarget(p.add(new p.constructor(0, 1.6, 0)));
    },
    [target, dx, dy, dz],
  );
await page.waitForTimeout(700);
await look(6, 2.5, 7);
await page.waitForTimeout(300);
await shot("cone");
// Later on: it has melted a good deal.
await page.evaluate((id) => {
  const h = window.romanRace.session.weapons.hits.find((x) => x.car.id === id);
  h.t = h.length * 0.8;
}, target);
await page.waitForTimeout(300);
await look(-6, 3, -7);
await page.waitForTimeout(300);
await shot("melting");
const kmh = await page.evaluate((id) => Math.abs(window.romanRace.session.cars.find((x) => x.id === id).vehicle.speed) * 3.6, target);
console.log(`cone speed ${kmh.toFixed(1)} km/h`);
check(kmh < 12, "the cone crawls (under 12 km/h)");

// To the end: the car is back and drives on.
await page.evaluate((id) => {
  const h = window.romanRace.session.weapons.hits.find((x) => x.car.id === id);
  h.t = h.length - 0.01;
}, target);
await page.waitForTimeout(3000);
const after = await page.evaluate((id) => {
  const c = window.romanRace.session.cars.find((x) => x.id === id);
  return { kmh: Math.abs(c.vehicle.speed) * 3.6, cap: c.vehicle.speedCap, shown: c.visual.root.isEnabled(), scale: c.visual.root.scaling.x };
}, target);
console.log(`after: ${after.kmh.toFixed(1)} km/h, cap ${after.cap}, car shown ${after.shown}, scale ${after.scale}`);
check(after.shown && after.scale === 1 && after.cap === Infinity, "the car is back");
check(after.kmh > 15, "and drives on");
await look(5, 2, 6);
await page.waitForTimeout(300);
await shot("back");

console.log("errors:", errors.length ? errors.join("\n") : "none");
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
