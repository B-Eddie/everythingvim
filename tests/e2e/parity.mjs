// Vim parity: same text, same caret, same keys -> same text and caret as real Vim.
import { launch, openPage, serve, type } from "./harness.mjs";
import { runVim } from "./vim_oracle.mjs";
import { cases as fixed } from "./parity_cases.mjs";

const html = "<!doctype html><meta charset=utf-8><body><div id=host></div>";

const read = () => {
  const el = document.getElementById("e");
  if (el.value != null) return { text: el.value, pos: el.selectionStart };
  // Each line is a <div>; the browser may add or merge them while editing.
  const lines = [...el.childNodes].map((n) => n.textContent.replaceAll("\u00a0", " "));
  const s = getSelection();
  let pos = 0;
  for (const n of el.childNodes) {
    if (n === s.focusNode || n.contains(s.focusNode)) {
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(s.focusNode, s.focusOffset);
      return { text: lines.join("\n"), pos: pos + r.toString().length };
    }
    pos += n.textContent.length + 1;
  }
  return { text: lines.join("\n"), pos: el === s.focusNode && s.focusOffset === 0 ? 0 : -1 };
};

export async function runCases(browser, url, kind, cases) {
  const page = await openPage(browser, url + "/blank");
  const out = [];
  for (const c of cases) {
    await page.evaluate(
      (kind, text) => {
        const host = document.getElementById("host");
        host.replaceChildren();
        const el = document.createElement(kind === "textarea" ? "textarea" : "div");
        el.id = "e";
        if (kind === "textarea") {
          el.rows = 20;
          el.cols = 100;
          el.value = text;
        } else {
          el.contentEditable = "true";
          el.style.whiteSpace = "pre-wrap";
          for (const line of text.split("\n")) {
            const d = document.createElement("div");
            d.append(line === "" ? document.createElement("br") : line);
            el.append(d);
          }
        }
        host.append(el);
        el.focus();
      },
      kind,
      c.text,
    );
    await page.keyboard.press("Escape");
    await page.evaluate((pos) => {
      const el = document.getElementById("e");
      if (el.value != null) return el.setSelectionRange(pos, pos);
      for (const d of el.childNodes) {
        const n = d.textContent.length;
        if (pos <= n) {
          getSelection().collapse(n ? d.firstChild : d, n ? pos : 0);
          return;
        }
        pos -= n + 1;
      }
    }, c.pos);
    for (const part of c.parts || [c.keys]) {
      await type(page, part);
      // Esc in normal mode leaves the field by design; Vim has no equivalent.
      if (c.parts && part.endsWith("<Esc>")) {
        await page.evaluate(() =>
          new Promise((r) => setTimeout(() => r(document.getElementById("e").focus()), 1))
        );
      }
    }
    out.push(await page.evaluate(read));
  }
  await page.close();
  return out;
}

export async function parity(cases, kinds = ["textarea"], workers = 4) {
  // Vim measures characters; the textarea measures UTF-16 units. Cases stay inside the BMP.
  const want = runVim(cases);
  if (!want) return null;
  const server = await serve({ "/blank": html });
  const failures = [];
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const browser = await launch();
    for (const kind of kinds) {
      const idx = cases.map((_, i) => i).filter((i) => i % workers === w);
      const got = await runCases(browser, server.url, kind, idx.map((i) => cases[i]));
      idx.forEach((i, k) => {
        const g = got[k], v = want[i];
        if (g.text !== v.text || g.pos !== v.pos) {
          failures.push({ i, kind, ...cases[i], got: g, want: v });
        }
      });
    }
    await browser.close();
  }));
  server.close();
  return failures.sort((a, b) => a.i - b.i);
}

if (process.argv[1].endsWith("parity.mjs")) {
  const kinds = process.argv[2] ? [process.argv[2]] : ["textarea"];
  const failures = await parity(fixed, kinds);
  const j = JSON.stringify;
  for (const f of failures) {
    const t = f.got.text !== f.want.text;
    console.log(
      `${f.kind} ${j(f.keys)} @${f.pos} in ${j(f.text.slice(0, 24))}: ` +
        (t
          ? `TEXT got ${j(f.got.text.slice(0, 70))} want ${j(f.want.text.slice(0, 70))}`
          : `pos got ${f.got.pos} want ${f.want.pos}`),
    );
  }
  console.log(
    `${fixed.length * kinds.length - failures.length}/${fixed.length * kinds.length} match Vim`,
  );
  process.exit(failures.length ? 1 : 0);
}
