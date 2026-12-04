// End-to-end smoke test: starts the dev server, opens the game in the locally
// installed Chrome/Edge (headless), goes from the menu into a race, drives,
// and saves screenshots to .playwright/. Usage: node tools/smoke-test.mjs [quality]
import { createServer } from "vite";
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const outDir = path.join(root, ".playwright");
fs.mkdirSync(outDir, { recursive: true });
const quality = process.argv.find((a, i) => i >= 2 && !a.startsWith("--")) ?? "medium";
const mobile = process.argv.includes("--mobile");

const browsers = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
];
const executablePath = browsers.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chrome or Edge found");

const server = await createServer({ root, server: { port: 5199, strictPort: false }, logLevel: "error" });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log("dev server:", url);

const gpu = process.argv.includes("--gpu");
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: gpu ? ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-features=Vulkan"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const context = await browser.newContext(
  mobile
    ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36" }
    : { viewport: { width: 1280, height: 720 } },
);
const page = await context.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") errors.push(`[${m.type()}] ${m.text()}`);
});
page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}\n${e.stack ?? ""}`));

// Preset the quality so the test is repeatable.
await page.addInitScript((q) => {
  if (!localStorage.getItem("smoke.init")) {
    localStorage.clear();
    localStorage.setItem("smoke.init", "1");
  }
  window.__smokeQuality = q;
}, quality);

const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log("screenshot:", name);
};
const step = async (label, fn) => {
  const t = Date.now();
  try {
    await fn();
    console.log(`ok   ${label} (${Date.now() - t} ms)`);
  } catch (e) {
    console.log(`FAIL ${label}: ${e.message}`);
    await shot(`fail-${label.replace(/\W+/g, "-")}`).catch(() => {});
    throw e;
  }
};

const state = () =>
  page.evaluate(() => {
    const g = window.romanRace;
    const s = g?.session;
    if (!s) return null;
    const v = s.player.vehicle;
    return {
      phase: s.phase,
      time: +s.time.toFixed(2),
      speedKmh: +(v.speed * 3.6).toFixed(1),
      gear: v.gear,
      rpm: Math.round(v.rpm),
      pos: [v.position.x, v.position.y, v.position.z].map((n) => +n.toFixed(2)),
      wheels: v.wheels.map((w) => `${w.grounded ? "G" : "-"}${w.surface[0]} fz=${Math.round(w.fz)} c=${w.compression.toFixed(3)}`),
      progress: +s.player.state.progress.toFixed(1),
      lateral: +s.player.state.lateral.toFixed(2),
      cars: s.cars.length,
      aiSpeeds: s.cars.filter((c) => !c.isPlayer).map((c) => +(c.vehicle.speed * 3.6).toFixed(0)),
      aiProgress: s.cars.filter((c) => !c.isPlayer).map((c) => +c.state.progress.toFixed(0)),
      fps: Math.round(g.engine.getFps()),
    };
  });

try {
  await step("load page", () => page.goto(url + "?quality=" + quality, { waitUntil: "domcontentloaded" }));
  await step("main menu appears", () => page.waitForSelector(".main-menu", { timeout: 120000 }));
  await page.waitForTimeout(1500);
  await shot("01-menu");
  const tt = process.argv.includes("--tt");
  await step(tt ? "open time trial" : "open quick race", () => page.getByText(tt ? "Time Trial" : "Quick Race", { exact: true }).click());
  await page.waitForTimeout(800);
  await shot("02-setup");
  if (tt) {
    // Time Trial: 2 laps on autopilot; lap 1 becomes the ghost for lap 2, and is saved.
    await step("set 2 laps", async () => {
      const minus = page.locator(".laps .step").first();
      for (let i = 0; i < 9; i++) await minus.click();
      await page.locator(".laps .step").last().click();
    });
    await step("start time trial", () => page.getByText("Start", { exact: true }).click());
    await step("hud appears", () => page.waitForSelector(".hud", { timeout: 120000 }));
    await page.waitForTimeout(4500);
    await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
    const t0 = Date.now();
    let ghostSeen = false;
    while (Date.now() - t0 < 400000) {
      await page.waitForTimeout(6000);
      const g = await page.evaluate(() => {
        const s = window.romanRace.session;
        if (!s) return null;
        const gh = s.world.scene.getTransformNodeByName("ghost");
        return { t: +s.time.toFixed(1), lapT: +s.currentLapTime.toFixed(1), delta: s.ghostDelta === null ? null : +s.ghostDelta.toFixed(2), laps: s.player.lapsDone, ghostLap: s.ghostLapTime, ghostOn: !!gh?.isEnabled(), ghostPos: gh && [gh.position.x, gh.position.z].map((n) => +n.toFixed(1)) };
      });
      console.log("tt:", JSON.stringify(g));
      if (g?.ghostOn && g.delta !== null && g.lapT > 12 && !ghostSeen) {
        ghostSeen = true;
        await shot("tt-ghost");
      }
      if (await page.locator(".results").count()) break;
    }
    await step("ghost shown on lap 2", async () => {
      if (!ghostSeen) throw new Error("ghost never visible");
    });
    await step("results screen", () => page.waitForSelector(".results", { timeout: 5000 }));
    await shot("tt-results");
    const keys = await page.evaluate(() => Object.keys(localStorage).map((k) => `${k} (${localStorage.getItem(k).length} chars)`));
    console.log("localStorage:", keys.join(", "));
    throw new Error("time trial test finished");
  }
  if (process.argv.includes("--lap")) {
    // Full-lap test: 1 lap, the AI drives the player's car, expect the results screen.
    await step("set 1 lap", async () => {
      const minus = page.locator(".laps .step").first();
      for (let i = 0; i < 9; i++) await minus.click();
    });
    await step("start race", () => page.getByText("Start", { exact: true }).click());
    await step("hud appears", () => page.waitForSelector(".hud", { timeout: 120000 }));
    await page.waitForTimeout(4500);
    await page.evaluate(() => {
      const s = window.romanRace.session;
      s.enableAutopilot(0.95);
      // Record every moment the player's car is off the asphalt (10 Hz).
      window.__off = [];
      const hist = [];
      let wasOff = false;
      setInterval(() => {
        const st = s.player.state;
        const L = s.world.spline.length;
        const half = s.world.spline.sample(st.trackIndex).width / 2;
        const v = s.player.vehicle;
        const ai = s.player.ai;
        const near = Math.min(...s.cars.filter((c) => c !== s.player).map((c) => c.vehicle.position.subtract(v.position).length()));
        const line = s.world.line.offsets[st.trackIndex];
        const row = `d=${(st.progress % L).toFixed(0)} near=${near.toFixed(1)} lat=${st.lateral.toFixed(1)} line=${line.toFixed(1)} side=${ai.sideOffset.toFixed(1)} mis=${ai.mistakeOffset.toFixed(1)} v=${(v.speed * 3.6).toFixed(0)} tgt=${(s.world.line.speedAt(st.trackIndex) * 3.6).toFixed(0)} thr=${v.appliedThrottle.toFixed(2)} brk=${v.appliedBrake.toFixed(2)} steer=${v.steerAngle.toFixed(3)} slip=${v.bodySlip.toFixed(2)} sfc=${v.wheels.map((w) => w.surface[0]).join("")} fps=${Math.round(window.romanRace.engine.getFps())}`;
        hist.push(row);
        if (hist.length > 15) hist.shift();
        const off = Math.abs(st.lateral) > half + 0.3;
        if (off && !wasOff) window.__off.push("--- before:", ...hist);
        else if (off) window.__off.push(row);
        wasOff = off;
      }, 100);
    });
    const t0 = Date.now();
    let shots = 0;
    while (Date.now() - t0 < 300000) {
      await page.waitForTimeout(8000);
      const s = await state();
      console.log("lap:", JSON.stringify(s && { t: s.time, kmh: s.speedKmh, gear: s.gear, prog: s.progress, lat: s.lateral, ai: s.aiProgress, fps: s.fps }));
      if (shots < 4) await shot(`lap-${++shots}`);
      if (await page.locator(".results").count()) break;
    }
    await step("results screen", () => page.waitForSelector(".results", { timeout: 5000 }));
    await shot("08-results");
    const off = await page.evaluate(() => window.__off);
    console.log(`off-road samples (${off.length}, 0.1 s each):`);
    for (const o of off) console.log("  " + o);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("romanRace.save.v1") ?? "null")?.data);
    console.log("saved profile:", JSON.stringify(saved?.profile), "records:", JSON.stringify(saved?.records));
    throw new Error("lap test finished");
  }
  await step("start race", () => page.getByText("Start", { exact: true }).click());
  await step("hud appears", () => page.waitForSelector(".hud", { timeout: 120000 }));
  await page.waitForTimeout(1000);
  await shot("03-grid");
  console.log("grid state:", JSON.stringify(await state()));
  await page.waitForTimeout(3500);
  console.log("after countdown:", JSON.stringify(await state()));
  await page.keyboard.down("ArrowUp");
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(1500);
    console.log(`accel t+${(i + 1) * 1.5}s:`, JSON.stringify(await state()));
  }
  await shot("04-driving");
  await page.keyboard.down("ArrowLeft");
  await page.waitForTimeout(1200);
  await page.keyboard.up("ArrowLeft");
  console.log("after left:", JSON.stringify(await state()));
  await shot("05-turn");
  await page.keyboard.up("ArrowUp");
  await page.keyboard.down("ArrowDown");
  await page.waitForTimeout(2000);
  await page.keyboard.up("ArrowDown");
  console.log("after brake:", JSON.stringify(await state()));
  await page.keyboard.press("KeyC");
  await page.waitForTimeout(600);
  await shot("06-camera2");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await shot("07-pause");
} catch (e) {
  console.log("Smoke test stopped:", e.message);
} finally {
  console.log(`\n--- console errors/warnings (${errors.length}) ---`);
  for (const e of errors.slice(0, 40)) console.log(e);
  await browser.close();
  await server.close();
}
