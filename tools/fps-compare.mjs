// FPS of a Custom Race map with the autopilot driving (headless Chrome).
// Usage: node tools/fps-compare.mjs <map-theme e.g. forest-mode> [quality] [seconds]
import { createServer } from "vite";
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
const theme = process.argv[2] ?? "forest-mode";
const quality = process.argv[3] ?? "medium";
const seconds = Number(process.argv[4] ?? 20);
const server = await createServer({ root, server: { port: 5198, strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
try {
  await page.goto(`${server.resolvedUrls.local[0]}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.locator(`.map-card.${theme}`).click();
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(4000);
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  await page.waitForTimeout(3000);
  const fps = [];
  for (let i = 0; i < seconds; i++) {
    await page.waitForTimeout(1000);
    fps.push(Math.round(await page.evaluate(() => window.romanRace.engine?.getFps?.() ?? 0)));
  }
  const draws = await page.evaluate(() => window.romanRace.session.world.scene.getActiveMeshes().length);
  fps.sort((a, b) => a - b);
  console.log(`${theme} ${quality}: median ${fps[fps.length >> 1]} fps, min ${fps[0]}, max ${fps[fps.length - 1]}, active meshes ${draws}`);
} finally {
  await browser.close();
  await server.close();
}
