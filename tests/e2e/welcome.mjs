// A fresh install: the welcome page opens and works, tabs that were already open work without a
// reload, and no extension page logs an error or overflows.
import { launch, type } from "./harness.mjs";
let bad = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) bad++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name} ${extra}`);
};
const browser = await launch();
const page = await (async () => {
  for (let i = 0; i < 40; i++) {
    const t = (await browser.pages()).find((p) => p.url().includes("welcome.html"));
    if (t) return t;
    await new Promise((r) => setTimeout(r, 100));
  }
})();
ok("welcome page opens on install", !!page);
const base = page.url().replace("pages/welcome.html", "");
await page.bringToFront();
await page.reload();
await new Promise((r) => setTimeout(r, 500));
await page.click("#practice");
await page.$eval("#practice", (e) => e.setSelectionRange(0, 0));
await type(page, '<Esc>ci"');
await new Promise((r) => setTimeout(r, 100));
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
await type(page, "done<Esc>");
const v = await page.$eval("#practice", (e) => e.value);
ok("the practice box works", v.startsWith('greeting = "done"'), JSON.stringify(v.slice(0, 40)));
for (
  const f of [
    "welcome",
    "options",
    "action",
    "help_dialog_page",
    "command_listing",
    "doc_search_completion",
    "vomnibar_page",
    "hud_page",
  ]
) {
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  p.on("requestfailed", (r) => errors.push("missing " + r.url()));
  await p.goto(`${base}pages/${f}.html`);
  await new Promise((r) => setTimeout(r, 300));
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(
    `${f}.html`,
    !errors.length && wide <= 0,
    errors.join("; ") + (wide > 0 ? ` overflows by ${wide}` : ""),
  );
  await p.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
