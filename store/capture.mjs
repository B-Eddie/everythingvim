// Takes real screenshots of the extension running on public pages, for the website and the stores.
import { launch, openPage, serve, type } from "../tests/e2e/harness.mjs";
const out = new URL("./shots/", import.meta.url).pathname;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch({
  defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 2 },
});
await wait(800);
for (const url of ["Vi_(text_editor)", "Text_editor"]) {
  const p = await browser.newPage();
  await p.goto(`https://en.wikipedia.org/wiki/${url}`, { waitUntil: "load" });
}
const page = await openPage(browser, "https://en.wikipedia.org/wiki/Vim_(text_editor)");
await page.bringToFront();
await wait(1200);
await type(page, "f");
await wait(600);
await page.screenshot({ path: `${out}links.png` });
await type(page, "<Esc>");
await wait(200);
await type(page, "o");
await wait(900);
await type(page, "text", 60);
await wait(900);
await page.screenshot({ path: `${out}search.png` });
await type(page, "<Esc>");
await wait(300);
await type(page, "?");
await wait(1200);
await page.screenshot({ path: `${out}help.png` });

// Editing, in a plain comment box of our own.
const text = `Thanks for the report! I can reproduce this in 2.4 (but not in 2.3).

The upload fails when the file name has a space in it:

    curl -F "file=@my photo.png" example.com/upload

Quoting the name fixes it. I'll add a test and ship it on Monday.`;
const server = await serve({
  "/": `<!doctype html><title>Comment</title><style>
    body{margin:0;background:#fff;color:#1f2328;font:17px/1.5 system-ui}
    main{max-width:940px;margin:34px auto}h1{font-size:27px;margin:0 0 4px}p{color:#59636e;margin:0 0 22px}
    label{font-weight:600;display:block;margin-bottom:8px}
    textarea{box-sizing:border-box;width:100%;height:330px;padding:16px 18px;font:19px/1.6 ui-monospace,Menlo,monospace;
      border:1px solid #d1d9e0;border-radius:8px;color:inherit;background:#fff;resize:none}
    button{float:right;margin-top:14px;padding:10px 18px;border:0;border-radius:7px;background:#1f883d;color:#fff;font:600 16px system-ui}
  </style><main><h1>Upload fails for some file names</h1><p>Opened yesterday, 3 comments</p>
  <label for="c">Add a comment</label><textarea id="c" spellcheck="false">${text}</textarea><button>Comment</button></main>`,
});
const field = await openPage(browser, server.url);
await field.setViewport({ width: 1000, height: 560, deviceScaleFactor: 2 });
await field.bringToFront();
await field.click("#c", { offset: { x: 300, y: 30 } });
await type(field, "<Esc>gg0f(vi(", 30);
await wait(400);
await field.screenshot({ path: `${out}field.png` });
await browser.close();
server.close();
process.exit(0);
