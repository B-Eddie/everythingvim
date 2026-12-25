// A stand-in for Google Docs: a page at a docs.google.com address that behaves as the real one did
// when measured in December 2026 with Braille support on. The document is a model, and the hidden
// editable mirror is drawn from it:
// - Docs has its own cursor, which follows the mirror's selection only on "selectionchange", and
//   not when that comes right after another one or after Docs moved the selection itself.
// - Every row of a wrapped paragraph ends with its last character and a <br role="presentation">
//   in an uneditable span, and spaces at a paragraph's ends are non-breaking.
// - Edits show up in the mirror at once.
// It checks our logic. It can't prove that Docs itself hasn't changed.
import { launch, serve, type } from "./harness.mjs";

function standIn() {
  const ROW = 90;
  const f = document.querySelector("iframe"), d = f.contentDocument;
  d.open();
  d.write(
    "<!doctype html><body><div role=textbox contenteditable=true style='outline:0'></div>",
  );
  d.close();
  const box = d.querySelector("[role=textbox]"), sel = d.getSelection();
  let chars = [], anchor = 0, focus = 0; // chars: { ch, tag }
  const text = () => chars.map((c) => c.ch).join("");
  const make = (tag, parent, attrs = {}) => {
    const el = d.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return parent.appendChild(el);
  };
  let spots = []; // [position, node, offset] for the start of each piece
  function draw() {
    box.textContent = "";
    spots = [];
    let at = 0;
    for (const line of text().split("\n")) {
      const p = make("p", box, { dir: "ltr" });
      if (!line) {
        spots.push([at, make("span", p), 0]) && make("br", p.firstChild);
      }
      for (let n = 0; n < line.length;) {
        const rowEnd = (Math.floor(n / ROW) + 1) * ROW - 1;
        const wrap = n === rowEnd && n < line.length - 1;
        let end = n + 1;
        const tag = chars[at + n].tag;
        while (
          !wrap && end < line.length && end !== rowEnd &&
          chars[at + end].tag === tag
        ) end++;
        let piece = line.slice(n, end);
        if (n === 0) {
          piece = piece.replace(/^ +/, (x) => "\u00a0".repeat(x.length));
        }
        if (end === line.length) {
          piece = piece.replace(/ +$/, (x) => "\u00a0".repeat(x.length));
        }
        const span = make("span", tag ? make(tag, p) : p, {
          style: "white-space:pre",
        });
        if (wrap) {
          const fixed = make("span", span, { contenteditable: "false" });
          fixed.append(piece);
          make("br", fixed, { role: "presentation" });
        } else {
          span.append(piece);
          spots.push([at + n, span.firstChild, end - n]);
        }
        n = end;
      }
      at += line.length + 1;
    }
    const find = (i) => {
      const s = spots.find(([a, , len]) => a <= i && i <= a + len) || spots[0];
      return [s[1], i - s[0]];
    };
    sel.setBaseAndExtent(...find(anchor), ...find(focus));
    deaf = true;
  }
  // The position of a place in the mirror, worked out without the extension's help.
  function where(node, offset) {
    const r = d.createRange();
    r.setStart(box, 0);
    r.setEnd(node, offset);
    const ps = [...box.children];
    const p = ps.findIndex((x) => x.contains(node));
    if (p < 0) return offset ? chars.length : 0;
    const before = ps.slice(0, p).reduce(
      (n, x) => n + x.textContent.length + 1,
      0,
    );
    r.setStart(ps[p], 0);
    return before + r.toString().length;
  }
  // After it has looked at the selection or set it, Docs ignores everything until the browser's
  // own report, which it takes for an echo.
  let deaf = false;
  d.addEventListener("selectionchange", (e) => {
    const skip = deaf;
    deaf = e.isTrusted ? false : true;
    if (skip || !sel.rangeCount) return;
    anchor = where(sel.anchorNode, sel.anchorOffset);
    focus = where(sel.focusNode, sel.focusOffset);
  });
  function put(str) {
    const a = Math.min(anchor, focus), b = Math.max(anchor, focus);
    const tag = chars[a]?.tag && chars[a - 1]?.tag === chars[a].tag ? chars[a].tag : undefined;
    chars.splice(a, b - a, ...[...str].map((ch) => ({ ch, tag })));
    anchor = focus = a + str.length;
    draw();
  }
  function erase(by) {
    if (anchor === focus) {
      focus = Math.max(0, Math.min(chars.length, focus + by));
    }
    put("");
  }
  function key(code, e) {
    const t = text(),
      rowStart = () => {
        const ls = t.lastIndexOf("\n", focus - 1) + 1;
        return ls + Math.floor((focus - ls) / ROW) * ROW;
      };
    const rowEnd = () => {
      const le = (t + "\n").indexOf("\n", focus);
      return Math.min(le, rowStart() + ROW - 1);
    };
    const go = (to) => {
      focus = Math.max(0, Math.min(chars.length, to));
      if (!e.shiftKey) anchor = focus;
      draw();
    };
    if (code === 37) go(e.metaKey ? rowStart() : focus - 1);
    else if (code === 39) go(e.metaKey ? rowEnd() : focus + 1);
    else if (code === 38) go(e.metaKey ? 0 : rowStart() - 1);
    else if (code === 40) go(e.metaKey ? chars.length : rowEnd() + 1);
    else if (code === 36) go(rowStart());
    else if (code === 35) go(rowEnd());
    else if (code === 46) erase(1);
    else if (code === 8) erase(-1);
    else if (code === 13) put("\n");
    else if (code === 32) put(" ");
    else return false;
    return true;
  }
  d.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    if (key(e.keyCode, e)) e.preventDefault();
    else if (e.isTrusted && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      put(e.key);
    }
  });
  box.addEventListener("beforeinput", (e) => {
    e.preventDefault();
    if (e.inputType === "insertReplacementText") {
      put(e.dataTransfer?.getData("text/plain") ?? "");
    }
  });
  window.setDoc = (t, pos, tagged = []) => {
    chars = [...t].map((ch, i) => ({
      ch,
      tag: tagged.find(([a, b]) => a <= i && i < b)?.[2],
    }));
    anchor = focus = pos || 0;
    box.focus();
    draw();
  };
  window.getDoc = text;
  window.getTags = () => chars.map((c) => c.tag ? c.tag + c.ch : c.ch).join("");
}
const page = `<!doctype html><title>Doc - Google Docs</title><body>
<div class="docs-titlebar">Doc</div><div class="kix-appview-editor" style="height:400px;overflow:auto"><canvas></canvas></div>
<iframe class="docs-texteventtarget-iframe" style="width:600px;height:200px"></iframe>
<script>(${standIn})()</script>`;

