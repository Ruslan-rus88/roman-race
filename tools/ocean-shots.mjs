// Screenshots of the Ocean map: Custom Race menu, setup, the race on autopilot
// with the tube leaking and fish on the road.
// Usage: node tools/ocean-shots.mjs [quality]   → .playwright/ocean-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const outDir = path.join(root, ".playwright");
fs.mkdirSync(outDir, { recursive: true });
const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chrome or Edge found");

const server = await createServer({ root, server: { port: 5199, strictPort: false }, logLevel: "error" });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && errors.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}\n${e.stack ?? ""}`));
await page.addInitScript(() => {
  if (!localStorage.getItem("shots.init")) {
    localStorage.clear();
    localStorage.setItem("shots.init", "1");
  }
});
const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, `ocean-${name}.png`) });
  console.log("screenshot:", name);
};
const quality = process.argv[2] ?? "high";
try {
  await page.goto(`${url}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.waitForTimeout(800);
  await shot("main");
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.waitForTimeout(500);
  await shot("custom");
  await page.locator(".map-card.ocean-mode").click();
  await page.waitForTimeout(500);
  await shot("setup");
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(3500);
  await shot("grid");
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  await page.waitForTimeout(2500);
  // Every crack leaks at once.
  await page.evaluate(() => {
    const L = window.romanRace.session.leaks;
    for (const l of L.leaks) if (l.phase !== "leaking") L.startLeak(l);
  });
  // Waits until the player is this far (m) before a leak, then shoots; a fish is sent down on the way.
  const approach = (lo, hi, fish) =>
    page.evaluate(([lo, hi, fish]) => new Promise((r) => {
      const s = window.romanRace.session;
      const L = s.leaks;
      const sp = s.world.spline;
      const t0 = performance.now();
      const tick = () => {
        let best = null;
        for (const l of L.leaks) {
          if (l.phase === "dry") L.startLeak(l);
          l.left = Math.max(l.left, 6);
          const d = ((((l.site.k - s.player.state.trackIndex) % sp.count) + sp.count) % sp.count) * sp.spacing;
          if (!best || d < best.d) best = { l, d };
        }
        if (fish && best.d > 90 && best.d < 160 && !L.fish.some((f) => f.phase !== "idle")) L.dropFish(best.l);
        if ((best.d > lo && best.d < hi) || performance.now() - t0 > 40000) return r(Math.round(best.d));
        requestAnimationFrame(tick);
      };
      tick();
    }), [lo, hi, fish]);
  for (let i = 0; i < 4; i++) {
    const d = await approach(28, 45, true);
    await shot(`leak-${i}-ahead`);
    console.log("leak ahead", d, JSON.stringify(await page.evaluate(() => window.romanRace.session.leaks.fish.map((f) => f.phase))));
    await approach(12, 18, false);
    await shot(`leak-${i}-near`);
    await approach(1, 6, false);
    await shot(`leak-${i}-in`);
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => {
      const s = window.romanRace.session;
      return { t: +s.time.toFixed(1), fps: Math.round(window.romanRace.engine?.getFps?.() ?? 0), kmh: Math.round(s.player.vehicle.absSpeed * 3.6), wet: s.leaks.inPuddle(s.player), fish: s.leaks.fish.map((f) => f.phase).join(","), toast: document.querySelector(".hud-toast")?.textContent ?? "" };
    });
    console.log("race:", JSON.stringify(st));
  }
} catch (e) {
  console.log("FAIL:", e.message);
  await shot("fail").catch(() => {});
} finally {
  console.log(`--- console errors/warnings (${errors.length}) ---`);
  for (const e of errors.slice(0, 20)) console.log(e);
  await browser.close();
  await server.close();
}
