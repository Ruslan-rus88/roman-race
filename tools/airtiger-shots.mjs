// AirTiger check: a quick race; the bumper must rise in three steps with the
// speed, and Sleep must put the car ahead to bed (10 s), burn the bed (3 s)
// and let it drive on, then take 80 s to charge.
// Usage: node tools/airtiger-shots.mjs [timeOfDay] [track]   → .playwright/airtiger-*.png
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
const track = process.argv[3];
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const server = await createServer({ root, server: { port: 5194, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
const shot = (name) => page.screenshot({ path: path.join(out, `airtiger-${name}${track ? `-${track}` : ""}.png`) });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};
await page.evaluate(([tod, key]) => {
  const g = window.romanRace;
  g.save.data.garage.selected = "airtiger";
  g.save.data.settings.weapon = "sleep";
  Object.assign(g.setup, { carId: "airtiger", paint: undefined, timeOfDay: tod, opponents: 3, ...(key ? { trackKey: key } : {}) });
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, [timeOfDay, track]);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
const start = await page.evaluate(() => {
  const s = window.romanRace.session;
  s.enableAutopilot(1);
  // The fastest the bumper and the car get, watched every frame.
  const w = (window.watch = { top: 0, steps: [], resets: 0, low: 1 });
  const scene = window.romanRace.world.scene;
  const node = scene.transformNodes.find((n) => n.name.startsWith("tigerBumper2"));
  scene.onBeforeRenderObservable.add(() => {
    const kmh = s.player.vehicle.speed * 3.6;
    w.top = Math.max(w.top, kmh);
    w.steps.push([kmh, node.position.y]);
  });
  return { car: s.player.def.id, weapon: s.weapons?.kind };
});
check(start.car === "airtiger" && start.weapon === "sleep", `races ${start.car} with ${start.weapon}`);
const view = (who, dx, dy, dz, up = 1) =>
  page.evaluate(([who, dx, dy, dz, up]) => {
    const g = window.romanRace;
    const cam = g.world.camera;
    cam._held ??= cam.update;
    cam.update = () => {
      const c = who ? g.session.cars.find((x) => x.id === who) : g.session.player;
      const { position: p, forward: f, right: r } = c.pose;
      cam.camera.position.set(p.x + f.x * dz + r.x * dx, p.y + dy, p.z + f.z * dz + r.z * dx);
      cam.camera.setTarget(p.add(new p.constructor(0, up - 0.4, 0)));
    };
  }, [who, dx, dy, dz, up]);
await page.waitForTimeout(2200);
await shot("drive");
// The opponents wait ahead until the shot.
const target = await page.evaluate(() => {
  const s = window.romanRace.session;
  s.weapons.charge = 1;
  const t = s.weaponTarget;
  window.romanRace.useWeapon();
  return t?.id;
});
check(!!target, `threw the pillow at ${target}`);
if (target) {
  await page.waitForFunction((id) => window.romanRace.session.weapons.hits.some((h) => h.car.id === id), target, { timeout: 5000 });
  await view(target, 4.6, 2.9, 5.6);
  await page.waitForTimeout(2500);
  await shot("sleep");
  const hit = () =>
    page.evaluate((id) => {
      const s = window.romanRace.session;
      const c = s.cars.find((x) => x.id === id);
      const h = s.weapons.hits.find((x) => x.car === c);
      const r = c.visual.root;
      return { t: h?.t, length: h?.length, burning: h?.burning, kmh: Math.abs(c.vehicle.speed) * 3.6, lift: r.position.y, sy: r.scaling.y, rz: r.rotation.z, charge: s.weapons.charge, parts: s.world.scene.transformNodes.filter((n) => n.name === "sleepBed").length };
    }, target);
  let h = await hit();
  check(h.length === 13 && !h.burning && h.kmh < 1 && h.lift > 0.5, `asleep at ${h.t.toFixed(1)} s of ${h.length}, ${h.kmh.toFixed(1)} km/h, ${h.lift.toFixed(2)} m up`);
  await view(target, -5, 2.2, -5.5);
  await page.waitForTimeout(300);
  await shot("sleep-back");
  await view(target, 5.5, 2.6, 6);
  await page.waitForFunction((id) => window.romanRace.session.weapons.hits.find((x) => x.car.id === id)?.burning, target, { timeout: 20000 });
  h = await hit();
  check(h.t >= 10 && h.t < 10.3, `the bed burns from ${h.t.toFixed(1)} s`);
  const c0 = h.charge;
  await page.waitForTimeout(900);
  await shot("burn");
  await page.waitForFunction((id) => !window.romanRace.session.weapons.hits.some((x) => x.car.id === id), target, { timeout: 10000 });
  await page.waitForTimeout(3000);
  h = await hit();
  check(h.kmh > 15 && h.lift === 0 && h.sy === 1 && h.rz === 0 && h.parts === 0, `awake again: ${h.kmh.toFixed(0)} km/h, back on the road`);
  check(c0 > 0.11 && c0 < 0.15, `charged ${Math.round(c0 * 100)} % after 10 s (80 s in all)`);
}
// The bumper, from the front, at almost 400 km/h (pushed there on the straight).
await page.evaluate(() => {
  const s = window.romanRace.session;
  const v = s.player.vehicle;
  v.body.setLinearVelocity(s.player.pose.forward.scale(110));
});
await view(null, 3.4, 1.2, 6.2, 0.6);
await page.waitForTimeout(700);
await shot("bumper");
await page.evaluate(() => {
  const cam = window.romanRace.world.camera;
  cam.update = cam._held;
});
// Every camera of the player with the bumper up: it must not hide the road.
for (const mode of await page.evaluate(() => { const c = window.romanRace.world.camera; return [1, 2, 3, 4].map(() => c.mode); })) {
  await page.evaluate(() => {
    const g = window.romanRace;
    g.cycleCamera?.() ?? g.input.emit("camera");
    const p = g.session.player;
    p.vehicle.body.setLinearVelocity(p.pose.forward.scale(95));
  });
  await page.waitForTimeout(500);
  await shot(`cam-${await page.evaluate(() => window.romanRace.world.camera.mode)}`);
}
await page.waitForTimeout(9000);
await shot("fast");
const w = await page.evaluate(() => {
  const s = window.watch;
  const of = (lo, hi) => s.steps.filter(([v], i) => v > lo && v < hi && i > 30 && s.steps[i - 12][0] > lo && s.steps[i - 12][0] < hi).map(([, y]) => y);
  const mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
  return { top: s.top, y: [[0, 90], [115, 185], [215, 285], [320, 999]].map(([a, b]) => mid(of(a, b))) };
});
console.log("top", w.top.toFixed(0), "km/h; bumper (m) standing, 100+, 200+, 300+:", w.y.map((y) => y?.toFixed(2) ?? "-").join(" "));
const seen = w.y.filter((y) => y !== undefined);
check(seen.length >= 3 && seen.every((y, i) => !i || y > seen[i - 1] + 0.05), "the bumper rises step by step");
const up = await page.evaluate(() => window.romanRace.session.player.pose.up?.y ?? 1);
check(up > 0.7, "on its wheels");
console.log("fps", await page.evaluate(() => Math.round(window.romanRace.world.scene.getEngine().getFps())));
console.log("errors:", errors.length ? errors.join("\n") : "none");
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
