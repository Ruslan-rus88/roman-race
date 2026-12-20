// Screenshots of the Pyramids map: Custom Race menu, setup, the grid, the
// gate of the colossi, the avenue of the pharaohs, sphinxes, eagles, a rock
// falling in front of the car and the boulder it leaves, and a drift of sand
// on the road (speed and wheel surfaces before and after).
// Usage: node tools/pyramid-shots.mjs [quality]   → .playwright/pyramid-*.png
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

const server = await createServer({ root, server: { port: 5197, strictPort: false }, logLevel: "error" });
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
  await page.screenshot({ path: path.join(outDir, `pyramid-${name}.png`) });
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
      dist: Math.round(p.lastDist),
      lat: +p.state.lateral.toFixed(1),
      kmh: Math.round(p.vehicle.absSpeed * 3.6),
      pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)],
      wheels: p.vehicle.wheels.map((w) => (w.grounded ? w.surface : "-")).join(","),
      toast: document.querySelector(".hud-toast")?.textContent ?? "",
    };
  });
/** Puts the player at `dist` along the lap, `lat` m right of the centre, moving at `kmh`. */
const jump = (dist, kmh, lat = 0) =>
  page.evaluate(
    ([dist, kmh, lat]) => {
      const s = window.romanRace.session;
      const sp = s.world.spline;
      const p = s.player;
      const k = sp.indexAt(dist);
      const smp = sp.sample(k);
      const V = p.vehicle.node.position.constructor;
      const t = new V(smp.tangent.x, smp.tangent.y, smp.tangent.z);
      const up = new V(smp.up.x, smp.up.y, smp.up.z);
      const r = new V(smp.right.x, smp.right.y, smp.right.z);
      const pos = new V(smp.pos.x, smp.pos.y + p.def.cogHeight + 0.2, smp.pos.z).add(r.scale(lat));
      const rot = p.vehicle.node.rotationQuaternion.clone();
      const rr = V.Cross(up, t).normalize();
      const u = V.Cross(t, rr).normalize();
      rot.constructor.RotationQuaternionFromAxisToRef(rr, u, t, rot);
      p.vehicle.teleport(pos, rot, t.scale(kmh / 3.6));
      p.lastDist = smp.dist;
      p.state.trackIndex = k;
      p.state.lateral = lat;
      p.state.progress = smp.dist;
      p.prevPos.copyFrom(pos);
      p.prevRot.copyFrom(rot);
      s.world.camera.snap();
    },
    [dist, kmh, lat],
  );
const quality = process.argv[2] ?? "high";
try {
  await page.goto(`${url}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.waitForTimeout(500);
  await shot("custom");
  await page.locator(".map-card.pyramid-mode").click();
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
  const info = await page.evaluate(() => {
    const w = window.romanRace.session.world;
    const sp = w.spline;
    const near = (s) => sp.samples[sp.distanceToCenter(s.x, s.z, 120).index]?.dist ?? -1;
    return {
      L: sp.length,
      statues: w.pyramids.sites.statues.map((s) => ({ kind: s.kind, dist: Math.round(near(s)) })),
      eagles: w.pyramids.eagles.filter((e) => e.mode === "road").map((e) => Math.round(e.d)),
      sand: w.sand.drifts.map((d) => ({ dist: d.k0 * sp.spacing, lat: d.lat, hw: d.halfWidth, len: (d.k1 - d.k0) * sp.spacing })),
    };
  });
  console.log("statues:", JSON.stringify(info.statues));
  console.log("sand:", JSON.stringify(info.sand));
  // In front of one of each kind of statue.
  for (const kind of ["colossus", "pharaoh", "sphinx"]) {
    const s = info.statues.find((x) => x.kind === kind && x.dist >= 0);
    if (!s) continue;
    await jump(s.dist - 70, 110);
    await page.waitForTimeout(1300);
    await shot(kind);
  }
  // Behind an eagle gliding along the road.
  const eagleD = await page.evaluate(() => window.romanRace.session.world.pyramids.eagles.find((e) => e.mode === "road").d);
  await jump(eagleD - 30, 110);
  await page.waitForTimeout(700);
  await shot("eagle");
  // A rock falling just ahead of the player.
  await jump(info.L * 0.3, 110);
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const s = window.romanRace.session;
    s.rocks.next = 99;
    s.rocks.launch(s.player, []);
  });
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(450);
    console.log("rock:", JSON.stringify(await state()));
    await shot(`rock-${i}`);
  }
  const boulder = await page.evaluate(() => {
    const s = window.romanRace.session;
    const d = s.rocks.drops.find((x) => x.phase === "lying");
    return d ? { dist: d.k * s.world.spline.spacing, lat: d.lat } : null;
  });
  console.log("boulder:", JSON.stringify(boulder));
  if (boulder) {
    // Hands off: the car rolls straight on into the boulder.
    await page.evaluate(() => (window.romanRace.session.player.ai = null));
    await jump(boulder.dist - 22, 80, boulder.lat);
    await page.waitForTimeout(150);
    await shot("boulder");
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(300);
      console.log("into boulder:", JSON.stringify(await state()));
      if (i === 1) await shot("boulder-hit");
    }
  }
  // Coast (no pedals) for a moment down the middle of a drift, then on clear asphalt: compare the speed lost.
  await page.evaluate(() => (window.romanRace.session.player.ai = null));
  const d = info.sand.reduce((a, b) => (b.len > a.len ? b : a));
  const coast = async (dist, lat, label) => {
    await jump(dist, 100, lat);
    await page.waitForTimeout(100);
    const a = await state();
    await page.waitForTimeout(700);
    const b = await state();
    console.log(label, a.kmh, "->", b.kmh, "km/h", "wheels:", a.wheels, "|", b.wheels, b.toast);
    return b;
  };
  await coast(d.dist - 2, d.lat, "sand:");
  await shot("sand-on");
  const clearDist = (info.sand[0].dist + info.sand[0].len + info.sand[1].dist) / 2;
  await coast(clearDist, 0, "asphalt:");
  // Views along the route.
  for (const f of [0.15, 0.45, 0.7, 0.9]) {
    await jump(f * info.L, 120);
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
