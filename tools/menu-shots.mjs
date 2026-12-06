// Screenshots of the progression screens (career, garage, championships),
// then a rain elimination race on autopilot, the results and the replay.
// Usage: node tools/menu-shots.mjs [--no-race]   → .playwright/menu-*.png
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
  await page.screenshot({ path: path.join(outDir, `menu-${name}.png`) });
  console.log("screenshot:", name);
};
const click = (text) => page.getByText(text, { exact: true }).first().click();

try {
  await page.goto(url + "?quality=high", { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  // A richer profile so every screen has something to show.
  await page.evaluate(() => {
    const s = window.romanRace.save;
    Object.assign(s.data.profile, { credits: 150000, level: 5, xp: 9000 });
    s.data.progress.career["t1-1"] = { stars: 3, best: 1 };
    s.data.progress.career["t1-2"] = { stars: 2, best: 80 };
    s.data.progress.career["t1-3"] = { stars: 3, best: 1 };
    s.data.progress.career["t1-5"] = { stars: 1, best: 3 };
    s.save();
  });
  await click("Records");
  await click("Back");
  await page.waitForTimeout(1200);
  await shot("main");

  await click("Garage");
  await page.waitForTimeout(1200);
  await shot("garage");
  // Slide show: arrow keys until the Centurion is on the turntable.
  for (let i = 0; i < 12 && !(await page.locator(".gs-name", { hasText: "Centurion V8" }).count()); i++) await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(800);
  await shot("garage-buy");
  await page.getByText(/^Buy ·/).click();
  await click("Upgrades");
  await page.locator(".upgrade-row .btn").first().click();
  await page.locator(".upgrade-row .btn").nth(1).click();
  await page.locator(".upgrade-row .btn").nth(1).click();
  await page.waitForTimeout(800);
  await shot("garage-upgrades");
  await click("Details");
  await page.waitForTimeout(500);
  await shot("garage-details");
  await click("Paint");
  await page.locator(".swatch[title^='Gold']").click();
  await page.waitForTimeout(800);
  await shot("garage-paint-try");
  await page.getByText(/^Unlock ·/).click();
  await page.waitForTimeout(400);
  await shot("garage-paint-owned");
  // A car above the player's level: a black shape without details.
  await page.locator(".gs-dot.locked").first().click();
  await page.waitForTimeout(1200);
  await shot("garage-locked");
  await page.locator(".gs-back .btn").click();

  await click("Career");
  await page.waitForTimeout(400);
  await shot("career");
  await page.locator(".event-card").nth(1).click();
  await page.waitForTimeout(800);
  await shot("briefing");
  await click("Back");
  await click("Back");

  await click("Championship");
  await page.waitForTimeout(400);
  await shot("championships");
  await click("Back");

  await click("Settings");
  await page.waitForTimeout(300);
  await shot("settings");
  await click("Back");

  if (!process.argv.includes("--no-race")) {
    await click("Quick Race");
    await click("Elimination");
    await click("Rain");
    const minus = page.locator(".opp .step").first();
    for (let i = 0; i < 6; i++) await minus.click();
    await page.waitForTimeout(300);
    await shot("setup-elim");
    await click("Start");
    await page.waitForSelector(".hud", { timeout: 120000 });
    await page.waitForTimeout(3000);
    await shot("rain-grid");
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.romanRace.session.enableAutopilot(0.97));
    await page.waitForTimeout(6000);
    await shot("rain-driving");
    const t0 = Date.now();
    while (Date.now() - t0 < 420000) {
      await page.waitForTimeout(5000);
      const st = await page.evaluate(() => {
        const s = window.romanRace.session;
        return s && { t: +s.time.toFixed(1), laps: s.player.lapsDone, active: s.activeCars.length, pos: s.playerPosition, toast: document.querySelector(".hud-toast")?.textContent };
      });
      console.log("race:", JSON.stringify(st));
      if (await page.locator(".results").count()) break;
    }
    await page.waitForSelector(".results", { timeout: 5000 });
    await page.waitForTimeout(600);
    await shot("results");
    await click("Watch replay");
    await page.waitForTimeout(2500);
    await shot("replay-tv");
    await page.getByText(/^Camera:/).click();
    await page.locator(".scrub").evaluate((el) => {
      el.value = String(Number(el.max) * 0.4);
      el.dispatchEvent(new Event("input"));
    });
    await page.waitForTimeout(1500);
    await shot("replay-chase");
    await click("Exit");
    await page.waitForSelector(".results", { timeout: 5000 });
    console.log("back on results after replay");
    await click("Menu");
    await page.waitForSelector(".main-menu", { timeout: 60000 });
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("romanRace.save.v1") ?? "null")?.data);
    console.log("profile:", JSON.stringify(saved?.profile), "owned:", saved?.garage?.owned, "upgrades:", JSON.stringify(saved?.garage?.upgrades));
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
