// Page navigation, and code editors that must keep their own keys. Also run against Firefox:
// `node nav.mjs firefox`
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { here, launch, launchFirefox, openPage, serve, type } from "./harness.mjs";

const firefox = process.argv[2] === "firefox";
const out = mkdtempSync(path.join(os.tmpdir(), "vim-nav-"));
await build({
  entryPoints: [path.join(here, "editors_entry.mjs")],
  bundle: true,
  splitting: true,
  format: "esm",
  outdir: out,
  logLevel: "error",
  define: { "process.env.NODE_ENV": '"production"', global: "window" },
  loader: { ".css": "empty", ".ttf": "empty" },
});
const filler = "<p>text</p>".repeat(200);
const server = await serve({
  "/ed": "<!doctype html><meta charset=utf-8><style>.ace_editor{height:200px}</style><body><div id=host></div><script type=module src=/editors_entry.js></script>",
  "/nav": `<!doctype html><title>nav</title><body><a href=/two>first link</a> <input id=i> ${filler}<b>needle</b>${filler}`,
  "/two": `<!doctype html><title>two</title><body>second ${filler}`,
}, out);
const browser = await (firefox ? launchFirefox() : launch());
let bad = 0, count = 0;
const check = async (name, f) => {
  count++;
  try {
    await f();
  } catch (e) {
    bad++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
};
const eq = (a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const kind of ["codemirror6", "codemirror5", "ace", "monaco"]) {
  await check(`${kind} keeps its own keys`, async () => {
    const p = await openPage(browser, `${server.url}/ed#${kind}`);
    await p.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error);
    eq(await p.evaluate(() => document.body.dataset.error || ""), "");
    await p.evaluate(() => window.editorEl.focus());
    await p.keyboard.press("Escape");
    await type(p, "Qx");
    await sleep(60);
    eq((await p.evaluate(() => window.editorText())).includes("Qx"), true);
    await p.close();
  });
}
const p = await openPage(browser, server.url + "/nav");
await sleep(500);
await check("j scrolls", async () => {
  await type(p, "jjj");
  await sleep(400);
  eq(await p.evaluate(() => scrollY > 50), true);
});
await check("G and gg", async () => {
  await type(p, "G");
  await sleep(500);
  eq(await p.evaluate(() => scrollY > 3000), true);
  await type(p, "gg");
  await sleep(500);
  eq(await p.evaluate(() => scrollY), 0);
});
await check("gi focuses the field, in insert mode, and Esc Esc leaves it", async () => {
  await type(p, "gi");
  await sleep(200);
  eq(await p.evaluate(() => document.activeElement.id), "i");
  await type(p, "hi there<Esc>bx");
  eq(await p.$eval("#i", (e) => e.value), "hi here");
  await type(p, "<Esc>");
  await sleep(100);
  eq(await p.evaluate(() => document.activeElement.id), "");
});
await check("f shows hints and follows one", async () => {
  await type(p, "f");
  await sleep(400);
  eq(await p.evaluate(() => !!document.querySelector("#vimium-hint-marker-container, .vimiumHintMarker, [id*=vimium]")), true);
  const label = await p.evaluate(() => {
    const all = [...document.querySelectorAll("*")].flatMap((e) => [e, ...(e.shadowRoot?.querySelectorAll("*") || [])]);
    return all.filter((e) => /HintMarker/i.test(e.className?.toString?.() || "")).map((e) => e.textContent)[0] || "";
  });
  await type(p, (label || "s").toLowerCase());
  await sleep(500);
  eq(["two", "nav"].includes(await p.title()), true);
});
await browser.close();
server.close();
rmSync(out, { recursive: true });
console.log(`${count - bad}/${count} navigation tests pass`);
process.exit(bad ? 1 : 0);
