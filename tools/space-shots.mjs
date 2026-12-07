// Screenshots of the Space map: Custom Race menu, setup, the start on the
// Earth, the climb past the planets, an asteroid, the bubble on the Moon that
// carries the car back to the Earth, and the last lap ending on the Moon.
// Usage: node tools/space-shots.mjs [quality]   → .playwright/space-*.png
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
  await page.screenshot({ path: path.join(outDir, `space-${name}.png`) });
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
  await page.locator(".map-card.space-mode").click();
  await page.waitForTimeout(500);
  await shot("setup");
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(1200);
  await shot("grid");
  await page.waitForTimeout(2600);
  await shot("liftoff");
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  await page.waitForTimeout(4000);
  console.log("race:", JSON.stringify(await state()));
  await shot("climb");
  // An asteroid right ahead of the player.
  await page.evaluate(() => {
    const s = window.romanRace.session;
    s.asteroids.next = 99;
    s.asteroids.launch(s.player, []);
  });
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(550);
    await shot(`asteroid-${i}`);
  }
  console.log("race:", JSON.stringify(await state()));
  // Views along the route.
  const L = await page.evaluate(() => window.romanRace.session.world.spline.length);
  const S0 = await page.evaluate(() => window.romanRace.session.world.spline.startDist);
  for (const f of [0.2, 0.38, 0.55, 0.72, 0.88]) {
    await jump(S0 + f * (L - S0), 90, 0);
    await page.waitForTimeout(1500);
    await shot(`route-${Math.round(f * 100)}`);
  }
  // The finish on the Moon at the end of lap 1: the bubble takes the car back to the Earth.
  await jump(L - 70, 110, 0);
  await page.waitForTimeout(900);
  await shot("moon-approach");
  const before = await state();
  console.log("before bubble:", JSON.stringify(before));
  let after = before;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    after = await state();
    if (after.lap >= 1 && after.dist > 1000) break;
  }
  console.log("after bubble:", JSON.stringify(after));
  await shot("arrived-earth");
  await page.waitForTimeout(1500);
  await shot("arrived-earth-2");
  // Last lap: finishes on the Moon and stops there.
  const laps = await page.evaluate(() => window.romanRace.session.laps);
  await jump(L - 70, 110, laps - 1);
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(900);
    console.log("last lap:", JSON.stringify(await state()));
    await shot(`finish-${i}`);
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