const LONG = "lorem ipsum dolor ".repeat(20).trim();
const cases = [
  ["a b", 0, "x", " b"],
  ["one two three", 0, "dw", "two three"],
  ["one two three", 0, "2dw", "three"],
  ["one two three", 0, "wcwx<Esc>", "one x three"],
  ["one two three", 0, "d$", ""],
  ["one two three", 4, "D", "one "],
  ["one two three", 8, "db", "one three"],
  ["one\ntwo\nthree", 0, "dd", "two\nthree"],
  ["one\ntwo\nthree", 0, "jdd", "one\nthree"],
  ["one\ntwo\nthree", 0, "dj", "three"],
  ["one\ntwo\nthree", 4, "dk", "three"],
  ["one\ntwo\nthree", 4, "dG", "one"],
  ["one\ntwo\nthree", 8, "dgg", ""],
  ["one\ntwo\nthree", 0, "yyjp", "one\ntwo\none\nthree"],
  ["one two", 0, "yiwwP", "one onetwo"],
  ["say (a b) x", 5, "di(", "say () x"],
  ["say (a b) x", 5, "di)", "say () x"],
  ['say "a b" x', 5, 'ci"new<Esc>', 'say "new" x'],
  ["One a. Two b. Three", 7, "d)", "One a. Three"],
  ["One a. Two b. Three", 7, "d(", "Two b. Three"],
  ["abcdef", 2, "d|", "cdef"],
  ["ab\n  cd\nef", 0, "d+", "ef"],
  ["abc", 1, "d`z", "abc"],
  ["abc def", 0, "mawd`a", "def"],
  ["abc def", 0, "dfz", "abc def"],
  ["abc def", 0, "dt ", " def"],
  ["one\ntwo\nthree", 0, "maGd'a", ""],
  ["one two", 0, "vex", " two"],
  ["one\ntwo\nthree", 0, "Vjd", "three"],
  ["one two", 0, "verz", "zzz two"],
  ["one\ntwo\nthree", 0, "VjJ", "one two\nthree"],
  ["one\ntwo", 0, "J", "one two"],
  ["one two", 0, "ve<Esc>gvd", " two"],
  ["one two", 0, "ihey <Esc>", "hey one two"],
  ["one", 0, "A two<Esc>", "one two"],
  ["one\ntwo", 0, "onew<Esc>", "one\nnew\ntwo"],
  ["one\ntwo", 4, "Onew<Esc>", "one\nnew\ntwo"],
  ["one two three", 0, "dw.", "three"],
  ["abc", 0, "~", "Abc"],
  ["abcd", 2, "X", "acd"],
  ["f(a[1])", 1, "d%", "f"],
  ["f(a) b", 0, "f)d%", "f b"],
  ["abc def", 0, "gUiw", "ABC def"],
  ["a 9 b", 0, "<C-a>", "a 10 b"],
  ["abc", 0, "rx", "xbc"],
  ["one two one", 0, "/two<CR>x", "one wo one"],
  ["one two three", 0, "d/three<CR>", "three"],
  ["a b a b", 0, "/b<CR>nx", "a b a "],
  ["foo food foo", 0, "*x", "foo food oo"],
  ["one one", 0, ":s/one/two/g<CR>", "two two"],
  ["one one\none", 0, ":s/one/two/<CR>", "two one\none"],
  ["one one\none", 0, ":%s/one/two/g<CR>", "two two\ntwo"],
  ["ab cd", 0, ":s/\\(a\\)b/\\1x/<CR>", "ax cd"],
  ["a\nb\nab\nc", 0, ":g/a/d<CR>", "b\nc"],
  ["a1\na1\na1", 0, "Vj:s/\\d/2/<CR>", "a2\na2\na1"],
  ["c\na\nb", 0, ":sort<CR>", "a\nb\nc"],
  ["abc", 0, "Zj", "abc"],
  ["", 0, "x", ""],
  ["\nab", 0, "x", "\nab"],
  ["\nab", 0, "aq<Esc>", "q\nab"],
  ["ab\ncd", 3, "X", "ab\ncd"],
  ["ab", 0, "$x", "a"],
  ["ab", 0, "A!<Esc>x", "ab"],
  ["abc", 0, "xp", "bac"],
  ["one two", 0, "cwx<Esc>w.", "x x"],
  ["(a) (b)", 1, "ci(x<Esc>f(.", "(x) (x)"],
  ["ab\ncd", 0, "ccx<Esc>j.", "x\nx"],
  ["abc def", 0, "vwd", "ef"],
  ["abc def", 6, "vbd", "abc "],
  ["abc def", 5, "viwd", "abc "],
  ["a\nb\nc", 2, "Vkd", "c"],
  ["a b c", 4, "vFbx", "a "],
  [LONG + "\nend", 5, "onew<Esc>", LONG + "\nnew\nend"],
  [LONG + "\nend", 5, "A!<Esc>", LONG + "!\nend"],
  [LONG + "\nend", 5, "D", LONG.slice(0, 5) + "\nend"],
  [LONG + "\nend", 5, "J", LONG + " end"],
  [LONG + "\nend", 300, "Onew<Esc>", "new\n" + LONG + "\nend"],
  [LONG + "\nend", 5, "jdd", "end"], // "j" goes down a row on the screen.
  ["one\ntwo", 4, "yyp", "one\ntwo\ntwo"],
  ["one\ntwo", 4, "yypx", "one\ntwo\nwo"],
  ["one\ntwo", 4, "yyP", "one\ntwo\ntwo"],
  [LONG + "\nend", 100, "x", LONG.slice(0, 100) + LONG.slice(101) + "\nend"],
  [LONG + "\nend", 89, "x", LONG.slice(0, 89) + LONG.slice(90) + "\nend"],
  [LONG + "\nend", 90, "x", LONG.slice(0, 90) + LONG.slice(91) + "\nend"],
  [
    LONG + "\nend",
    87,
    "llix<Esc>",
    LONG.slice(0, 89) + "x" + LONG.slice(89) + "\nend",
  ],
  [LONG + "\nend", 80, "v$hd", LONG.slice(0, 80) + "\nend"],
  [LONG + "\nend", 0, "yyjp", LONG + "\n" + LONG + "\nend"],
  ["one\ntwo", 0, "GA end<Esc>ggwdw", "one\nend"],
  ["one two\nthree", 0, "Gggdw", "two\nthree"],
  ["  one ", 3, "0dw", "one "],
  ["  one two", 0, "/ two<CR>x", "  onetwo"],
  ["one two", 5, "yiwx", "one wo"],
  ["one two", 0, "~~x", "ON two"],
  ["one two", 0, "2~x", "ON two"],
  ["one\ntwo", 1, "yjx", "oe\ntwo"],
  ["one two", 5, "gUiwx", "one WO"],
  ["one two", 4, "dwx", "one"],
  ["one\ntwo", 4, "ddx", "ne"],
  ["  ab\n  cd\nef", 0, "ddx", "  d\nef"],
  ["one two", 4, "veyx", "one wo"],
  ["one two", 4, "ve~x", "one WO"],
  ["one\ntwo\nthree", 5, "Vyp", "one\ntwo\ntwo\nthree"],
  ["one two\nthree four", 0, "wD", "one \nthree four"],
];
const only = process.argv[2];
// Everything twice: at a relaxed pace, and faster than anyone types.
const jobs = [90, 0].flatMap((delay) => cases.map((c) => [...c, delay]))
  .filter((c) => !only || c[2] === only);
