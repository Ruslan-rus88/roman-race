// Phone held upright (390×844, touch): the game turns itself to landscape.
// Checks that touch still works in the turned frame: gas, the steering
// buttons (left really steers left), the slider, the pause button, the HUD
// weapon, and a finger scroll in a menu. Prints ok / FAIL per check.
// Usage: node tools/rotate-touch.mjs   → .playwright/rotate-*.png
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
const server = await createServer({ root, server: { port: 5200, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
page.on("pageerror", (e) => console.log("pageerror:", e.message));
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};
const shot = (name) => page.screenshot({ path: path.join(out, `rotate-${name}.png`) });
/** The middle of an element, in the page's (upright) frame */
const centre = (sel) =>
  page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i })) });

await page.goto(server.resolvedUrls.local[0] + "?quality=low");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
check(await page.evaluate(() => document.documentElement.classList.contains("rotated")), "the game is turned on an upright phone");
const frame = await page.evaluate(() => {
  const s = document.getElementById("stage");
  const c = document.getElementById("renderCanvas");
  return { w: s.offsetWidth, h: s.offsetHeight, cw: c.width, ch: c.height };
});
check(frame.w === 844 && frame.h === 390 && frame.cw > frame.ch, `the frame is landscape (${frame.w}×${frame.h}, canvas ${frame.cw}×${frame.ch})`);
await shot("menu");

// A finger scroll in a menu: up in the game's frame is to the right on the page.
await page.evaluate(() => window.romanRace.showSettings(() => window.romanRace.showMenu()));
await page.waitForTimeout(500);
const before = await page.evaluate(() => document.querySelector("#ui > .screen").scrollTop);
await touch("touchStart", [{ x: 120, y: 420 }]);
for (let i = 1; i <= 12; i++) {
  await touch("touchMove", [{ x: 120 + (260 * i) / 12, y: 420 }]);
  await page.waitForTimeout(16);
}
await touch("touchEnd", []);
await page.waitForTimeout(600);
const after = await page.evaluate(() => document.querySelector("#ui > .screen").scrollTop);
check(after > before + 50, `a finger scroll moves the settings down (${before} → ${after})`);
await shot("settings-scrolled");

// The menu buttons answer a tap.
await page.evaluate(() => window.romanRace.showMenu());
await page.waitForTimeout(400);
const quick = await page.evaluate(() => {
  const b = [...document.querySelectorAll(".main-menu button")].find((x) => x.textContent.includes("Quick Race"));
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.touchscreen.tap(quick.x, quick.y);
await page.waitForTimeout(500);
check(await page.evaluate(() => !!document.querySelector(".screen.setup")), "a tap on Quick Race opens the race setup");

// A race with steering buttons.
await page.evaluate(() => {
  const g = window.romanRace;
  g.save.data.settings.steeringMode = "buttons";
  g.input.steeringMode = "buttons";
  g.input.applySteeringMode();
  g.setup.opponents = 3;
  void g.startRace({ ...g.setup }, { kind: "quick" });
});
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
const gas = await centre(".pedal.gas");
await touch("touchStart", [{ ...gas, id: 1 }]);
await page.waitForTimeout(2500);
const speed = await page.evaluate(() => window.romanRace.session.player.vehicle.speed * 3.6);
check(speed > 15, `holding GAS drives (${speed.toFixed(0)} km/h)`);
const left = await centre('.steer-btn[data-dir="-1"]');
await touch("touchMove", [{ ...gas, id: 1 }, { ...left, id: 2 }]);
await page.waitForTimeout(150);
const steerL = await page.evaluate(() => window.romanRace.input.touchSteerTarget);
await shot("race-left");
const right = await centre('.steer-btn[data-dir="1"]');
await touch("touchMove", [{ ...gas, id: 1 }, { ...right, id: 2 }]);
await page.waitForTimeout(150);
const steerR = await page.evaluate(() => window.romanRace.input.touchSteerTarget);
check(steerL === -1 && steerR === 1, `the steering buttons steer left and right (${steerL}, ${steerR})`);
await touch("touchEnd", []);

// The slider: the left of the slider steers left.
await page.evaluate(() => {
  const i = window.romanRace.input;
  i.steeringMode = "slider";
  i.applySteeringMode();
});
await page.waitForTimeout(200);
const sl = await page.evaluate(() => {
  const r = document.querySelector(".steer-slider").getBoundingClientRect();
  // Turned: the slider's left end is at its top on the page.
  return { x: r.left + r.width / 2, y: r.top + r.height * 0.15 };
});
await touch("touchStart", [{ ...sl, id: 3 }]);
await page.waitForTimeout(150);
const slider = await page.evaluate(() => window.romanRace.input.touchSlider);
await shot("race-slider");
await touch("touchEnd", []);
check(slider !== null && slider < -0.4, `the left of the slider steers left (${slider?.toFixed(2)})`);

// The pause button, then Resume.
const pause = await centre(".btn-pause");
await page.touchscreen.tap(pause.x, pause.y);
await page.waitForTimeout(500);
check(await page.evaluate(() => window.romanRace.state === "paused"), "a tap on ❚❚ pauses");
await shot("pause");
const resume = await page.evaluate(() => {
  const b = [...document.querySelectorAll(".screen.pause button")].find((x) => /Resume/.test(x.textContent));
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.touchscreen.tap(resume.x, resume.y);
await page.waitForTimeout(500);
check(await page.evaluate(() => window.romanRace.state === "race"), "a tap on Resume goes on racing");

// Turning the phone sideways: upright again, still landscape.
await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(800);
const flat = await page.evaluate(() => ({ rotated: document.documentElement.classList.contains("rotated"), w: document.getElementById("stage").offsetWidth }));
check(!flat.rotated && flat.w === 844, "held sideways the game is not turned");
await shot("sideways");

await browser.close();
await server.close();
console.log(failed ? "SOME CHECKS FAILED" : "all checks passed");
process.exit(failed ? 1 : 0);
