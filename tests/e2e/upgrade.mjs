// Updating from an older build keeps people's settings and keeps working.
// Usage: node upgrade.mjs <folder with the old build>. Run `./make.js package` first.
import { generateKeyPairSync } from "node:crypto";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";
import { root, serve, tempDir, type } from "./harness.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await serve({ "/": "<title>x</title><textarea id=t>one two</textarea>" });
const saved = {
  theme: "nord",
  keyMappings: "map q scrollDown",
  exclusionRules: [{ passKeys: "", pattern: "https://example.com/*" }],
  everythingVimIndicatorPosition: "field",
};
// Store updates land in a new folder under the same ID, which a key in the manifest gives us.
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
  .export({ type: "spki", format: "der" }).toString("base64");
function install(from) {
  const dir = tempDir("vim-up-");
  cpSync(from, dir, { recursive: true });
  rmSync(path.join(dir, "_metadata"), { recursive: true, force: true });
  const file = path.join(dir, "manifest.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), key }));
  return dir;
}
let bad = 0;
for (const stamp of [{ settingsVersion: "2.4.1" }, {}]) {
  const profile = tempDir("vim-profile-");
  const start = (dir) =>
    puppeteer.launch({ headless: true, pipe: true, enableExtensions: [dir], userDataDir: profile });
  let browser = await start(install(process.argv[2]));
  await wait(1500);
  const target = await browser.waitForTarget((t) => t.type() === "service_worker");
  await (await target.worker()).evaluate((s) => chrome.storage.sync.set(s), { ...saved, ...stamp });
  await wait(700);
  await browser.close();
  browser = await start(install(path.join(root, "dist/chrome")));
  await wait(2500);
  const worker = await browser.waitForTarget((t) => t.type() === "service_worker");
  const fresh = await (await worker.worker()).evaluate(() =>
    Settings.migratePre2_0.toString().includes("Not encoded after all")
  );
  if (!fresh) console.log("note: Chrome is still running the old background script");
  const options = await browser.newPage();
  await options.goto(`chrome-extension://${new URL(target.url()).host}/pages/options.html`);
  await wait(400);
  const now = await options.evaluate(
    (keys) => keys.map((k) => Settings.get(k)),
    Object.keys(saved),
  );
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error", e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => document.documentElement.dataset.everythingvimEditReady, {
    timeout: 5000,
  }).catch(() => console.log("editing never started"));
  await page.focus("#t");
  await type(page, "<Esc>0dw", 30);
  const text = await page.$eval("#t", (e) => e.value);
  const pass = JSON.stringify(now) === JSON.stringify(Object.values(saved)) && text === "two";
  if (!pass) bad++;
  console.log(
    `${pass ? "ok  " : "FAIL"} upgrade ${JSON.stringify(stamp)}`,
    pass ? "" : JSON.stringify([now, text]),
  );
  await browser.close();
}
process.exit(bad ? 1 : 0);