const total = jobs.length;
async function open(browser) {
  const p = await browser.newPage();
  await p.emulateFocusedPage(true);
  await p.setRequestInterception(true);
  p.on(
    "request",
    (r) =>
      r.url().startsWith("https://docs.google.com/document/")
        ? r.respond({ contentType: "text/html", body: page })
        : r.url().startsWith("https:")
        ? r.abort()
        : r.continue(),
  );
  await p.goto("https://docs.google.com/document/d/test/edit");
  await p.waitForFunction(() => document.documentElement.dataset.everythingvimEditReady === "true");
  await new Promise((r) => setTimeout(r, 500));
  await p.evaluate(() => window.setDoc("x", 0));
  await p.keyboard.press("Escape");
  await new Promise((r) => setTimeout(r, 60));
  return p;
}
const server = await serve({ "/": "x" });
let bad = 0;
await Promise.all(Array.from({ length: 5 }, async () => {
  const browser = await launch({ protocolTimeout: 20000 });
  let p = await open(browser);
  for (let c; (c = jobs.shift());) {
    const [text, pos, keys, want, delay] = c;
    const run = async () => {
      await p.evaluate((t, n) => window.setDoc(t, n), text, pos);
      await type(p, keys, delay);
      let got;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, i ? 25 : 80));
        if ((got = await p.evaluate(() => window.getDoc())) === want) break;
      }
      await p.keyboard.press("Escape");
      await new Promise((r) => setTimeout(r, 40));
      return got;
    };
    let got = await run();
    if (got !== want) { // Not because of what an earlier case left behind?
      await p.close();
      p = await open(browser);
      got = await run();
    }
    if (got !== want) {
      bad++;
      const short = (t) => JSON.stringify(t.replace(LONG, "<LONG>"));
      console.log(
        `${keys} @${pos} in ${short(text)}: got ${short(got)} want ${short(want)}`,
      );
    }
  }
  if (!jobs.formatDone && (jobs.formatDone = true) && !only) {
    const p = await open(browser);
    // Formatting that an edit elsewhere must not disturb.
    await p.evaluate(() => window.setDoc("one bold link\none", 0, [[4, 8, "b"], [9, 13, "a"]]));
    await type(p, ":%s/one/1/<CR>", 90);
    await new Promise((r) => setTimeout(r, 600));
    const kept = await p.evaluate(() => window.getTags());
    if (kept !== "1 bbboblbd alaianak\n1") {
      bad++;
      console.log("formatting lost by :s : " + kept);
    }
  }
  await browser.close();
}));
server.close();
console.log(`${total - bad}/${total} Docs tests pass`);
process.exit(bad ? 1 : 0);
