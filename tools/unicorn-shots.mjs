// Screenshots of the Unicorns map: Custom Race menu, setup, the grid under
// the rainbow, views along the sky road, the flying unicorns, and popcorn
// falling on the road in front of the car (speed before and after).
// Usage: node tools/unicorn-shots.mjs [quality]   → .playwright/unicorn-*.png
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
  await page.screenshot({ path: path.join(outDir, `unicorn-${name}.png`) });
  console.log("screenshot:", name);
};
const state = () =>
  page.evaluate(() => {
    const s = window.romanRace.session;
    const p = s.player;
    const pos = p.vehicle.node.position;
    return {
      t: +s.time.toFixed(1),
      fps: Math.round(window.romanRace.engine?.getFps?.() ?? 0),
      lap: p.lapsDone,
      finished: p.finished,
      progress: Math.round(p.state.progress),
      dist: Math.round(p.lastDist),
      kmh: Math.round(p.vehicle.absSpeed * 3.6),
      pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)],
      toast: document.querySelector(".hud-toast")?.textContent ?? "",
    };
  });
/** Puts the player `metres` before the finish line (or after the start), moving at `kmh`. */
const jump = (dist, kmh, lapsDone) =>
  page.evaluate(
    ([dist, kmh, lapsDone]) => {
      const s = window.romanRace.session;
      const sp = s.world.spline;
      const p = s.player;
      const k = sp.indexAt(dist);
      const smp = sp.sample(k);
      const V = p.vehicle.node.position.constructor;
      const t = new V(smp.tangent.x, smp.tangent.y, smp.tangent.z);
      const up = new V(smp.up.x, smp.up.y, smp.up.z);
      const pos = new V(smp.pos.x, smp.pos.y + p.def.cogHeight + 0.2, smp.pos.z);
      const rot = p.vehicle.node.rotationQuaternion.clone();
      // lookRotation: +Z along the tangent, +Y up.
      const r = V.Cross(up, t).normalize();
      const u = V.Cross(t, r).normalize();
      rot.constructor.RotationQuaternionFromAxisToRef(r, u, t, rot);
      p.vehicle.teleport(pos, rot, t.scale(kmh / 3.6));
      p.lastDist = smp.dist;
      p.state.trackIndex = k;
      p.lapsDone = lapsDone;
      p.state.progress = lapsDone * sp.length + smp.dist;
      p.prevPos.copyFrom(pos);
      p.prevRot.copyFrom(rot);
      s.world.camera.snap();
    },
    [dist, kmh, lapsDone],
  );
const quality = process.argv[2] ?? "high";
try {
  await page.goto(`${url}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.waitForTimeout(500);
  await shot("custom");
  await page.locator(".map-card.unicorn-mode").click();
  await page.waitForTimeout(500);
  await shot("setup");
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(1200);
  await shot("grid");
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  await page.waitForTimeout(6000);
  console.log("race:", JSON.stringify(await state()));
  await shot("racing");
  // Behind a unicorn flying beside the road.
  for (const i of [0, 2]) {
    const d = await page.evaluate((i) => window.romanRace.session.world.unicorns.unicorns[i].d, i);
    await jump(d - 35, 125, 0);
    await page.waitForTimeout(700);
    await shot(`unicorn-${i}`);
  }
  // Popcorn right ahead of the player, mid-lap.
  const L = await page.evaluate(() => window.romanRace.session.world.spline.length);
  await jump(L * 0.3, 120, 0);
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const s = window.romanRace.session;
    s.popcorn.next = 99;
    s.popcorn.launch(s.player, []);
  });
  console.log("drops:", await page.evaluate(() => window.romanRace.session.popcorn.drops.map((d) => d.phase).join(",")));
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(400);
    console.log("popcorn:", JSON.stringify(await state()));
    await shot(`popcorn-${i}`);
  }
  // Wait for it to land, then drive at the heap from 35 m back.
  await page.waitForTimeout(800);
  const heap = await page.evaluate(() => {
    const s = window.romanRace.session;
    const d = s.popcorn.drops.find((x) => x.phase === "pile");
    return d ? { dist: d.k * s.world.spline.spacing, lat: d.lat } : null;
  });
  console.log("heap:", JSON.stringify(heap));
  if (heap) {
    await jump(heap.dist - 35, 70, 0);
    await page.evaluate((lat) => {
      const s = window.romanRace.session;
      s.player.state.lateral = lat;
    }, heap.lat);
    await page.waitForTimeout(150);
    await shot("heap-close");
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(450);
      console.log("into heap:", JSON.stringify(await state()));
      await shot(`heap-${i}`);
    }
  }
  // Views along the route.
  for (const f of [0.15, 0.55, 0.92]) {
    await jump(f * L, 120, 0);
    await page.waitForTimeout(1500);
    await shot(`route-${Math.round(f * 100)}`);
  }
  await page.waitForTimeout(3000);
  console.log("fps:", JSON.stringify(await state()));
} catch (e) {
  console.log("FAIL:", e.message);
  await shot("fail").catch(() => {});
} finally {
  console.log(`--- console errors/warnings (${errors.length}) ---`);
  for (const e of errors.slice(0, 20)) console.log(e);
  await browser.close();
  await server.close();
}
