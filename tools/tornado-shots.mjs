// Tornado check: a quick race, the storm funnel hits the car ahead, lifts it,
// drops it in a river beside the road; it floats to the bank and hops back
// onto the road. Photographs each part, checks the car is off the road in the
// river and back on the road at the end, then that it drives on.
// Usage: node tools/tornado-shots.mjs [trackKey] [timeOfDay]   → .playwright/tornado-*.png
import { createServer } from "vite";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
const out = path.join(root, ".playwright");
fs.mkdirSync(out, { recursive: true });
const track = process.argv[2] ?? "";
const timeOfDay = process.argv[3] ?? "noon";
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

const server = await createServer({ root, server: { port: 5198, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(server.resolvedUrls.local[0] + "?quality=high");
await page.waitForSelector(".main-menu", { timeout: 120000 });
await page.evaluate(() => document.querySelectorAll(".banner-box").forEach((b) => b.remove()));
const tag = track ? `${track}-` : "";
const shot = async (name) => {
  await page.screenshot({ path: path.join(out, `tornado-${tag}${name}.png`) });
  console.log("shot", name);
};
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

await page.evaluate(
  ([tod, track]) => {
    const g = window.romanRace;
    g.save.data.settings.weapon = "tornado";
    g.setup.timeOfDay = tod;
    g.setup.opponents = 3;
    if (track) g.setup.trackKey = track;
    void g.startRace({ ...g.setup }, { kind: "quick" });
  },
  [timeOfDay, track],
);
await page.waitForFunction(() => window.romanRace.session?.phase === "racing", null, { timeout: 120000 });
console.log("weapon:", await page.evaluate(() => window.romanRace.session.weapons?.kind), "track:", await page.evaluate(() => window.romanRace.setup.trackKey));
await page.evaluate(() => window.romanRace.session.enableAutopilot(0.9));
await page.waitForTimeout(4000);

await page.evaluate(() => {
  const g = window.romanRace;
  g.session.weapons.charge = 1;
  g.useWeapon();
});
await page.waitForTimeout(250);
await shot("flight");
await page.waitForFunction(() => window.romanRace.session.cars.some((c) => c.vehicle.carried), null, { timeout: 5000 });
const target = await page.evaluate(() => window.romanRace.session.cars.find((c) => c.vehicle.carried).id);
console.log("hit:", target);

const state = () =>
  page.evaluate((id) => {
    const s = window.romanRace.session;
    const c = s.cars.find((x) => x.id === id);
    const v = c.vehicle.body.getLinearVelocity();
    const near = s.world.spline.sample(c.state.trackIndex);
    const h = s.weapons.hits.find((x) => x.car === c);
    const up = c.pose.up ?? { y: 1 };
    return {
      t: h?.t ?? null,
      carried: c.vehicle.carried,
      progress: c.state.progress,
      lateral: c.state.lateral,
      edge: near.width / 2 + s.world.def.runoff,
      half: near.width / 2,
      y: c.pose.position.y,
      roadY: near.pos.y,
      upY: up.y,
      along: c.vehicle.speed * 3.6,
      kmh: Math.hypot(v.x, v.z) * 3.6,
    };
  }, target);
// The camera held still, looking at the car from behind and above, a little out over the river.
const look = (back, up, out) =>
  page.evaluate(
    ([id, back, up, out]) => {
      const g = window.romanRace;
      const c = g.session.cars.find((x) => x.id === id);
      const cam = g.world.camera;
      if (!cam._held) {
        cam._held = cam.update;
        cam.update = () => undefined;
      }
      const h = g.session.weapons.hits.find((x) => x.car === c);
      const s = g.world.spline.sample(c.state.trackIndex);
      const p = c.pose.position;
      // Towards the river (its splash point), or the car's right.
      const r = h?.toss ? h.toss.splash.subtract(p) : c.pose.right;
      r.y = 0;
      r.normalize();
      cam.camera.position.set(p.x - s.tangent.x * back + r.x * out, p.y + up, p.z - s.tangent.z * back + r.z * out);
      cam.camera.setTarget(p.add(r.scale(out * 0.5)));
    },
    [target, back, up, out],
  );
const release = () =>
  page.evaluate(() => {
    const cam = window.romanRace.world.camera;
    if (cam._held) {
      cam.update = cam._held;
      delete cam._held;
    }
  });

await look(16, 7, -4);
await page.waitForTimeout(500);
const lift = await state();
await shot("lift");
console.log(`lift: t ${lift.t.toFixed(2)} s, ${(lift.y - lift.roadY).toFixed(1)} m over the road, lateral ${lift.lateral.toFixed(1)}`);
check(lift.carried && lift.y - lift.roadY > 2, "lifted up off the road");
await page.waitForTimeout(1700);
await look(14, 6, -3);
await page.waitForTimeout(200);
await shot("splash");
await page.waitForTimeout(1500);
const fl = await state();
await look(9, 5, -6);
await page.waitForTimeout(100);
await shot("float");
console.log(`float: t ${fl.t.toFixed(2)} s, lateral ${fl.lateral.toFixed(1)} (road edge ${fl.edge.toFixed(1)}), ${(fl.y - fl.roadY).toFixed(1)} m from road height`);
check(fl.carried && Math.abs(fl.lateral) > fl.edge, "in the river beside the road");
await look(-12, 4, -9);
await page.waitForTimeout(100);
await shot("float-front");

// Skip to near the end of the 12 s: the hop back onto the road.
await page.evaluate((id) => {
  const s = window.romanRace.session;
  const c = s.cars.find((x) => x.id === id);
  const h = s.weapons.hits.find((x) => x.car === c);
  const skip = h.length - 1.6 - h.t;
  h.t += skip;
  c.vehicle.carryTime += skip;
}, target);
await page.waitForTimeout(700);
await look(10, 4, -6);
await page.waitForTimeout(100);
await shot("back");
await page.waitForTimeout(1200);
const end = await state();
console.log(`end: carried ${end.carried}, lateral ${end.lateral.toFixed(1)} (half width ${end.half.toFixed(1)}), ${(end.y - end.roadY).toFixed(2)} m over the road, up ${end.upY.toFixed(2)}`);
check(!end.carried && Math.abs(end.lateral) < end.half + 0.5, "back on the road");
check(end.progress - fl.progress > 5, "moved on along the race (not reset back)");
await release();
await page.waitForTimeout(4000);
const after = await state();
console.log(`after: ${after.along.toFixed(1)} km/h, lateral ${after.lateral.toFixed(1)}`);
check(after.along > 20, "drives on after the tornado");
await shot("after");
console.log("--- errors (" + errors.length + ") ---");
for (const e of errors) console.log(e);
await browser.close();
await server.close();
process.exit(failed || errors.length ? 1 : 0);
