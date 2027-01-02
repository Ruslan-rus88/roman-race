// NEXUS R-1 online: two players in one room, both in it. One flies, and the
// other must see the car go up and come down.
// Usage: node tools/nexus-mp.mjs   → .playwright/nexus-mp-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../server/index.ts";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
const mp = await startServer(0);
const vite = await createServer({ root, server: { port: 5196, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await vite.listen();
const url = `${vite.resolvedUrls.local[0]}?quality=low&server=${encodeURIComponent(`ws://127.0.0.1:${mp.server.address().port}`)}`;
const browser = await chromium.launch({ executablePath, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const errors = [];
const player = async (name) => {
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.evaluate(() => {
    const { save } = window.romanRace;
    save.data.garage.selected = "nexus";
    save.save();
  });
  await page.getByText("Multiplayer", { exact: true }).click();
  await page.fill('[data-k="name"]', name);
  return page;
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};
const [a, b] = await Promise.all([player("Alpha"), player("Bravo")]);
await a.getByText("Create room", { exact: true }).click();
await a.waitForSelector(".lobby .room-code");
const code = (await a.textContent(".lobby .room-code")).trim();
const row = b.locator(".room-row", { hasText: code });
await row.waitFor({ timeout: 8000 });
await row.getByRole("button", { name: "Join" }).click();
await b.waitForSelector(".lobby");
await b.getByRole("button", { name: /Ready/ }).first().click();
await a.waitForTimeout(400);
await a.getByRole("button", { name: /Start/ }).first().click();
for (const p of [a, b]) await p.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 90000 });
for (const p of [a, b])
  await p.evaluate(() => {
    const s = window.romanRace.session;
    s.enableAutopilot(0.7);
  });
/** The player's own car, and the other one as this window shows it. */
const see = (p) =>
  p.evaluate(() => {
    const s = window.romanRace.session;
    const of = (c) => ({ car: c.def.id, flying: c.fly.flying, height: c.fly.height, kmh: c.vehicle.speed * 3.6, drawn: c.visual.nexus.fly });
    return { me: of(s.player), other: of(s.cars.find((c) => c.remote)) };
  });
await a.waitForTimeout(2500);
check((await see(a)).other.car === "nexus" && (await see(b)).other.car === "nexus", "both see the other's NEXUS");
const before = await see(a);
const r = await a.evaluate(() => window.romanRace.session.useFly());
await a.waitForTimeout(1800);
let [A, B] = [await see(a), await see(b)];
await b.screenshot({ path: path.join(out, "nexus-mp-fly.png") });
check(r === "flying" && A.me.flying, `Alpha flies, ${before.me.kmh.toFixed(0)} → ${A.me.kmh.toFixed(0)} km/h`);
check(B.other.flying && B.other.height > 1 && B.other.drawn > 0.9 && !B.me.flying && !A.other.flying, `Bravo sees it ${B.other.height.toFixed(1)} m up, and only Alpha`);
await a.evaluate(() => window.romanRace.session.useFly());
await a.waitForTimeout(2500);
B = await see(b);
check(!B.other.flying && B.other.height < 0.4 && B.other.drawn < 0.05, "and come down again");
console.log(`--- errors (${errors.length}) ---`);
for (const e of errors) console.log(e);
await browser.close();
await vite.close();
await mp.close();
process.exit(failed || errors.length ? 1 : 0);
