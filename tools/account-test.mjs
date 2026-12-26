// Accounts end to end in two browsers (two "devices" with their own storage):
// make an account with guest progress on A, log in on B (keeping B's guest
// progress aside), see A's progress arrive on B, log out on B and get B's
// guest progress back. Screenshots → .playwright/account-*.png
// Usage: node tools/account-test.mjs [--phone]   (--phone: a landscape phone screen)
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
const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chrome or Edge found");

const mp = await startServer(0);
const mpUrl = `ws://127.0.0.1:${mp.server.address().port}`;
const vite = await createServer({ root, server: { port: 5198, strictPort: false }, logLevel: "error" });
await vite.listen();
const url = `${vite.resolvedUrls.local[0]}?quality=low&server=${encodeURIComponent(mpUrl)}`;
const browser = await chromium.launch({ executablePath, headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const errors = [];

async function openDevice(name) {
  const page = await (await browser.newContext({ viewport: process.argv.includes("--phone") ? { width: 844, height: 390 } : { width: 1280, height: 720 } })).newPage();
  // The taken username is refused with a 409: expected.
  page.on("console", (m) => m.type() === "error" && !/status of 409/.test(m.text()) && errors.push(`[${name}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[${name} pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".main-menu", { timeout: 120000 });
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(outDir, `account-${name}.png`) }).then(() => console.log("screenshot:", name));
const profile = (page) => page.evaluate(() => ({ ...window.romanRace.save.data.profile, owned: window.romanRace.save.data.garage.owned }));
const setProgress = (page, p) =>
  page.evaluate((p) => {
    const s = window.romanRace.save;
    Object.assign(s.data.profile, p.profile);
    if (p.car) s.data.garage.owned.push(p.car);
    s.save();
  }, p);
const statusText = (page) => page.locator(".account-status").textContent();
const waitStatus = async (page, re) => {
  await page.waitForFunction((src) => new RegExp(src).test(document.querySelector(".account-status")?.textContent ?? ""), re.source, { timeout: 15000 }).catch(async () => {
    throw new Error(`status never matched ${re}: "${await statusText(page)}"`);
  });
};
const check = (ok, what) => {
  if (!ok) throw new Error("FAILED: " + what);
  console.log("ok:", what);
};

let failed = false;
try {
  // Device A: guest progress, then a new account with it.
  const a = await openDevice("A");
  await setProgress(a, { profile: { credits: 77777, xp: 3000, level: 4, races: 12 }, car: "fenice" });
  await a.locator(".account-chip").click();
  await shot(a, "1-guest");
  await a.getByText("New account", { exact: true }).click();
  await a.fill('[name="username"]', "Ro");
  await a.fill('[name="password"]', "12");
  await a.getByRole("button", { name: "Create account" }).click();
  await waitStatus(a, /3 to 16/);
  await a.fill('[name="username"]', "Roman");
  await a.fill('[name="password"]', "1234");
  await a.getByRole("button", { name: "Create account" }).click();
  await waitStatus(a, /Account Roman made/);
  await shot(a, "2-registered");
  await a.getByText("Back", { exact: true }).click();
  check((await a.locator(".account-chip").textContent()).includes("Roman"), "A's main menu shows the account");
  await shot(a, "3-menu-logged-in");

  // Device B: its own guest progress; the same name in other case is taken.
  const b = await openDevice("B");
  await setProgress(b, { profile: { credits: 6000, races: 1 }, car: "mercurio" });
  await b.locator(".account-chip").click();
  await b.getByText("New account", { exact: true }).click();
  await b.fill('[name="username"]', "ROMAN");
  await b.fill('[name="password"]', "9999");
  await b.getByRole("button", { name: "Create account" }).click();
  await waitStatus(b, /taken/);
  check(true, "a username taken in another case is refused");

  await b.getByText("Log in", { exact: true }).first().click();
  await b.fill('[name="username"]', "roman");
  await b.fill('[name="password"]', "1234");
  await b.locator(".account-submit button").click();
  await b.waitForSelector(".account-choice", { timeout: 15000 });
  await shot(b, "4-choice");
  await b.getByText("Play with Roman's progress").click();
  await waitStatus(b, /Logged in/);
  await shot(b, "5-logged-in");
  let pb = await profile(b);
  check(pb.credits === 77777 && pb.owned.includes("fenice") && !pb.owned.includes("mercurio"), "B plays with the account's progress");

  // A plays on; B syncs and gets it.
  await setProgress(a, { profile: { credits: 80000, xp: 3500 }, car: "giove" });
  await a.waitForFunction(() => document.querySelector(".account-chip")?.textContent?.includes("synced"), null, { timeout: 15000 });
  await b.getByText("Sync now", { exact: true }).click();
  await b.waitForFunction(() => window.romanRace.save.data.profile.credits === 80000, null, { timeout: 15000 });
  pb = await profile(b);
  check(pb.owned.includes("giove"), "A's new progress reaches B");
  await b.getByText("Back", { exact: true }).click();
  check((await b.locator(".profile-card").textContent()).includes("80,000"), "B's main menu shows A's credits");
  await shot(b, "6-menu-synced");

  // B logs out: its guest progress is back.
  await b.locator(".account-chip").click();
  await b.getByText("Log out", { exact: true }).click();
  await waitStatus(b, /Logged out/);
  pb = await profile(b);
  check(pb.credits === 6000 && pb.owned.includes("mercurio") && !pb.owned.includes("giove"), "B's guest progress is back after logout");
  await shot(b, "7-logged-out");

  // A reloads: still logged in, same progress.
  await a.reload({ waitUntil: "domcontentloaded" });
  await a.waitForSelector(".main-menu", { timeout: 120000 });
  check((await a.locator(".account-chip").textContent()).includes("Roman") && (await profile(a)).credits === 80000, "A is still logged in after a reload");
} catch (e) {
  failed = true;
  console.error(e.message);
} finally {
  if (errors.length) console.log("Console errors:\n" + errors.join("\n"));
  await browser.close();
  await vite.close();
  await mp.close();
}
process.exit(failed ? 1 : 0);
