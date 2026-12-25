// Tabs that were open before the extension was installed must work without a reload.
import puppeteer from "puppeteer";
import { buildExtension, serve, type } from "./harness.mjs";
const server = await serve({ "/": "<!doctype html><textarea id=e>one two</textarea>" });
const browser = await puppeteer.launch({ headless: true, pipe: true, enableExtensions: true });
const p = await browser.newPage();
await p.goto(server.url);
await browser.installExtension(buildExtension());
await new Promise((r) => setTimeout(r, 1500));
await p.bringToFront();
await p.$eval("#e", (e) => (e.focus(), e.setSelectionRange(0, 0)));
await type(p, "<Esc>dw");
const v = await p.$eval("#e", (e) => e.value);
console.log(
  v === "two" ? "ok   a tab opened before install works" : `FAIL a tab opened before install: ${v}`,
);
await browser.close();
server.close();
process.exit(v === "two" ? 0 : 1);
