// Sleep online: two players in one room, both in AirTiger. The one behind puts
// the other to bed for 3 s (online hits are short), and both must see it.
// Usage: node tools/airtiger-mp.mjs   → .playwright/airtiger-mp-*.png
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
const vite = await createServer({ root, server: { port: 5193, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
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
    save.data.garage.selected = "airtiger";
    save.data.settings.weapon = "sleep";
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
const see = (p) =>
  p.evaluate(() => {
    const s = window.romanRace.session;
    const all = [s.weapons, ...s.remoteWeapons.values()];
    return s.cars.map((c) => {
      const h = all.flatMap((w) => w.hits).find((x) => x.car === c);
      return { me: c === s.player, car: c.def.id, kmh: c.vehicle.speed * 3.6, bed: h ? { length: h.length, burning: h.burning } : null, lift: c.visual.root.position.y };
    });
  });
await a.waitForTimeout(1500);
check((await see(a)).every((c) => c.car === "airtiger"), "both see two AirTigers");
// Whoever is behind throws.
const behind = await a.evaluate(() => {
  const s = window.romanRace.session;
  return s.cars.every((c) => c === s.player || c.state.progress > s.player.state.progress);
});
const [from, to] = behind ? [a, b] : [b, a];
const fired = await from.evaluate(() => {
  const s = window.romanRace.session;
  s.weapons.charge = 1;
  return s.fireWeapon();
});
check(fired === "fired", "the one behind throws the pillow");
const asleep = (p, me) => p.waitForFunction((me) => {
  const s = window.romanRace.session;
  return [s.weapons, ...s.remoteWeapons.values()].some((w) => w.hits.some((h) => (h.car === s.player) === me && h.t > 1.3));
}, me, { timeout: 8000 }).then(() => true, () => false);
const both = await Promise.all([asleep(from, false), asleep(to, true)]);
check(both[0] && both[1], "both games show it in bed");
const now = (await see(to)).find((c) => c.me);
check(now.bed?.length === 3 && now.kmh < 30 && now.lift > 0.4, `held for ${now.bed?.length} s, ${now.kmh.toFixed(0)} km/h`);
await Promise.all([from, to].map((p, i) => p.screenshot({ path: path.join(out, `airtiger-mp-${i ? "hit" : "thrower"}.png`) })));
await a.waitForTimeout(4500);
const after = [...(await see(from)), ...(await see(to))];
check(after.every((c) => !c.bed && c.lift === 0) && after.filter((c) => c.me).every((c) => c.kmh > 20), "awake and driving again");
console.log(`--- errors (${errors.length}) ---`);
for (const e of errors) console.log(e);
await browser.close();
await vite.close();
await mp.close();
process.exit(failed || errors.length ? 1 : 0);
