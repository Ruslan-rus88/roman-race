// Map pictures for the menus: one small static picture per track, taken from
// a race a few seconds after the start, at the track's own time of day.
// Usage: node tools/map-shots.mjs [trackKey ...]   → public/maps/<trackKey>.webp
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, "public", "maps");
fs.mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const W = 480;
const H = 270;
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5198, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
/** A fresh page for each track: one long session can lose its WebGL context. */
const open = async () => {
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto(server.resolvedUrls.local[0] + "?quality=high");
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
  return page;
};
let page = await open();
const tracks = await page.evaluate(async () => (await import("/src/tracks/TrackDefinitions.ts")).TRACKS.map((t) => ({ key: t.key, tod: t.defaultTime })));

for (const t of tracks.filter((t) => !only.length || only.includes(t.key))) {
  await page.close();
  page = await open();
  await page.evaluate(({ key, tod }) => {
    const g = window.romanRace;
    g.setup.trackKey = key;
    g.setup.timeOfDay = tod;
    g.setup.weather = "clear";
    g.setup.opponents = 5;
    g.setup.mode = "race";
    void g.startRace({ ...g.setup }, { kind: "quick" });
  }, t);
  await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.75));
  await page.waitForTimeout(3500);
  await page.evaluate(() => (document.getElementById("ui").style.display = "none"));
  await page.waitForTimeout(400);
  const png = await page.screenshot({ type: "png" });
  // Scale down and encode in the page: no image library needed.
  const data = await page.evaluate(
    async ([b64, W, H]) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const x = c.getContext("2d");
      x.imageSmoothingQuality = "high";
      x.drawImage(img, 0, 0, W, H);
      return c.toDataURL("image/webp", 0.72).split(",")[1];
    },
    [png.toString("base64"), W, H],
  );
  const file = path.join(out, `${t.key}.webp`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log("map", t.key, t.tod, `${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
}
await browser.close();
await server.close();
