// Screenshots and checks of the Forest map: Custom Race menu, setup, the
// grid, views along the road (cabins, deer, grass on the road), the autopilot
// driving round each fallen tree, and a car driven straight into one (thrown
// into the air). Ends with a short race against the AI: tree hits per car and FPS.
// Usage: node tools/forest-shots.mjs [quality] [trackIndex]   → .playwright/forest-*.png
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

const quality = process.argv[2] ?? "high";
const trackIndex = Number(process.argv[3] ?? 0);
const only = process.env.ONLY ?? "";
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
  await page.screenshot({ path: path.join(outDir, `forest-${name}.png`) });
  console.log("screenshot:", name);
};
const want = (name) => !only || only.split(",").includes(name);
const state = () =>
  page.evaluate(() => {
    const s = window.romanRace.session;
    const p = s.player;
    const pos = p.vehicle.node.position;
    return {
      t: +s.time.toFixed(1),
      fps: Math.round(window.romanRace.engine?.getFps?.() ?? 0),
      lap: p.lapsDone,
      dist: Math.round(p.lastDist),
      lat: +p.state.lateral.toFixed(1),
      kmh: Math.round(p.vehicle.absSpeed * 3.6),
      y: +(pos.y - s.world.spline.sample(p.state.trackIndex).pos.y).toFixed(2),
      treeHit: +p.treeHit.toFixed(1),
      toast: document.querySelector(".hud-toast")?.textContent ?? "",
    };
  });
/** Puts the player at distance `dist` along the road, `lat` m right of the centre, moving at `kmh`. */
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
      const pos = new V(smp.pos.x + smp.right.x * lat, smp.pos.y + smp.right.y * lat + p.def.cogHeight + 0.2, smp.pos.z + smp.right.z * lat);
      const rot = p.vehicle.node.rotationQuaternion.clone();
      const r = V.Cross(up, t).normalize();
      const u = V.Cross(t, r).normalize();
      rot.constructor.RotationQuaternionFromAxisToRef(r, u, t, rot);
      p.vehicle.teleport(pos, rot, t.scale(kmh / 3.6));
      p.lastDist = smp.dist;
      p.state.trackIndex = k;
      p.state.lateral = lat;
      p.state.progress = p.lapsDone * sp.length + smp.dist;
      p.prevPos.copyFrom(pos);
      p.prevRot.copyFrom(rot);
      s.world.camera.snap();
    },
    [dist, kmh, lat],
  );

