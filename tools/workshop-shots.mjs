// Workshop check: builds a car the way a player does (tabs, parts, sliders,
// buying, saving), photographs each step, then drives it in a race.
// Usage: node tools/workshop-shots.mjs [desktop|phone] [--race]   → .playwright/workshop-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const size = process.argv[2] === "phone" ? "phone" : "desktop";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5196, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext(size === "phone" ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } })).newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("dialog", (d) => d.accept());
const shot = async (name) => {
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(out, `workshop-${size}-${name}.png`) });
};
const btn = (text) => page.locator("button", { hasText: text }).first().click();
const tab = (name) => page.locator(".bd-tab", { hasText: name }).click();
const card = (name) => page.locator(".bd-card", { has: page.locator(`b:text-is("${name}")`) }).first().click();
const slide = (name, value) =>
  page.locator(".bd-slider", { hasText: name }).locator("input").evaluate((i, v) => {
    i.value = v;
    i.dispatchEvent(new Event("input", { bubbles: true }));
    i.dispatchEvent(new Event("change", { bubbles: true }));
  }, String(value));
const state = () => page.evaluate(() => {
  const d = window.romanRace.save.data;
  return { credits: d.profile.credits, selected: d.garage.selected, builds: Object.values(d.garage.builds).map((b) => b.name), parts: d.garage.parts };
});

try {
  await page.goto(server.resolvedUrls.local[0] + "?quality=medium");
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.evaluate(() => {
    document.querySelectorAll(".banner-box").forEach((b) => b.remove());
    window.romanRace.save.data.profile.credits = 90000;
  });
  await shot("0-menu");
  await btn("Workshop");
  await shot("1-empty");
  await btn("Start building");
  await shot("2-start");
  await card("Retro");
  await slide("Ground clearance", 8);
  await card("Sport skirts");
  await shot("3-body");
  await tab("Front");
  await card("Round retro");
  await card("Twin round");
  await card("Scoop");
  await shot("4-front");
  await tab("Rear");
  await shot("5-rear");
  await tab("Cabin");
  await card("Speedster");
  await shot("5b-cabin");
  await tab("Engine");
  await card("V6");
  await card("Rear-wheel drive");
  await shot("6-engine");
  await tab("Wheels");
  await slide("Wheel diameter", 74);
  await card("Mesh");
  await shot("7-wheels");
  await tab("Extras");
  await card("GT wing");
  await card("Tail fins");
  await shot("8-extras");
  await tab("Colors");
  await page.locator('.swatch[title^="Teal"]').click();
  await page.locator(".bd-name input").fill("Nonna");
  await shot("9-colors");
  console.log("before buying", JSON.stringify(await state()));
  await page.locator(".bd-buttons .primary").click();
  await page.locator(".bd-buttons button", { hasText: "Save car" }).click();
  await shot("10-saved");
  console.log("after saving", JSON.stringify(await state()));
  if (process.argv.includes("--race")) {
    await page.locator(".gs-back button").click();
    await btn("Quick Race");
    await shot("11-setup");
    await btn("Start");
    await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
    await page.evaluate(() => window.romanRace.session.enableAutopilot?.(0.8));
    await page.waitForTimeout(6000);
    await shot("12-race");
    console.log("racing", await page.evaluate(() => window.romanRace.session.player?.vehicle?.def?.name ?? window.romanRace.lastConfig.carId));
  }
} catch (e) {
  console.log("STOPPED:", e.message.split("\n").slice(0, 4).join(" | "));
  await shot("stopped");
}
console.log(`errors: ${errors.length}`, errors.slice(0, 5));
await browser.close();
await server.close();
process.exit(0);
