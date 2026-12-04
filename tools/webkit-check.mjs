// Opens the game in WebKit (the engine of every iPhone browser, Chrome included)
// with an iPhone user agent and reports the loading progress and all console output.
// Usage: node tools/webkit-check.mjs [--build] [--lan]
//   --build tests the production build, --lan opens it through the LAN address.
import { createServer, preview } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32") root = root[0].toUpperCase() + root.slice(1);
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, ".playwright", "browsers");
const { webkit } = await import("playwright-core");

const useBuild = process.argv.includes("--build");
// --lan: open the page through the LAN address like a phone does (not a "secure context").
const lan = process.argv.includes("--lan");
const server = useBuild
  ? await preview({ root, preview: { port: 5198, host: lan }, logLevel: "error" })
  : await createServer({ root, server: { port: 5198, host: lan }, logLevel: "error" });
if (!useBuild) await server.listen();
const url = lan ? server.resolvedUrls.network[0] : server.resolvedUrls.local[0];
console.log("server:", url);

const browser = await webkit.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
});
const page = await context.newPage();
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
page.on("console", (m) => console.log(`${stamp()} [${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => console.log(`${stamp()} [pageerror] ${e.message}\n${e.stack ?? ""}`));
page.on("requestfailed", (r) => console.log(`${stamp()} [requestfailed] ${r.url()} ${r.failure()?.errorText}`));
page.on("load", () => console.log(`${stamp()} [load event]`));

await page.goto(url, { waitUntil: "domcontentloaded" });
let lastText = "";
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(2000);
  const s = await page.evaluate(() => ({
    loading: document.querySelector(".screen.loading")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    menu: !!document.querySelector(".main-menu"),
    fatal: document.querySelector(".screen.fatal")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
  }));
  const text = JSON.stringify(s);
  if (text !== lastText) console.log(`${stamp()} state: ${text}`);
  lastText = text;
  if (s.menu || s.fatal) break;
}
// Give late shaders (e.g. the showcase car) time to compile, then report what still is not ready.
await page.waitForTimeout(6000);
console.log(`${stamp()} not ready:`, await page.evaluate(() => window.romanRace.world?.scene.meshes.filter((m) => m.isEnabled() && m.isVisible && !m.isReady(true)).map((m) => m.name).join(", ") || "none"));
await page.screenshot({ path: path.join(root, ".playwright", "webkit.png") });
await browser.close();
await (useBuild ? server.close() : server.close());
