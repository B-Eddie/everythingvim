// Updating from an older build keeps people's settings and keeps working.
// Usage: node upgrade.mjs <folder with the old build>. Run `./make.js package` first.
import { cpSync, rmSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";
import { root, serve, tempDir, type } from "./harness.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await serve({ "/": "<title>x</title><textarea id=t>one two</textarea>" });
const saved = {
  theme: "nord",
  keyMappings: "map q scrollDown",
  exclusionRules: [{ pattern: "https://example.com/*", passKeys: "" }],
  everythingVimIndicatorPosition: "field",
};
let bad = 0;
for (const stamp of [{ settingsVersion: "2.4.1" }, {}]) {
  const dir = tempDir("vim-up-"), profile = tempDir("vim-profile-");
  const start = () =>
    puppeteer.launch({ headless: true, pipe: true, enableExtensions: [dir], userDataDir: profile });
  cpSync(process.argv[2], dir, { recursive: true });
  rmSync(path.join(dir, "_metadata"), { recursive: true, force: true });
  let browser = await start();
  await wait(1500);
  const target = await browser.waitForTarget((t) => t.type() === "service_worker");
  await (await target.worker()).evaluate((s) => chrome.storage.sync.set(s), { ...saved, ...stamp });
  await wait(700);
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
  cpSync(path.join(root, "dist/chrome"), dir, { recursive: true });
  browser = await start();
  await wait(2500);
  const options = await browser.newPage();
  await options.goto(`chrome-extension://${new URL(target.url()).host}/pages/options.html`);
  await wait(400);
  const now = await options.evaluate(
    (keys) => keys.map((k) => Settings.get(k)),
    Object.keys(saved),
  );
  const page = await browser.newPage();
  await page.goto(server.url);
  await wait(400);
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
