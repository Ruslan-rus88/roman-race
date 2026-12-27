// Screenshots of the black hole on the Space map: far away, coming closer,
// swallowing the player, the dark inside, the white hole spitting the car
// out, the flight back and the landing on the road.
// Usage: node tools/blackhole-shots.mjs [quality]   → .playwright/blackhole-*.png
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
  await page.screenshot({ path: path.join(outDir, `blackhole-${name}.png`) });
  console.log("screenshot:", name, JSON.stringify(await state()));
};
const state = () =>
  page.evaluate(() => {
    const s = window.romanRace.session;
    const p = s.player;
    const h = s.blackHole;
    const pos = p.vehicle.node.position;
    return {
      t: +s.time.toFixed(1),
      fps: Math.round(window.romanRace.engine?.getFps?.() ?? 0),
      phase: h.phase,
      ht: +h.t.toFixed(1),
      holeDist: Math.round(h.position.subtract(pos).length()),
      riding: h.riding(p),
      carried: p.vehicle.carried,
      progress: Math.round(p.state.progress),
      kmh: Math.round(p.vehicle.absSpeed * 3.6),
      toast: document.querySelector(".hud-toast")?.textContent ?? "",
    };
  });
const quality = process.argv[2] ?? "high";
try {
  await page.goto(`${url}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.waitForTimeout(500);
  await page.locator(".map-card.space-mode").click();
  await page.waitForTimeout(500);
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(4200);
  await page.evaluate(() => {
    const s = window.romanRace.session;
    s.enableAutopilot(0.95);
    s.asteroids.next = 999;
    s.blackHole.wait = 0;
  });
  await page.waitForFunction(() => window.romanRace.session.blackHole.phase === "approach", null, { timeout: 60000 });
  await page.waitForTimeout(1000);
  await shot("0-far");
  await page.waitForTimeout(5000);
  await shot("1-coming");
  // (Skip ahead: the last seconds of the approach.)
  await page.evaluate(() => (window.romanRace.session.blackHole.t = 14));
  await page.waitForTimeout(1500);
  await shot("2-close");
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(350);
    await shot(`3-ride-${String(i).padStart(2, "0")}`);
  }
  await page.waitForTimeout(1500);
  await shot("4-after");
} finally {
  if (errors.length) console.log("errors:\n" + errors.slice(0, 20).join("\n"));
  await browser.close();
  await server.close();
}
