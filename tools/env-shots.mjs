// Screenshots of every environment (and weather): node tools/env-shots.mjs [trackKey] [--weather=rain]
// Output: .playwright/env-<track>-<weather>-<view>.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
const only = process.argv.find((a, i) => i >= 2 && !a.startsWith("--"));
const weather = (process.argv.find((a) => a.startsWith("--weather=")) ?? "--weather=clear").slice(10);
const tod = (process.argv.find((a) => a.startsWith("--tod=")) ?? "--tod=noon").slice(6);
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const server = await createServer({ root, server: { port: 5195 }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("console:", m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
const tracks = only ? [only] : ["coastal_marina", "hills_colli", "desert_rosso", "alpine_aquila"];
for (const key of tracks) {
  await page.evaluate(async ([key, tod, weather]) => {
    const g = window.romanRace;
    await g.ensureWorld(key, tod, weather);
    g.createShowcase();
    g.showcase = null;
    document.getElementById("ui").style.display = "none";
  }, [key, tod, weather]);
  await page.waitForTimeout(2500);
  const views = { car: [5, 1.6, 7, 0, 0.6, 0], road: [0, 3, -12, 0, 2, 40], wide: [-30, 25, -40, 20, 0, 60] };
  for (const [name, [x, y, z, tx, ty, tz]] of Object.entries(views)) {
    await page.evaluate(([x, y, z, tx, ty, tz]) => {
      const g = window.romanRace;
      const m = g.showcaseNode.getWorldMatrix();
      const V = g.showcaseNode.position.constructor;
      const cam = g.world.camera.camera;
      cam.position.copyFrom(V.TransformCoordinates(new V(x, y, z), m));
      cam.setTarget(V.TransformCoordinates(new V(tx, ty, tz), m));
      cam.fov = 0.8;
    }, [x, y, z, tx, ty, tz]);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(out, `env-${key}-${weather}-${name}.png`) });
    console.log("shot", key, weather, name);
  }
}
await browser.close();
await server.close();
