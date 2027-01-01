// End-to-end multiplayer test: starts the multiplayer server and the dev
// server, opens the game twice (two separate browser profiles), creates a
// room in one, joins it from the other, races 1 lap on autopilot, and checks
// that each window shows the other player's car where it really is.
// Screenshots go to .playwright/. Usage: node tools/mp-test.mjs [--swiftshader]
// [--game https://…] (test a deployed game and the server it is built with, instead of local ones)
// [--server wss://…] (the local game with a deployed server)
import { createServer } from "vite";
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../server/index.ts";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const outDir = path.join(root, ".playwright");
fs.mkdirSync(outDir, { recursive: true });

const browsers = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
];
const executablePath = browsers.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chrome or Edge found");

const gameArg = process.argv.indexOf("--game");
const deployed = gameArg > 0 ? process.argv[gameArg + 1] : null;
let mp = null;
let vite = null;
let url;
if (deployed) url = `${deployed.replace(/\/$/, "")}/?quality=low`;
else {
  const serverArg = process.argv.indexOf("--server");
  if (serverArg < 0) mp = await startServer(0);
  const mpUrl = mp ? `ws://127.0.0.1:${mp.server.address().port}` : process.argv[serverArg + 1];
  vite = await createServer({ root, server: { port: 5198, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
  await vite.listen();
  url = `${vite.resolvedUrls.local[0]}?quality=low&server=${encodeURIComponent(mpUrl)}`;
}
console.log("game:", url);

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: process.argv.includes("--swiftshader")
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    : ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"],
});

async function player(name) {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${name} [pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${name} [console] ${m.text()}`));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  // Each page records, against the shared race time, its own car and where it shows the other player's.
  await page.evaluate(() => {
    window.__hist = [];
    window.__frames = [];
    let last = performance.now();
    const frame = (now) => {
      if (window.romanRace.session?.phase === "racing") window.__frames.push(now - last);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setInterval(() => {
      const s = window.romanRace.session;
      if (!s || s.phase === "countdown") return;
      const p = s.player.vehicle.node.position;
      const r = s.cars.find((c) => c.remote)?.vehicle.node.position ?? p;
      window.__hist.push([s.time, p.x, p.y, p.z, r.x, r.y, r.z]);
      if (window.__hist.length > 3000) window.__hist.shift();
    }, 20);
  });
  return { name, page, errors, shot: (n) => page.screenshot({ path: path.join(outDir, `mp-${name}-${n}.png`) }) };
}

const step = async (label, fn) => {
  const t = Date.now();
  try {
    const r = await fn();
    console.log(`ok   ${label} (${Date.now() - t} ms)`);
    return r;
  } catch (e) {
    console.log(`FAIL ${label}: ${e.message}`);
    throw e;
  }
};

let failed = false;
const [a, b] = await Promise.all([player("alpha"), player("bravo")]);
try {
  const password = "roma " + Math.random().toString(36).slice(2, 6);
  const roomName = "Alpha's Arena";
  // Alpha races a car of their own from the Workshop: Bravo must see that one.
  const built = await step("alpha builds a car and picks it in the Garage", () =>
    a.page.evaluate(() => {
      const { save } = window.romanRace;
      const look = { paint: "#1f5fae", accent: "#ffc400", caliper: "#ffc400", rim: "silver", glass: "smoke", glow: null, tailColor: "#ff2a14", number: 21 };
      const id = save.saveBuild({ v: 1, name: "Nonna <3", parts: { body: "city" }, sizes: {}, look });
      if (!id || !save.owns(id)) throw new Error("the car can't be raced");
      save.data.garage.selected = id;
      save.save();
      return id;
    }),
  );
  const code = await step("alpha creates a named All cars room with a password", async () => {
    await a.page.getByText("Multiplayer", { exact: true }).click();
    await a.page.fill('[data-k="name"]', "Alpha");
    await a.page.fill('[data-k="room"]', roomName);
    await a.page.fill('[data-k="password"]', password);
    await a.page.locator(".online-cars .opt", { hasText: "All cars" }).click();
    await a.page.getByText("Create room", { exact: true }).click();
    await a.page.waitForSelector(".lobby .room-code");
    if (!(await a.page.isVisible(".lobby .room-lock"))) throw new Error("no lock on the room");
    if ((await a.page.textContent(".lobby .room-name")) !== roomName) throw new Error("the lobby does not show the room's name");
    return (await a.page.textContent(".lobby .room-code")).trim();
  });
  console.log("room code:", code);
  await step("bravo sees it in the room list, needs the password, then joins", async () => {
    await b.page.getByText("Multiplayer", { exact: true }).click();
    await b.page.fill('[data-k="name"]', "Bravo");
    const row = b.page.locator(".room-row", { hasText: code });
    await row.waitFor({ timeout: 8000 });
    await b.shot("rooms");
    const info = await row.textContent();
    if (!info.includes("Alpha") || !info.includes(roomName) || !info.includes("🔒") || !info.includes("All cars")) throw new Error(`room row: ${info}`);
    await row.getByRole("button", { name: "Join" }).click();
    await b.page.waitForFunction(() => /password/.test(document.querySelector(".online-status")?.textContent ?? ""));
    await b.page.fill('[data-k="password"]', "wrong");
    await row.getByRole("button", { name: "Join" }).click();
    await b.page.waitForFunction(() => document.querySelector(".online-status")?.textContent === "Wrong password");
    await b.page.fill('[data-k="password"]', password);
    await row.getByRole("button", { name: "Join" }).click();
    await b.page.waitForSelector(".lobby");
    await a.page.waitForFunction(() => document.querySelectorAll(".lobby-players li").length === 2);
    const seen = await b.page.locator(".lobby-players li", { hasText: "Alpha" }).textContent();
    if (!seen.includes("Nonna <3") || !seen.includes("🔧")) throw new Error(`bravo does not see alpha's built car: ${seen}`);
  });
  await step("host picks 1 lap, guest sees it", async () => {
    await a.page.selectOption('[data-k="laps"]', "1");
    await b.page.waitForFunction(() => /1 lap\b/.test(document.querySelector(".lobby-race")?.textContent ?? ""));
  });
  // A car Bravo does not own (an All cars room has every car): the arrows go back from the first car to the last ones, the fastest.
  let locked = null;
  await step("bravo picks a car not owned with the arrows, sees it on the turntable, picks Electro; alpha sees it", async () => {
    for (let i = 0; i < 40 && !locked; i++) {
      await b.page.click(".lobby-stage .gs-arrow.prev");
      const info = await b.page.evaluate(() => {
        const n = document.querySelector(".lobby-car-info .gs-name");
        const cls = n?.querySelector(".cls")?.textContent ?? "";
        return { name: n?.textContent.slice(cls.length).trim(), open: document.querySelector(".lobby-car-info .gs-state")?.textContent.includes("Open in this room") };
      });
      if (info.open) locked = info;
    }
    if (!locked) throw new Error("no car that bravo does not own");
    // The turntable shows it.
    locked.id = await b.page.evaluate(() => window.romanRace.setup.carId);
    const turntable = await b.page.evaluate(() => window.romanRace.showcaseCar?.def?.name ?? null);
    if (turntable && turntable !== locked.name) throw new Error(`turntable shows ${turntable}, not ${locked.name}`);
    // One button for the car and the weapon: it opens the dialog.
    await b.page.click(".lobby-loadout .pick-btn");
    await b.page.locator(".choice-dialog .choice", { hasText: "Electro" }).click();
    await b.page.click(".choice-dialog .choice-foot .btn");
    if (!(await b.page.textContent(".lobby-loadout .pick-weapon")).includes("Electro")) throw new Error("the button does not show Electro");
    await a.page.waitForFunction((name) => [...document.querySelectorAll(".lobby-players li")].some((li) => li.textContent.includes("Bravo") && li.textContent.includes(name) && li.textContent.includes("⚡")), locked.name, { timeout: 5000 });
  });
  console.log("bravo's car:", locked?.name, locked?.id);
  await step("the host's Start waits until bravo presses Ready", async () => {
    if (!(await a.page.isDisabled(".lobby .btn.primary:not(.ready-btn)"))) throw new Error("Start works before bravo is ready");
    if (await a.page.isVisible(".ready-btn")) throw new Error("the host has a Ready button");
    await b.page.click(".ready-btn");
    await a.page.waitForFunction(() => !document.querySelector(".lobby .btn.primary:not(.ready-btn)").disabled, null, { timeout: 5000 });
    if (!(await a.page.isVisible(".lobby-ready.on"))) throw new Error("alpha does not see bravo ready");
    await b.page.waitForFunction(() => document.querySelector(".ready-btn").textContent.includes("✓"), null, { timeout: 3000 });
  });
  await a.shot("lobby");
  await b.shot("lobby");
  await step("host starts, both get to the green light", async () => {
    await a.page.getByText("Start race", { exact: true }).click();
    await Promise.all([a, b].map((p) => p.page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 })));
    const [ka, kb] = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.romanRace.session.weapons?.kind)));
    const car = await a.page.evaluate(() => window.romanRace.session.cars.find((c) => c.remote)?.def.id);
    if (ka !== "fire" || kb !== "electro" || car !== locked.id) throw new Error(`weapons ${ka}/${kb}, bravo's car on alpha's screen: ${car}`);
    // The car Alpha built: their own on their screen, put together from its codes on Bravo's. The same car.
    const [mine, seen] = await Promise.all([
      a.page.evaluate(() => window.romanRace.session.player.def),
      b.page.evaluate(() => window.romanRace.session.cars.find((c) => c.remote)?.def),
    ]);
    if (mine.id !== built || !seen?.custom || seen.name !== "Nonna <3" || !seen.id.startsWith("net_")) throw new Error(`alpha races ${mine.id}, bravo sees ${seen?.id} ${seen?.name}`);
    for (const k of ["body", "wheelbase", "track", "wheelRadius"]) if (JSON.stringify(mine[k]) !== JSON.stringify(seen[k])) throw new Error(`${k} differs: ${JSON.stringify(mine[k])} / ${JSON.stringify(seen[k])}`);
    // Full power in an All cars room.
    const up = await b.page.evaluate(() => window.romanRace.session.config.upgrades);
    if (!up || Object.values(up).some((l) => l !== 3) || Object.keys(up).length < 6) throw new Error(`bravo's upgrades: ${JSON.stringify(up)}`);
  });
  const times = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.romanRace.session.time)));
  console.log("race clocks at the same moment:", times.map((t) => t.toFixed(2)).join(" / "));
  await Promise.all([a, b].map((p) => p.page.evaluate(() => window.romanRace.session.enableAutopilot(0.9))));

  // Each window shows the other's car where that player was INTERP_DELAY ago:
  // compare every recorded sample of the remote car with the other page's own record.
  await a.page.waitForTimeout(6000);
  await Promise.all([a.shot("race"), b.shot("race")]);
  await a.page.waitForTimeout(14000);
  const [ha, hb] = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.__hist)));
  const at = (h, t) => {
    let i = h.findIndex((x) => x[0] >= t);
    if (i <= 0) return null;
    const [p, q] = [h[i - 1], h[i]];
    const k = (t - p[0]) / (q[0] - p[0] || 1);
    return [1, 2, 3].map((j) => p[j] + (q[j] - p[j]) * k);
  };
  /** Times a player's own car jumped (put back on the track): over 8 m between two samples 20 ms apart */
  const jumps = (h) => {
    const out = [];
    for (let i = 1; i < h.length; i++) {
      const d = Math.hypot(h[i][1] - h[i - 1][1], h[i][2] - h[i - 1][2], h[i][3] - h[i - 1][3]);
      if (d > 8 && h[i][0] - h[i - 1][0] < 0.1) out.push([h[i][0], d]);
    }
    return out;
  };
  let worst = 0;
  for (const [me, h, other, them] of [["alpha", ha, hb, "bravo"], ["bravo", hb, ha, "alpha"]]) {
    // Around a jump of the other car the two records cross it at slightly different moments: those samples don't count.
    const jumped = jumps(other);
    if (jumped.length) console.log(`  ${them}'s car was put back on the track at t = ${jumped.map(([t, d]) => `${t.toFixed(2)} (${d.toFixed(0)} m)`).join(", ")}`);
    const nearJump = (t) => jumped.some(([j]) => t >= j - 0.05 && t <= j + 0.4);
    const errs = [];
    for (const x of h) {
      const truth = at(other, x[0] - 0.12);
      if (!truth || nearJump(x[0])) continue;
      errs.push([Math.hypot(x[4] - truth[0], x[5] - truth[1], x[6] - truth[2]), x[0]]);
    }
    errs.sort((u, v) => u[0] - v[0]);
    const q = (f) => errs[Math.min(errs.length - 1, Math.floor(errs.length * f))];
    console.log(`${me} sees the other car: ${errs.length} samples, median ${q(0.5)[0].toFixed(2)} m, p95 ${q(0.95)[0].toFixed(2)} m, worst ${q(1)[0].toFixed(2)} m at t=${q(1)[1].toFixed(2)}`);
    const bad = errs.filter((e) => e[0] > 3).map((e) => e[1].toFixed(2));
    if (bad.length) console.log("  over 3 m at t =", bad.sort((u, v) => u - v).slice(0, 30).join(" "));
    worst = Math.max(worst, q(1)[0]);
  }
  // Two games at once can be too much for the computer: over about 60 ms a frame the cars fall behind
  // the race clock, and the distances say nothing about the game. The steps after this one still count.
  const frames = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.__frames.sort((x, y) => x - y)[window.__frames.length >> 1])));
  console.log(`median frame: ${frames.map((f) => f.toFixed(0)).join(" / ")} ms`);
  await step("remote cars within 3 m of the truth", async () => {
    if (worst > 3) throw new Error(`worst error ${worst.toFixed(2)} m${Math.max(...frames) > 60 ? " (this computer is too slow right now: run it again)" : ""}`);
  }).catch(() => (failed = true));
  await step("weapons: the car behind hits the one ahead, held 3 s on the target's own game", async () => {
    // Whoever has the other in range shoots (charged at once for the test).
    let shooter = null;
    let victim = null;
    for (let i = 0; i < 40 && !shooter; i++) {
      for (const [p, q] of [[a, b], [b, a]]) {
        const inRange = await p.page.evaluate(() => {
          const s = window.romanRace.session;
          s.weapons.charge = 1;
          return !!s.weaponTarget;
        });
        if (inRange) {
          [shooter, victim] = [p, q];
          break;
        }
      }
      if (!shooter) await a.page.waitForTimeout(500);
    }
    if (!shooter) throw new Error("neither car had the other within range");
    // The victim times how long its own car is held.
    const held = victim.page.evaluate(
      () =>
        new Promise((resolve) => {
          const v = window.romanRace.session.player.vehicle;
          const t0 = performance.now();
          let start = null;
          const timer = setInterval(() => {
            const now = performance.now();
            if (start === null && v.stunTime > 0) start = now;
            if (start !== null && v.stunTime <= 0) resolve((now - start) / 1000);
            else if (start === null && now - t0 > 8000) resolve(-1);
            else return;
            clearInterval(timer);
          }, 10);
        }),
    );
    await shooter.page.evaluate(() => window.romanRace.useWeapon());
    await shooter.page.waitForTimeout(1400);
    await Promise.all([shooter.shot("fire-shooter"), victim.shot("fire-victim")]);
    const s = await held;
    if (s < 0) throw new Error("the fireball never held the target");
    console.log(`${shooter.name} hit ${victim.name}: held for ${s.toFixed(2)} s`);
    if (s < 2.7 || s > 3.4) throw new Error(`held ${s.toFixed(2)} s, not 3 s`);
  });
  await step("both finish and see both names in the results", async () => {
    for (const p of [a, b]) {
      await p.page.waitForSelector(".results", { timeout: 300000 });
      const text = await p.page.textContent(".results");
      if (!text.includes("Alpha") || !text.includes("Bravo")) throw new Error(`${p.name}: ${text}`);
    }
  });
  await Promise.all([a.shot("results"), b.shot("results")]);
  await step("back to the lobby", async () => {
    await a.page.getByText("Back to lobby", { exact: true }).click();
    await a.page.waitForSelector(".lobby");
  });
  await step("an Own cars room with no weapons: alpha's built car is in the picker, nobody races with a weapon", async () => {
    await b.page.getByText("Back to lobby", { exact: true }).click();
    await b.page.waitForSelector(".lobby");
    for (const p of [a, b]) {
      await p.page.getByText("Leave room", { exact: true }).click();
      await p.page.waitForSelector(".online-form");
    }
    await a.page.fill('[data-k="password"]', "");
    await a.page.locator(".online-cars .opt", { hasText: "Own cars" }).click();
    await a.page.locator(".online-weapons .opt", { hasText: "No weapons" }).click();
    await a.page.getByText("Create room", { exact: true }).click();
    await a.page.waitForSelector(".lobby .room-code");
    const code2 = (await a.page.textContent(".lobby .room-code")).trim();
    const row = b.page.locator(".room-row", { hasText: code2 });
    await row.waitFor({ timeout: 8000 });
    if (!(await row.textContent()).includes("No weapons")) throw new Error("the room list does not say No weapons");
    // No name given: the server picked one.
    const picked = (await a.page.textContent(".lobby .room-name")).trim();
    if (!picked || picked === "Room" || picked.length > 15) throw new Error(`room name picked by the server: "${picked}"`);
    console.log("picked room name:", picked);
    await b.page.fill('[data-k="password"]', "");
    await row.getByRole("button", { name: "Join" }).click();
    await b.page.waitForSelector(".lobby");
    for (const p of [a, b]) {
      if (await p.page.$(".lobby-loadout .pick-weapon")) throw new Error(`${p.name} has a weapon picker`);
      if (!(await p.page.textContent(".lobby-rules")).includes("No weapons")) throw new Error(`${p.name}: rules do not say No weapons`);
    }
    await a.page.waitForFunction(() => document.querySelectorAll(".lobby-players li").length === 2);
    // Another car and back to the built one: the Garage's pick follows, and Bravo sees it.
    const pick = () => a.page.evaluate(() => [window.romanRace.save.data.garage.selected, document.querySelector(".lobby-car-info").textContent, [...document.querySelectorAll(".gs-state")].pop()?.textContent]);
    const before = await pick();
    if (before[0] !== built || !before[1].includes("Nonna <3") || !before[1].includes("Your car")) throw new Error(`the picker does not start at the built car: ${before}`);
    await a.page.click(".lobby-stage .gs-arrow.prev");
    if ((await pick())[0] === built) throw new Error("the arrow did not change the car");
    await b.page.waitForFunction(() => !document.querySelector(".lobby-players").textContent.includes("Nonna"), null, { timeout: 5000 });
    await a.page.click(".lobby-stage .gs-arrow.next");
    if ((await pick())[0] !== built) throw new Error("the arrow back did not bring the built car");
    await b.page.waitForFunction(() => document.querySelector(".lobby-players").textContent.includes("Nonna <3"), null, { timeout: 5000 });
    await Promise.all([a.shot("lobby-own"), b.shot("lobby-own")]);
    await a.page.selectOption('[data-k="laps"]', "1");
    // A new race undoes Ready: bravo presses it once the laps are set.
    await b.page.waitForFunction(() => /1 lap\b/.test(document.querySelector(".lobby-race")?.textContent ?? ""));
    await b.page.click(".ready-btn");
    await a.page.waitForFunction(() => !document.querySelector(".lobby .btn.primary:not(.ready-btn)").disabled, null, { timeout: 5000 });
    await a.page.getByText("Start race", { exact: true }).click();
    await Promise.all([a, b].map((p) => p.page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 })));
    const kinds = await Promise.all([a, b].map((p) => p.page.evaluate(() => [window.romanRace.session.weapons?.kind ?? null, getComputedStyle(document.querySelector(".hud-weapon")).display])));
    if (kinds.some(([k, d]) => k !== null || d !== "none")) throw new Error(`weapons in the race: ${JSON.stringify(kinds)}`);
    const cars = [await a.page.evaluate(() => window.romanRace.session.player.def.id), await b.page.evaluate(() => window.romanRace.session.cars.find((c) => c.remote)?.def.name)];
    if (cars[0] !== built || cars[1] !== "Nonna <3") throw new Error(`alpha races ${cars[0]}, bravo sees ${cars[1]}`);
  });
} catch (e) {
  failed = true;
  await Promise.all([a.shot("fail"), b.shot("fail")]).catch(() => {});
} finally {
  const errors = [...a.errors, ...b.errors];
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  await vite?.close();
  await mp?.close();
}
process.exit(failed ? 1 : 0);
