// The website: every page loads without errors, and the demo box works without the extension and
// with it. Usage: node site.mjs [screenshot folder]. Run `./make.js website` first.
import { readFileSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";
import { launch, root, serve, type } from "./harness.mjs";

const out = process.argv[2];
const site = path.join(root, "website");
const read = (f) => readFileSync(path.join(site, f), "utf8");
const server = await serve({
  "/": read("index.html"),
  "/privacy": read("privacy.html"),
  "/commands": read("commands/index.html"),
  "/_vercel/insights/script.js": "",
}, site);
let bad = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) bad++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name} ${pass ? "" : extra}`);
};

async function demo(name, browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => document.documentElement.dataset.everythingvimEditReady);
  await new Promise((r) => setTimeout(r, 300));
  await page.click("#demo", { offset: { x: 200, y: 30 } });
  await type(page, '<Esc>ggci"final<Esc>', 20);
  await type(page, "/Delete<CR>dd", 20);
  await type(page, ":%s/teh/the/g<CR>", 20);
  await new Promise((r) => setTimeout(r, 200));
  const text = await page.$eval("#demo", (e) => e.value);
  const want = 'Subject: "final"\n\nHi Sam,\nHere is the plan, and the budget too.\n' +
    "See you on Friday,\nAlex";
  ok(`${name}: the demo edits`, text === want, JSON.stringify(text));
  ok(`${name}: tasks are ticked`, (await page.$$("#tasks .done")).length === 3);
  ok(`${name}: no errors`, !errors.length, errors.join(" | "));
  if (out) await page.screenshot({ path: `${out}/demo-${name}.png` });
  await page.close();
}

const plain = await puppeteer.launch({ headless: true });
for (const url of ["/", "/privacy", "/commands"]) {
  for (const width of [1280, 390]) {
    const page = await plain.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
    await page.setViewport({ width, height: 800 });
    await page.goto(server.url + url);
    await page.evaluate(async () => {
      for (const img of document.images) img.loading = "eager";
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    });
    await new Promise((r) => setTimeout(r, 300));
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(
      `${url} at ${width}px`,
      !errors.length && over <= 0,
      `${errors.join(" | ")} overflow ${over}`,
    );
    const file = `${out}/${url.slice(1) || "home"}-${width}.png`;
    if (out) await page.screenshot({ path: file, fullPage: url !== "/commands" });
    await page.close();
  }
}
await demo("chrome", plain);
await plain.close();
const withExtension = await launch();
await new Promise((r) => setTimeout(r, 1200)); // The welcome tab opens over everything else.
await demo("chrome-with-extension", withExtension);
await withExtension.close();
const firefox = await puppeteer.launch({ browser: "firefox", headless: true });
await demo("firefox", firefox);
await firefox.close();
server.close();
process.exit(bad ? 1 : 0);
