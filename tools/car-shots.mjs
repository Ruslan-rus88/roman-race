// Photographs every car from several angles on the menu scene (for checking
// the car models). Usage: node tools/car-shots.mjs [carId|id,id|all] [--trees] [--lights]
// Screenshots go to .playwright/car-<id>-<view>.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
const only = process.argv.find((a, i) => i >= 2 && !a.startsWith("--"));
const trees = process.argv.includes("--trees");
const lights = process.argv.includes("--lights");
const close = process.argv.includes("--close");
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5193 }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => {
  document.getElementById("ui").style.display = "none";
  document.querySelectorAll(".banner-box").forEach((b) => b.remove());
});

const views = close
  ? {
      "head-close": [1.7, 0.5, 3.4, 0.62, 0.12, 2.05],
      "head-front": [0.35, 0.35, 4.0, 0.6, 0.1, 2.2],
      "side-close": [2.4, 0.8, 0.2, 0.9, 0.5, -0.5],
      "top-front": [0.01, 3.2, 2.2, 0, 0.5, 0.9],
    }
  : lights
  ? {
      front34: [3.4, 1.25, 4.4, 0, 0.45, 0],
      rear34: [-3.6, 1.4, -4.6, 0, 0.45, 0],
      headlight: [1.9, 0.95, 4.1, 0.55, 0.5, 1.9],
      taillight: [-1.9, 1.05, -4.1, -0.55, 0.6, -1.9],
      "headlight-off": [1.9, 0.95, 4.1, 0.55, 0.5, 1.9],
      "taillight-off": [-1.9, 1.05, -4.1, -0.55, 0.6, -1.9],
    }
  : trees
  ? { trees1: [6, 2.2, -14, 0, 3, 20], trees2: [-20, 6, 10, 10, 4, 40] }
  : {
      front34: [3.4, 1.25, 4.4, 0, 0.45, 0],
      rear34: [-3.6, 1.4, -4.6, 0, 0.45, 0],
      side: [6.2, 0.9, 0, 0, 0.5, 0],
      front: [0, 0.9, 6, 0, 0.5, 0],
      rear: [0, 1.1, -6, 0, 0.55, 0],
      wheel: [2.2, 0.55, 2.6, 0.8, 0.35, 1.3],
    };
const allCars = ["gold", "vampa", "nexus", "airtiger", "ocean", "freccia", "fulmen", "tempesta", "cometa", "fenice", "mercurio", "giove", "gladius", "aurelia", "praetor", "fiora", "centurion", "vesta", "lupa", "vulcano", "titan", "squalo", "pipistrello", "grsport", "trattore", "muletto", "betoniera", "rullo", "pompiere", "erbro", "tank"];
const cars = only === "all" ? allCars : only ? only.split(",") : ["gladius", "aurelia", "praetor"];
for (const id of cars) {
  await page.evaluate((carId) => {
    const g = window.romanRace;
    g.setup.carId = carId;
    g.setup.paint = undefined;
    g.createShowcase();
    g.showcase = null;
  }, id);
  await page.waitForTimeout(1500);
  for (const [name, [x, y, z, tx, ty, tz]] of Object.entries(views)) {
    await page.evaluate(
      ([x, y, z, tx, ty, tz, name]) => {
        const g = window.romanRace;
        const node = g.showcaseNode;
        const m = node.getWorldMatrix();
        const V = node.position.constructor;
        // Big machines (trucks): step back in proportion to their size.
        const def = g.showcaseCar.def;
        const k = Math.max(1, def.body.length / 4.7, def.body.cabin.roofHeight / 1.5);
        const pos = V.TransformCoordinates(new V(x * k, y * k, z * k), m);
        const target = V.TransformCoordinates(new V(tx * k, ty * k, tz * k), m);
        const cam = g.world.camera.camera;
        cam.position.copyFrom(pos);
        cam.setTarget(target);
        cam.fov = 0.75;
        g.showcaseCar?.setHeadlights(!name.endsWith("-off"));
      },
      [x, y, z, tx, ty, tz, name],
    );
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, `car-${id}-${name}.png`) });
    console.log("shot", id, name);
  }
  if (trees) break;
}
await browser.close();
await server.close();
