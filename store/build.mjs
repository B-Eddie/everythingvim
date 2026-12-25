// Lays out the store screenshots, promo tiles and the website's share image from store/shots.
// Run `node store/capture.mjs` first, then `node store/build.mjs`. Results go to store/images.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const here = import.meta.dirname;
const puppeteer = createRequire(path.join(here, "../tests/e2e/x.js"))("puppeteer");
const data = (file, type) =>
  `data:${type};base64,${readFileSync(path.join(here, file)).toString("base64")}`;
const shot = (name) => `<img class="shot" src="${data(`shots/${name}.png`, "image/png")}">`;
const icon = data("../icons/icon.svg", "image/svg+xml");

const css = `
  @font-face { font-family: Mono; font-weight: 100 800;
    src: url(${data("../website/fonts/jetbrains-mono.woff2", "font/woff2")}) }
  * { box-sizing: border-box; margin: 0 }
  body { background: #121317; color: #e9ebee; font: 22px/1.45 system-ui; overflow: hidden; height: 100vh }
  h1 { font: 700 46px/1.15 Mono; letter-spacing: -.045em; text-wrap: balance }
  h1 b, .cur { background: #a8ff53; color: #121317; font-weight: inherit; padding: 0 .04em; margin-right: .03em }
  p { color: #b9bec8; margin-top: 12px }
  kbd { font: 600 .85em Mono; color: #e9ebee; border: 1px solid #4a4e58; background: #1f2127; border-radius: 6px; padding: 2px 9px }
  .top { padding: 46px 64px 0 }
  .frame { position: absolute; left: 64px; right: 64px; top: 184px; bottom: 0; overflow: hidden;
    border: 1px solid #3b3e45; border-bottom: 0; border-radius: 12px 12px 0 0; background: #fff }
  .shot { display: block; width: 100% }
  .doc { position: absolute; left: 64px; top: 184px; bottom: 0; width: 700px; background: #fff; color: #1f2328;
    border-radius: 12px 12px 0 0; padding: 52px 60px; font: 25px/1.75 Georgia, serif }
  .doc h2 { font: 400 37px Georgia, serif; margin-bottom: 18px }
  .doc .sel { background: #cfe3ff }
  .side { position: absolute; left: 812px; right: 56px; top: 184px }
  .side div { display: grid; grid-template-columns: 116px 1fr; align-items: baseline; padding: 13px 0; border-top: 1px solid #33363e; font-size: 20px }
  .side .setup { display: block; color: #b9bec8; font-size: 18px; padding-top: 18px }
  .tile { display: flex; flex-direction: column; justify-content: center; height: 100vh; padding: 0 8% }
  .name { display: flex; align-items: center; gap: .55em; font: 600 1em Mono; letter-spacing: -.02em }
  .name img { width: 1.9em; height: 1.9em }
`;
const cursor = (title) => `<h1><b>${title[0]}</b>${title.slice(1)}</h1>`;
const screen = (title, text, body) =>
  `<div class="top">${cursor(title)}<p>${text}</p></div>${body}`;

const images = {
  "1-text-fields": [
    1280,
    800,
    screen(
      "Vim keys in every text field",
      "Press <kbd>Esc</kbd> in any box. Here, <kbd>vi(</kbd> selected everything inside the brackets.",
      `<div class="frame">${shot("field")}</div>`,
    ),
  ],
  "2-google-docs": [
    1280,
    800,
    screen(
      "Google Docs too",
      "Motions, operators, text objects, search and dot repeat, right in your document.",
      `<div class="doc"><h2>Project notes</h2>The launch moved to March so we can finish the <span class="cur">r</span>eview.
      Dana owns the checklist and Sam owns the budget.<br><br>Next week we'll pick a venue and send the invitations.</div>
    <div class="side"><div><span><kbd>ciw</kbd></span>Change a word</div><div><span><kbd>dap</kbd></span>Delete a paragraph</div>
      <div><span><kbd>/venue</kbd></span>Find text</div><div><span><kbd>:%s</kbd></span>Find and replace</div>
      <div><span><kbd>.</kbd></span>Repeat the last change</div>
      <div class="setup">One-time setup: turn on Braille support in Tools, Accessibility.</div></div>`,
    ),
  ],
  "3-links": [
    1280,
    800,
    screen(
      "Open any link with two keys",
      "Press <kbd>f</kbd> and type the label. No mouse needed.",
      `<div class="frame">${shot("links")}</div>`,
    ),
  ],
  "4-search": [
    1280,
    800,
    screen(
      "Find a tab, bookmark or old page",
      "Press <kbd>o</kbd> and start typing.",
      `<div class="frame">${shot("search")}</div>`,
    ),
  ],
  "5-help": [
    1280,
    800,
    screen(
      "Forgot a key? Press ?",
      "Every shortcut is one key away, and you can change the page keys.",
      `<div class="frame">${shot("help")}</div>`,
    ),
  ],
  "tile-440x280": [
    440,
    280,
    `<div class="tile" style="font-size:19px"><div class="name"><img src="${icon}">Vim Everywhere</div>
    <h1 style="font-size:36px;margin-top:24px"><b>V</b>im in every text field</h1></div>`,
  ],
  "marquee-1400x560": [
    1400,
    560,
    `<div class="tile" style="font-size:30px;padding:0 90px"><div class="name"><img src="${icon}">Vim Everywhere</div>
    <h1 style="font-size:84px;margin-top:40px;max-width:1150px"><b>V</b>im in Google Docs and every text field</h1></div>`,
  ],
  "og": [
    1200,
    630,
    `<div class="tile" style="font-size:28px;padding:0 84px"><div class="name"><img src="${icon}">Vim Everywhere</div>
    <h1 style="font-size:82px;margin-top:40px"><b>V</b>im keys in every text field</h1>
    <p style="font-size:30px;margin-top:30px">Google Docs, Gmail and the rest of the web. Free for Chrome and Firefox.</p></div>`,
  ],
};

mkdirSync(path.join(here, "images"), { recursive: true });
const browser = await puppeteer.launch({ headless: true });
for (const [name, [width, height, body]] of Object.entries(images)) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.setContent(`<style>${css}</style>${body}`);
  await page.evaluate(() => document.fonts.ready);
  const file = name === "og"
    ? path.join(here, "../website/img/og.png")
    : path.join(here, `images/${name}.png`);
  await page.screenshot({ path: file });
  await page.close();
}
await browser.close();
