// Real editor frameworks: the framework's own document must match what Vim would produce.
// `node editors.mjs [kind...]`
import { build } from "esbuild";
import path from "node:path";
import { here, launch, openPage, serve, tempDir, type } from "./harness.mjs";
import { runVim } from "./vim_oracle.mjs";

const TEXT = "one two three\n\nfour five six\nseven";
const KEYS = [
  "x",
  "dw",
  "2dw",
  "D",
  "dd",
  "ddp",
  "yyp",
  "yyP",
  "jdd",
  "GddP",
  "cwfoo<Esc>",
  "cwfoo<Esc>w.",
  "ccnew<Esc>",
  "A end<Esc>",
  "Ihey <Esc>",
  "onew<Esc>",
  "Onew<Esc>",
  "2onew<Esc>",
  "ywP",
  "wviwd",
  "Vd",
  "Vjd",
  "wvjd",
  "rZ",
  "~",
  "gUiw",
  "gUU",
  "J",
  "2jJ",
  "ddu",
  "dwu",
  "xxuu",
  "ddu<C-r>",
  "wyiwjjviwp",
  "2jciwhi<Esc>",
  "dG",
  "2jdG",
  ">>",
  "2jA!<Esc>k0iQ<Esc>",
  "ifoo<Esc>u",
  "wD",
  "jia<Esc>",
  "Gob<Esc>",
  "xp",
  "3x",
  "2jwdaw",
];
export const IN_PLACE = [
  "tiptap",
  "quill",
  "lexical",
  "slate",
  "draft",
  "ckeditor",
  "react",
  "vue",
];
export const UNTOUCHED = ["codemirror6", "codemirror5", "ace"];
const kinds = process.argv.length > 2 ? process.argv.slice(2) : IN_PLACE;

const want = runVim(KEYS.map((keys) => ({ text: TEXT, pos: 0, keys })));
const out = tempDir("vim-editors-");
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
const page =
  "<!doctype html><meta charset=utf-8><style>.ck-editor__editable p,p{margin:4px}</style>" +
  "<body><div id=host></div><script type=module src=/editors_entry.js></script>";
const server = await serve({ "/": page }, out);
let bad = 0;
const queue = kinds.flatMap((kind) => KEYS.map((keys, i) => ({ kind, keys, i })));
const score = {};
await Promise.all(Array.from({ length: process.env.BROWSER ? 2 : 5 }, async () => {
  const browser = await launch({ protocolTimeout: 20000 });
  for (let job; (job = queue.shift());) {
    const { kind, keys, i } = job;
    const p = await openPage(browser, `${server.url}/#${kind}`);
    await p.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error);
    const error = await p.evaluate(() => document.body.dataset.error);
    if (error) {
      bad++;
      queue.splice(0, queue.length, ...queue.filter((j) => j.kind !== kind));
      console.log(`${kind} failed to start: ${error}`);
      await p.close();
      continue;
    }
    await p.evaluate(() => {
      const el = window.editorEl;
      el.focus();
      if (el.setSelectionRange) el.setSelectionRange(0, 0);
      else {
        const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
        getSelection().collapse(t, 0);
      }
    });
    await new Promise((r) => setTimeout(r, 30));
    try {
      await p.keyboard.press("Escape");
      // Slate places its own caret a few milliseconds after an edit. 15 ms is still faster than people type.
      await type(p, keys, kind === "slate" ? 15 : 0);
    } catch (e) {
      bad++;
      console.log(`${kind} ${keys}: HUNG ${e.message}`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 40));
    const got = await p.evaluate(() => window.editorText().replace(/\u00a0/g, " "));
    score[kind] ||= [0, 0];
    score[kind][1]++;
    if (got === want[i].text) score[kind][0]++;
    else {
      bad++;
      console.log(
        `${kind} ${keys}: got ${JSON.stringify(got)} want ${JSON.stringify(want[i].text)}`,
      );
    }
    await p.close();
  }
  await browser.close();
}));
server.close();
for (const [k, [a, b]] of Object.entries(score)) console.log(`${k}: ${a}/${b}`);
process.exit(bad ? 1 : 0);
