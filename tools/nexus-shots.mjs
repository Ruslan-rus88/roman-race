// NEXUS R-1 check: a quick race in it with the real keys (or, on a touch screen,
// the button). Flies, climbs, lands, boosts in the air and is reset in the air.
// Usage: node tools/nexus-shots.mjs [timeOfDay] [trackKey] [--touch]   → .playwright/nexus-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const touch = process.argv.includes("--touch");
const [timeOfDay = "night", trackKey] = args;
const tag = `${touch ? "touch-" : ""}${trackKey ? trackKey + "-" : ""}`;
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5198, strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext(touch ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36" } : { viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
const shot = async (name, after = 0) => {
  // The race stands still for the picture, `after` s of race time from now.
  await page.evaluate((t) => (window.freezeIn = t), after);
  await page.waitForFunction(() => window.freezeIn <= 0 || !window.romanRace.session, null, { timeout: 20000 });
  await page.waitForTimeout(40);
  await page.screenshot({ path: path.join(out, `nexus-${tag}${name}.png`) });
  console.log("shot", name);
  await page.evaluate(() => (window.freezeIn = undefined));
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

await page.evaluate(([tod, track]) => {
  const g = window.romanRace;
  g.setup.carId = "nexus";
  g.setup.paint = g.save.paintOf("nexus");
  g.setup.timeOfDay = tod;
  g.setup.opponents = 3;
  g.setup.laps = 5;
  if (track) g.setup.trackKey = track;
  void g.startRace({ ...g.setup }, { kind: "quick" });
}, [timeOfDay, trackKey]);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });

/** Waits `t` ms of race time (a slow machine takes longer over it). */
const race = async (t) => {
  const until = (await page.evaluate(() => window.romanRace.session.time)) + t / 1000;
  await page.waitForFunction((u) => window.romanRace.session.time >= u, until, { timeout: 60000 });
};
/** What the car is doing now. */
const state = () =>
  page.evaluate(() => {
    const s = window.romanRace.session;
    const p = s.player;
    const t = p.fly.timer;
    return {
      kmh: p.vehicle.speed * 3.6, height: p.fly.height, flying: p.fly.flying, left: t.left, wait: t.wait, up: p.vehicle.node.up.y, resets: window.resets ?? 0,
      grounded: p.vehicle.wheels.filter((w) => w.grounded).length, fps: s.world.scene.getEngine().getFps(),
    };
  });
const refill = () => page.evaluate(() => (window.romanRace.session.player.fly.timer.wait = 0));
/** The Fly key, or its button on the screen: pressed and let go. */
const press = async () => {
  if (!touch) return page.keyboard.press("KeyH", { delay: 30 });
  const b = await page.locator(".hud-fly").boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};

await page.evaluate(() => {
  const s = window.romanRace.session;
  s.enableAutopilot(0.85);
  window.resets = 0;
  const update = s.update.bind(s);
  s.update = (dt) => {
    if (window.freezeIn !== undefined && (window.freezeIn -= dt) <= 0) return;
    update(dt);
  };
  const reset = s.resetCar.bind(s);
  s.resetCar = (c) => {
    if (c === s.player) window.resets++;
    reset(c);
  };
});
// ---- The same buttons as every other car, and one more
const hud = await page.evaluate(() => ({ old: document.querySelectorAll(".hud-nexus, .nx-btn").length, keys: [...document.querySelectorAll(".hud-weapon .w-key, .hud-booster .w-key")].map((k) => k.textContent) }));
check(hud.old === 0 && hud.keys.length >= 2, `buttons: ${hud.keys.map((k) => k || "-").join(" ")}`);
await race(3500);
await shot("driving");
// ---- Space is the handbrake again
if (!touch) {
  await page.keyboard.down("Space");
  await race(60);
  check(await page.evaluate(() => window.romanRace.input.state.handbrake), "Space: handbrake");
  await page.keyboard.up("Space");
}

// ---- Up, at the speed it had
const f0 = await state();
await press();
await race(1500);
const f1 = await state();
await shot("fly");
check(f1.flying && f1.height > 1.8 && f1.grounded === 0 && f1.resets === 0, `fly: ${f1.height.toFixed(1)} m up, ${f0.kmh.toFixed(0)} → ${f1.kmh.toFixed(0)} km/h`);
await page.evaluate(() => (window.romanRace.input.touchFly = true));
let high = 0;
for (let i = 0; i < 8; i++) {
  await race(200);
  high = Math.max(high, (await state()).height);
}
await shot("fly-high");
await page.evaluate(() => (window.romanRace.input.touchFly = false));
check(high > 4 && high < 5.1, `fly: climbs to ${high.toFixed(1)} m while held`);
// ---- The normal booster, in the air
await page.evaluate(() => {
  const g = window.romanRace;
  g.session.booster.charge = 1;
  g.useBooster();
});
await race(500);
const f2 = await state();
check(f2.flying && (await page.evaluate(() => window.romanRace.session.player.vehicle.boostTime > 0)), `booster in the air: ${f2.kmh.toFixed(0)} km/h`);
await shot("fly-booster");
await race(4200);
const f3 = await state();
check(!f3.flying && f3.grounded >= 3 && f3.up > 0.9 && f3.resets === 0 && f3.wait > 0, `down again by itself, ${f3.kmh.toFixed(0)} km/h, recharging ${f3.wait.toFixed(0)} s`);
await press();
await race(150);
check(!(await state()).flying, "no second flight before it has recharged");

// ---- Landed early; then a reset in the air
await refill();
await press();
await race(1200);
await press();
await race(1700);
const f4 = await state();
check(!f4.flying && f4.grounded >= 3, "the key again: lands early");
await refill();
await press();
await race(900);
await page.evaluate(() => window.romanRace.session.resetPlayer());
await race(500);
const f5 = await state();
check(!f5.flying && f5.grounded === 4 && f5.wait > 0, "reset in the air: on its wheels, recharging");
console.log(`${f5.fps.toFixed(0)} fps`);

// ---- Flight after flight round the track
await page.evaluate(() => (window.resets = 0));
let worst = 1;
let top = 0;
let stuck = 0;
for (let i = 0; i < (trackKey ? 9 : 3); i++) {
  await refill();
  await press();
  for (let k = 0; k < 4; k++) {
    await race(600);
    const s = await state();
    worst = Math.min(worst, s.up);
    top = Math.max(top, s.height);
    if (s.kmh < 15) stuck++;
  }
  if (i % 2) await press();
  await page.waitForFunction(() => !window.romanRace.session.player.fly.flying, null, { timeout: 30000 });
  await race(300);
}
const st = await state();
check(worst > 0.8 && st.resets === 0 && top < 5.6 && stuck === 0, `${trackKey ?? "track"}: flights upright (${worst.toFixed(2)}), up to ${top.toFixed(1)} m, ${st.resets} resets, ${stuck}× stuck, ${st.kmh.toFixed(0)} km/h`);

// ---- Leaving the race takes every effect with it
const left = await page.evaluate(() => {
  const g = window.romanRace;
  window.freezeIn = 0; // (the race stands still: its loop must not drive cars that are gone)
  const scene = g.world.scene;
  const mine = () => [...scene.meshes, ...scene.materials, ...scene.particleSystems, ...scene.transformNodes].filter((x) => /^fly(Fx|Stream|Cone|Pool|Dust|Fade)/.test(x.name)).length;
  const during = mine();
  g.session.dispose();
  return { during, after: mine() };
});
check(left.during > 4 && left.after === 0, `dispose: ${left.during} effect parts in the race, ${left.after} after it`);
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
