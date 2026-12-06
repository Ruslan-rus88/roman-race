// Screenshots of the Volcano map: Custom Race menu, setup, the race on autopilot
// with lava falling on the road and cars catching fire.
// Usage: node tools/volcano-shots.mjs [quality]   → .playwright/volcano-*.png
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
  await page.screenshot({ path: path.join(outDir, `volcano-${name}.png`) });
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
  await page.locator(".map-card.lava-mode").click();
  await page.waitForTimeout(500);
  await shot("setup");
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(3500);
  await shot("grid");
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  // A drop right ahead of the player: the warning ring, the fall, the pool.
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const s = window.romanRace.session;
    s.lava.next = 99;
    s.lava.launch(s.player, []);
  });
  for (const ms of [500, 500, 500, 400]) {
    await page.waitForTimeout(ms);
    await shot(`drop-${ms}-${Date.now() % 1000}`);
  }
  await page.evaluate(() => (window.romanRace.session.lava.next = 2));
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(1300);
    const st = await page.evaluate(() => {
      const s = window.romanRace.session;
      return { t: +s.time.toFixed(1), fps: Math.round(window.romanRace.engine?.getFps?.() ?? 0), burning: s.lava.burning(s.player), toast: document.querySelector(".hud-toast")?.textContent ?? "" };
    });
    console.log("race:", JSON.stringify(st));
    await shot(`drive-${String(i).padStart(2, "0")}`);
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