try {
  await page.goto(`${url}?quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.getByText("✦ Custom Race", { exact: true }).click();
  await page.waitForTimeout(500);
  await shot("custom");
  await page.locator(".map-card.forest-mode").click();
  await page.waitForTimeout(500);
  if (trackIndex > 0) {
    await page.click(".track-pick .pick-btn");
    await page.locator(".choice-dialog .choice").nth(trackIndex).click();
  }
  await shot("setup");
  await page.getByText("Start", { exact: true }).click();
  await page.waitForSelector(".hud", { timeout: 180000 });
  await page.waitForTimeout(1200);
  await shot("grid");
  const info = await page.evaluate(() => {
    const s = window.romanRace.session;
    const w = s.world;
    return {
      key: w.def.key,
      L: w.spline.length,
      trees: w.forestLayout.trees.map((t) => ({ side: t.side, k0: t.k0, k1: t.k1, lat0: t.lat0, lat1: t.lat1 })),
      grass: w.forestLayout.grass.map((g) => ({ k0: g.k0, lat: g.lat })),
      deer: w.forest.deer.length,
      cabins: w.scene.getMeshByName("cabin")?.thinInstanceCount ?? 0,
      cabinsRed: w.scene.getMeshByName("cabinRed")?.thinInstanceCount ?? 0,
      plants: Object.fromEntries(["oak", "birch", "fir", "stonePine", "fern", "grass", "shrub"].map((n) => [n, w.scene.getMeshByName(n)?.thinInstanceCount ?? 0])),
      spacing: w.spline.spacing,
    };
  });
  console.log("forest:", JSON.stringify(info));
  await page.waitForTimeout(2600);
  await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  await page.waitForTimeout(4000);
  console.log("race:", JSON.stringify(await state()));
  await shot("drive");

  // Views along the road.
  if (want("route")) {
    for (const f of [0.12, 0.3, 0.47, 0.63, 0.8, 0.93]) {
      await jump(f * info.L, 80);
      await page.waitForTimeout(1500);
      await shot(`route-${Math.round(f * 100)}`);
    }
  }
  // Deer running beside the road, and the cabins.
  if (want("deer")) {
    const herds = await page.evaluate(() => {
      const f = window.romanRace.session.world.forest;
      const seen = new Set();
      const out = [];
      for (const d of f.deer) {
        if (!d.run || seen.has(d.run.k0)) continue;
        seen.add(d.run.k0);
        out.push({ k: d.run.k0, side: d.run.side });
      }
      return out;
    });
    for (const [i, h] of herds.slice(0, 4).entries()) {
      // Drive past the herd once so they run (they are posed near the camera), then
      // stop beside the leader, a little behind it.
      await jump(h.k * info.spacing + 40, 45, 0);
      await page.evaluate(() => (window.romanRace.session.player.ai = null));
      await page.waitForTimeout(400);
      const lead = await page.evaluate((k0) => {
        const s = window.romanRace.session;
        const f = s.world.forest;
        const d = f.deer.find((x) => x.run && Math.abs(x.run.k0 - k0) < 2);
        const buf = f.deerMeshes[d.stag ? 1 : 0].buffer;
        const x = buf[d.slot * 16 + 12];
        const z = buf[d.slot * 16 + 14];
        const near = s.world.spline.nearest(x, buf[d.slot * 16 + 13], z);
        return { dist: near.dist, lat: near.lateral, speed: d.run.speed };
      }, h.k - Math.round(0));
      console.log("deer", i, JSON.stringify(lead));
      await jump(lead.dist - 16, 20, Math.sign(lead.lat) * 3);
      await page.waitForTimeout(250);
      await shot(`deer-${i}`);
    }
    const cabins = await page.evaluate(() => {
      const w = window.romanRace.session.world;
      const out = [];
      for (const name of ["cabin", "cabinRed"]) {
        const m = w.scene.getMeshByName(name);
        const buf = m?._thinInstanceDataStorage?.matrixData;
        if (!buf) continue;
        for (let i = 0; i < Math.min(2, m.thinInstanceCount); i++) {
          const x = buf[i * 16 + 12];
          const z = buf[i * 16 + 14];
          out.push(w.spline.nearest(x, buf[i * 16 + 13], z).dist);
        }
      }
      return out;
    });
    for (const [i, d] of cabins.entries()) {
      await jump(d - 35, 30, 0);
      await page.waitForTimeout(900);
      await shot(`cabin-${i}`);
    }
    await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
  }
  // Close-up of a running herd: the camera held still beside the deer lane.
  if (want("deercam")) {
    await page.evaluate(() => (window.romanRace.session.player.ai = null));
    const k0 = await page.evaluate(() => window.romanRace.session.world.forest.deer.find((d) => d.run).run.k0);
    await jump(k0 * info.spacing, 0, 0);
    await page.waitForTimeout(300);
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => {
        const s = window.romanRace.session;
        const f = s.world.forest;
        const cam = s.world.camera;
        if (!cam._held) {
          cam._held = cam.update;
          cam.update = () => undefined;
        }
        const d = f.deer.find((x) => x.run);
        const buf = f.deerMeshes[d.stag ? 1 : 0].buffer;
        const V = cam.camera.position.constructor;
        const p = new V(buf[d.slot * 16 + 12], buf[d.slot * 16 + 13], buf[d.slot * 16 + 14]);
        const near = s.world.spline.nearest(p.x, p.y, p.z);
        const smp = s.world.spline.sample(near.index);
        const side = Math.sign(near.lateral);
        // From the road side, a few metres off, level with the deer.
        cam.camera.position.set(p.x - smp.right.x * side * 7 - smp.tangent.x * 4, p.y + 1.6, p.z - smp.right.z * side * 7 - smp.tangent.z * 4);
        cam.camera.setTarget(new V(p.x, p.y + 1.1, p.z));
      });
      await page.waitForTimeout(120);
      await shot(`deercam-${i}`);
    }
    await page.evaluate(() => {
      const cam = window.romanRace.session.world.camera;
      cam.update = cam._held;
      delete cam._held;
    });
  }
  // Grass on the road.
  if (want("grass")) {
    for (const [i, g] of info.grass.slice(0, 3).entries()) {
      await jump(g.k0 * info.spacing - 35, 50, 0);
      await page.waitForTimeout(1300);
      await shot(`grass-${i}`);
    }
  }
  // The autopilot going round every fallen tree.
  if (want("avoid")) {
    for (const [i, t] of info.trees.entries()) {
      const d = ((t.k0 + t.k1) / 2) * info.spacing;
      await jump(d - 150, 90, 0);
      await page.waitForTimeout(3200);
      await shot(`tree-${i}-approach`);
      let minGap = 99;
      for (let j = 0; j < 14; j++) {
        await page.waitForTimeout(120);
        const s = await state();
        if (Math.abs(s.dist - d) < (t.k1 - t.k0) * info.spacing / 2 + 8) minGap = Math.min(minGap, t.side > 0 ? t.lat0 - s.lat : s.lat - t.lat1);
        if (j === 6) await shot(`tree-${i}-pass`);
      }
      const s = await state();
      console.log(`tree ${i} side ${t.side}: autopilot clearance ${minGap.toFixed(1)} m, hit=${s.treeHit > s.t - 5}`, JSON.stringify(s));
    }
  }
  // Straight into a tree at 110 km/h, in the blocked lane.
  if (want("crash")) {
    await page.evaluate(() => {
      const p = window.romanRace.session.player;
      p.ai = null;
    });
    const t = info.trees[0];
    const d = ((t.k0 + t.k1) / 2) * info.spacing;
    const lat = t.side > 0 ? (t.lat0 + t.lat1) / 2 : (t.lat0 + t.lat1) / 2;
    await jump(d - 45, 110, Math.max(-6, Math.min(6, lat)));
    await page.keyboard.down("ArrowUp");
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(220);
      console.log("crash:", JSON.stringify(await state()));
      await shot(`crash-${i}`);
    }
    await page.keyboard.up("ArrowUp");
    await page.waitForTimeout(2500);
    console.log("after crash:", JSON.stringify(await state()));
    await shot("crash-after");
  }
  // A short race against the AI: how often do they hit the trees?
  if (want("race")) {
    await page.evaluate(() => window.romanRace.session.enableAutopilot(0.95));
    await jump(info.trees[0] ? ((info.trees[0].k0 + info.trees[0].k1) / 2) * info.spacing - 300 : 200, 80, 0);
    const fps = [];
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(2500);
      fps.push((await state()).fps);
      if (i === 5) await shot("race");
    }
    const cars = await page.evaluate(() =>
      window.romanRace.session.cars.map((c) => ({ name: c.name, treeHit: +c.treeHit.toFixed(1), progress: Math.round(c.state.progress), kmh: Math.round(c.vehicle.absSpeed * 3.6) })),
    );
    console.log("cars:", JSON.stringify(cars));
    console.log("fps:", fps.join(" "));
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
