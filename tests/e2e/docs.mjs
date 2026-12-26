// A stand-in for Google Docs: a page at a docs.google.com address that behaves as the real one did
// when measured in December 2026 with Braille support on. The document is a model, and the hidden
// editable mirror is drawn from it:
// - Docs has its own cursor, which follows the mirror's selection only on "selectionchange", and
//   not when that comes right after another one or after Docs moved the selection itself.
// - Every row of a wrapped paragraph ends with its last character and a <br role="presentation">
//   in an uneditable span, and spaces at a paragraph's ends are non-breaking.
// - Edits show up in the mirror at once.
// - After an edit only the paragraphs around the cursor are there: as few as one on each side. More
//   are added a moment after the cursor gets to the edge, which also puts the selection back where
//   Docs has it. What is selected is always there.
//   Sometimes that happens again some time after the edit.
// - It ignores a selection that starts too far from its cursor to be on the screen.
// - Now and then Docs misses a move of the selection. Here that is every 29th (or every
//   MISSth), not one in several hundred.
// - With Braille support off there is no text in the mirror: two zero-width characters, or a lone
//   space after a click, and nothing until the cursor moves. It is also missing for a second or
//   two while the page loads. An empty document has an empty mirror.
// It checks our logic. It can't prove that Docs itself hasn't changed.
import { launch, serve, type } from "./harness.mjs";

function standIn(MISS) {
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
  let from = 0, to = 0; // The lines that are in the mirror.
  let hidden = null; // What the mirror holds instead of the text.
  function draw(edited) {
    if (hidden !== null || !chars.length) {
      box.innerHTML = hidden ?? "";
      sel.collapse(box, 0);
      spots = [[0, box, 0]];
      deaf = true;
      return;
    }
    const all = text().split("\n");
    const lineOf = (i) => text().slice(0, i).split("\n").length - 1;
    const near = Math.min(lineOf(anchor), lineOf(focus)) - (edited ? 1 : 9);
    const far = Math.max(lineOf(anchor), lineOf(focus)) + (edited ? 2 : 15);
    from = Math.max(0, edited ? near : Math.min(from, near));
    to = Math.min(all.length, edited ? far : Math.max(to, far));
    box.textContent = "";
    spots = [];
    let at = all.slice(0, from).reduce((n, l) => n + l.length + 1, 0);
    for (const line of all.slice(from, to)) {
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
    const start = text().split("\n").slice(0, from).reduce(
      (n, l) => n + l.length + 1,
      0,
    );
    if (p < 0) return offset ? chars.length : start;
    const before = start + ps.slice(0, p).reduce(
      (n, x) => n + x.textContent.length + 1,
      0,
    );
    r.setStart(ps[p], 0);
    return before + r.toString().length;
  }
  // After it has looked at the selection or set it, Docs ignores everything until the browser's
  // own report, which it takes for an echo.
  let deaf = false, edge = 0, reports = 0, goal = null;
  d.addEventListener("selectionchange", (e) => {
    const skip = deaf || (e.isTrusted && ++reports % MISS === 0);
    deaf = e.isTrusted ? false : true;
    // Sometimes only one end of a selection gets through.
    if (skip && !sel.isCollapsed && reports % (2 * MISS) === 0) {
      anchor = where(sel.anchorNode, sel.anchorOffset);
    }
    if (skip || !sel.rangeCount) return;
    const was = [anchor, focus].join();
    const line = (i) => text().slice(0, i).split("\n").length - 1;
    const start = where(sel.anchorNode, sel.anchorOffset);
    if (!sel.isCollapsed && Math.abs(line(start) - line(focus)) > 30) return;
    anchor = start;
    focus = where(sel.focusNode, sel.focusOffset);
    if (was !== [anchor, focus].join()) goal = null;
    const [a, b] = [anchor, focus].map(line);
    const last = text().split("\n").length;
    if (
      (Math.min(a, b) <= from && from) ||
      (Math.max(a, b) >= to - 1 && to < last)
    ) {
      setTimeout(() => draw(), 4 + 8 * (edge++ % 3));
    }
  });
  // Edits that follow each other quickly are undone together.
  const undone = [], redone = [];
  let edited = 0, edits = 0, again;
  for (const [name, from, to] of [["Undo", undone, redone], ["Redo", redone, undone]]) {
    const button = document.body.appendChild(document.createElement("button"));
    button.ariaLabel = name;
    button.addEventListener("click", () => {
      if (!from.length) return;
      to.push(chars);
      chars = from.pop();
      edited = 0;
      anchor = focus = Math.min(focus, chars.length);
      draw(true);
    });
  }
  function put(str) {
    const a = Math.min(anchor, focus), b = Math.max(anchor, focus);
    if (text().slice(a, b) === str) { // The mirror stays, but the selection is Docs' again.
      const find = (i) => {
        const s = spots.find(([at, , len]) => at <= i && i <= at + len) ||
          spots[0];
        return [s[1], i - s[0]];
      };
      sel.setBaseAndExtent(...find(anchor), ...find(focus));
      return;
    }
    const tag = chars[a]?.tag && chars[a - 1]?.tag === chars[a].tag ? chars[a].tag : undefined;
    if (Date.now() - edited > 1000) undone.push([...chars]);
    edited = Date.now();
    redone.length = 0;
    chars.splice(a, b - a, ...[...str].map((ch) => ({ ch, tag })));
    anchor = focus = a + str.length;
    draw(true);
    // Sometimes Docs draws it again a little later.
    clearTimeout(again);
    if (++edits % 3 === 0) again = setTimeout(() => draw(true), 30);
  }
  function erase(by) {
    if (anchor === focus) {
      focus = Math.max(0, Math.min(chars.length, focus + by));
    }
    put("");
  }
  function key(code, e) {
    if (hidden === "" && chars.length) hidden = "\u200b\u200b";
    let i;
    if (code !== 38 && code !== 40) goal = null;
    const t = text(),
      rowStart = () => {
        const ls = t.lastIndexOf("\n", focus - 1) + 1;
        return ls + Math.floor((focus - ls) / ROW) * ROW;
      };
    const rowEnd = () => {
      const le = (t + "\n").indexOf("\n", focus);
      return Math.min(le, rowStart() + ROW - 1);
    };
    // The row above or below, at the place nearest to right above or below the cursor. Letters
    // aren't equally wide.
    const row = (by) => {
      const width = (i) => /[il]/.test(t[i]) ? 3 : t[i] === "w" ? 9 : 6, was = focus;
      if (goal === null) { for (goal = 0, i = rowStart(); i < focus; i++) goal += width(i); }
      const edge = by < 0 ? rowStart() - 1 : rowEnd() + 1;
      if (edge < 0) return 0;
      if (edge > chars.length) return chars.length;
      focus = edge;
      let to = rowStart();
      for (let x = 0; to < rowEnd() && x + width(to) / 2 < goal; to++) x += width(to);
      focus = was;
      return to;
    };
    const go = (to) => {
      focus = Math.max(0, Math.min(chars.length, to));
      if (!e.shiftKey) anchor = focus;
      draw();
    };
    if ((code === 37 || code === 39) && anchor !== focus && !e.shiftKey) {
      go((code === 37 ? Math.min : Math.max)(anchor, focus));
    } else if (code === 37) go(e.metaKey ? rowStart() : focus - 1);
    else if (code === 39) go(e.metaKey ? rowEnd() : focus + 1);
    else if (code === 38) go(e.metaKey ? 0 : row(-1));
    else if (code === 40) go(e.metaKey ? chars.length : row(1));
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
    undone.length = redone.length = edited = 0;
    box.focus();
    draw(true);
  };
  window.setHidden = (html) => {
    hidden = html;
    draw(true);
  };
  window.getDoc = text;
  window.getTags = () => chars.map((c) => c.tag ? c.tag + c.ch : c.ch).join("");
}
const page = `<!doctype html><title>Doc - Google Docs</title><body>
<div class="docs-titlebar">Doc</div><div class="kix-appview-editor" style="height:400px;overflow:auto"><canvas></canvas></div>
<iframe class="docs-texteventtarget-iframe" style="width:600px;height:200px"></iframe>
<script>(${standIn})(${process.env.MISS || 29})</script>`;

const LONG = "lorem ipsum dolor ".repeat(20).trim();
const many = (n, f = (i) => `line ${i} of it`) => Array.from({ length: n }, (_, i) => f(i));
const M = many(120),
  edit = (f) => {
    const lines = [...M];
    f(lines);
    return lines.join("\n");
  };
const at = (line, col = 0) => M.slice(0, line).join("\n").length + (line ? 1 : 0) + col;
// In a long document.
const long = [
  [60, "GA!<Esc>", (l) => l[119] += "!"],
  [
    60,
    "x:%s/line/LINE/<CR>",
    (l) => l.forEach((x, i) => i === 60 ? l[i] = x.slice(1) : l[i] = x.replace("line", "LINE")),
  ],
  [60, ":%s/of/OF/<CR>", (l) => l.forEach((x, i) => l[i] = x.replace("of", "OF"))],
  [60, ":%s/of/OF AND/<CR>", (l) => l.forEach((x, i) => l[i] = x.replace("of", "OF AND"))],
  [0, ":$s/of/OF/<CR>", (l) => l[119] = "line 119 OF it"],
  [0, "x:$s/of/OF/<CR>", (l) => (l[0] = l[0].slice(1), l[119] = "line 119 OF it")],
  [0, "vjj<Esc>Gxgvd", (l) => (l[119] = l[119].slice(1), l.splice(0, 3, l[2].slice(1)))],
  [60, "V50jd", (l) => l.splice(60, 51)],
  [60, "v50jd", (l) => l.splice(60, 51, l[110].slice(1))],
  [60, "v50kd", (l) => l.splice(10, 51, l[60].slice(1))],
  [60, "VGoggd", (l) => l.splice(0, 120, "")],
  [60, "ggx", (l) => l[0] = l[0].slice(1)],
  [60, "xggx", (l) => (l[0] = l[0].slice(1), l[60] = l[60].slice(1))],
  [60, "xGx", (l) => (l[119] = l[119].slice(1), l[60] = l[60].slice(1))],
  [60, "30Gdd", (l) => l.splice(29, 1)],
  [60, "dG", (l) => l.splice(60)],
  [60, "dgg", (l) => l.splice(0, 61)],
  [60, "xdG", (l) => l.splice(60)],
  [60, "40dd", (l) => l.splice(60, 40)],
  [60, "maggx'ax", (l) => (l[0] = l[0].slice(1), l[60] = l[60].slice(1))],
  [60, "ma5Gdd'ax", (l) => (l[60] = l[60].slice(1), l.splice(4, 1))],
  [60, "/line 3 <CR>x", (l) => l[3] = l[3].slice(1)],
  [60, "x/line 3 <CR>x", (l) => (l[3] = l[3].slice(1), l[60] = l[60].slice(1))],
  [
    60,
    "x/line 1<CR>nx",
    (l) => (l[101] = l[101].slice(1), l[60] = l[60].slice(1)),
  ],
  [60, "vggd", (l) => l.splice(0, 61, l[60].slice(1))],
  [60, "VGd", (l) => l.splice(60)],
  [
    60,
    ":%s/of/OF/<CR>",
    (l) => l.forEach((x, i) => l[i] = x.replace("of", "OF")),
  ],
  [
    60,
    ":g/0 of/d<CR>",
    (l) => l.splice(0, 120, ...M.filter((x) => !/0 of/.test(x))),
  ],
  [60, "yyGp", (l) => l.push(l[60])],
  [60, "ddggP", (l) => l.unshift(...l.splice(60, 1))],
  [60, "x~rZ", (l) => l[60] = "IZe 60 of it"],
  [60, "xgUiwx", (l) => l[60] = "NE 60 of it"],
  [
    60,
    "x3J",
    (l) => l.splice(60, 3, "ine 60 of it line 61 of it line 62 of it"),
  ],
  [60, "w<C-a>x", (l) => l[60] = "line 6 of it"],
  [60, "onew<Esc>x", (l) => l.splice(61, 0, "ne")],
  [60, "xddx", (l) => l.splice(60, 2, "ine 61 of it")],
  [
    60,
    "yyppggdd'ax".replace("'a", "62G"),
    (
      l,
    ) => (l.splice(61, 0, "line 60 of it", "line 60 of it"),
      l.splice(0, 1),
      l[61] = "ine 60 of it"),
  ],
  [60, "xjjjj3dd", (l) => (l[60] = "ine 60 of it", l.splice(64, 3))],
  [60, "xd3jx", (l) => l.splice(60, 5, "ine 64 of it")],
  [60, "x5jyyggp", (l) => (l[60] = "ine 60 of it", l.splice(1, 0, l[65]))],
  [
    60,
    "maobc<Esc>gg'ax",
    (l) => (l[60] = "ine 60 of it", l.splice(61, 0, "bc")),
  ],
  [
    60,
    "xggGx``x",
    (
      l,
    ) => (l[60] = "ine 60 of it", l[0] = "ine 0 of it", l[119] = "ine 119 of it"),
  ],
  [60, "xvjjdx", (l) => l.splice(60, 3, "ne 62 of it")],
  [60, "ve<Esc>xggGgvd", (l) => l[60] = l[60].slice(4)],
  [60, "yypx", (l) => l.splice(61, 0, "ine 60 of it")],
].map(([line, keys, change]) => [M.join("\n"), at(line), keys, edit(change)]);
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
  ...[1, 2, 3, 5].flatMap((n) =>
    ["p", "P"].map((p) => [LONG + "\nend", 0, `yy${n}${p}`, (LONG + "\n").repeat(n + 1) + "end"])
  ),
  ["ab\nab\nab\nab\nend", 4, "yy3px", "ab\nab\nb\n" + "ab\n".repeat(4) + "end"],
  ["one\ntwo", 0, "GA end<Esc>ggwdw", "one\nend"],
  ["one two\nthree", 0, "Gggdw", "two\nthree"],
  ["  one ", 3, "0dw", "one "],
  ["  one two", 0, "/ two<CR>x", "  onetwo"],
  ["abc\nabc\nabc", 0, "vjd", "bc\nabc"],
  ["abc\nabc\nabc", 0, "vjjd", "bc"],
  ["abcd\nefgh\nijkl", 1, "vjd", "agh\nijkl"],
  ["wood\nillo\nabcd", 0, "vjd", "llo\nabcd"],
  ["wabc\nwill\nabcd", 1, "vjd", "wll\nabcd"],
  ["will\nwabc\nabcd", 3, "vjd", "wilc\nabcd"],
  ["abcd\nefgh\nijkl", 5, "vkd", "fgh\nijkl"],
  ["abcd\nefgh\nabcd", 7, "vjkkd", "abh\nabcd"],
  ["abcd\nefgh\nabcd", 12, "vkkjd", "abcd\nefd"],
  ["abcdef\na\nabcdef", 4, "vjjd", "abcdf"],
  ["abcdef\na\nabcdef", 4, "v2jkd", "abcd\nabcdef"],
  ["abcd\n\nabcd", 1, "vjd", "aabcd"],
  ["abcd\nefgh", 1, "vjy$p", "abcdbcd\nef\nefgh"],
  ["abcd\nefgh\nabcd\nefgh", 1, "vj<Esc>0kvjd", "fgh\nabcd\nefgh"],
  [LONG + "\nend", 5, "vjd", LONG.slice(0, 5) + LONG.slice(96) + "\nend"],
  ["one\ntwo\nthree", 0, "Gx``x", "ne\ntwo\nhree"],
  ["  one\ntwo\nthree", 0, "Gx''x", "  ne\ntwo\nhree"],
  ["one two", 0, "ve<Esc>x", "on two"],
  ["one two one two", 0, ":%s/two/2/g<CR><Esc>x", "ne 2 one 2"],
  ["b\na\nc", 0, ":sort<CR><Esc>jjx", "a\nb\n"],
  ["a b a b a b", 0, ":s/a/x/g<CR><Esc>$x", "x b x b x "],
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
const part = process.env.PART;
// Everything twice: at a relaxed pace, and faster than anyone types.
const jobs = [90, 0].flatMap((delay) => [...cases, ...long].map((c) => [...c, delay]))
  .filter((c) =>
    (!only || c[2] === only) &&
    part !== "hidden" && (!part || (part === "long") === (c[0].length > 1000))
  );
const total = jobs.length;
async function open(browser, text = "x", hidden = null) {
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
  if (hidden === null && text) await new Promise((r) => setTimeout(r, 500));
  await p.evaluate(
    (t, h) => (window.setHidden(h), window.setDoc(t, 0)),
    text,
    hidden,
  );
  await p.keyboard.press("Escape");
  await new Promise((r) => setTimeout(r, 60));
  return p;
}
const server = await serve({ "/": "x" });
let bad = 0;
// A document that can't be read must not be changed by a command.
async function withoutText(browser) {
  const text = "alpha beta gamma\nsecond line\nthird";
  const zero = "\u200b\u200b", space = "<span>\u00a0</span>";
  const check = (name, got, want) => {
    if (got === want) return;
    bad++;
    console.log(
      `${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`,
    );
  };
  const state = (p) =>
    p.evaluate(() => {
      const box = document.querySelector("iframe").contentDocument.body;
      return [
        box.dataset.everythingvimMode,
        /Braille/.test(document.documentElement.innerText),
      ]
        .join();
    });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.all([zero, space].map(async (hidden) => {
    const name = hidden === zero ? "Braille support off" : "Braille support off, after a click";
    const p = await open(browser, text, hidden);
    await wait(3200);
    check(name, await state(p), "insert,true");
    for (
      const keys of ["<Esc>x", "<Esc>dd", "<Esc>dw.", "<Esc>:%s/a/b/g<CR>"]
    ) {
      await p.evaluate((t) => window.setDoc(t, 6), text);
      await type(p, "<Esc>", 0);
      await wait(100);
      check(`${name}, ${keys}`, await state(p), "insert,true");
      // They are typed, like in any document without the extension.
      const typed = keys.replace("<Esc>", "").replace("<CR>", "\n");
      await type(p, keys.replace("<Esc>", ""), 0);
      await wait(100);
      check(
        `${name}, ${keys}`,
        await p.evaluate(() => window.getDoc()),
        text.slice(0, 6) + typed + text.slice(6),
      );
    }
    // Turned on, without a reload.
    await p.evaluate(
      (t) => (window.setHidden(null), window.setDoc(t, 6)),
      text,
    );
    await type(p, "<Esc>dw", 0);
    await wait(400);
    check(
      `${name}, then on`,
      await p.evaluate(() => window.getDoc()),
      text.replace(" ", ""),
    );
    await p.close();
  }));
  await Promise.all(["", zero].map(async (hidden) => {
    const p = await open(browser, text, hidden);
    await type(p, "dwx", 0);
    await wait(700);
    await p.evaluate(() => window.setHidden(null));
    await wait(900);
    check(
      "keys while the text loads",
      await p.evaluate(() => window.getDoc()),
      text.replace("alpha b", ""),
    );
    await p.close();
  }));
  // A new document, and one that looks new because its cursor hasn't moved yet.
  const some = "xddD.J~dGdgg";
  for (
    const [doc, keys, want] of [["", "ihello<Esc>x", "hell"], [
      text,
      some,
      some + text,
    ]]
  ) {
    const p = await open(browser, doc, doc ? "" : null);
    await wait(3200);
    await type(p, keys, 30);
    await wait(500);
    check(
      `empty mirror, ${keys}`,
      await p.evaluate(() => window.getDoc()),
      want,
    );
    await p.close();
  }
  // Emptying a document and going on, right after it opened.
  const three = "one\ntwo\nthree";
  const flows = [
    ["dGione two<Esc>0dw", "two"],
    ["ggVGdione two<CR>three<Esc>Vkd", ""],
    ["dGiab<Esc>0$x", "a"],
    ["dGP", three + "\n"],
    ["ggdGiab<CR>cd<CR>ef<Esc>ggVjd", "ef"],
    ["dGxx~Ddwione two<Esc>dbx", "one "],
  ];
  await Promise.all(flows.map(async ([keys, want]) => {
    const p = await open(browser, three);
    await type(p, keys, 30);
    await wait(500);
    check(`emptied, ${keys}`, await p.evaluate(() => window.getDoc()), want);
    await p.close();
  }));
}
await Promise.all(Array.from({ length: 5 }, async () => {
  const browser = await launch({ protocolTimeout: 20000 });
  let p = await open(browser);
  for (let c; (c = jobs.shift());) {
    const [text, pos, keys, want, delay] = c;
    const run = async () => {
      await p.evaluate((t, n) => window.setDoc(t, n), text, pos);
      await type(p, keys, delay);
      let got;
      for (let i = 0, still = 0, was; still < 60; i++) {
        await new Promise((r) => setTimeout(r, i ? 25 : 80));
        if ((got = await p.evaluate(() => window.getDoc())) === want) break;
        still = got === was ? still + 1 : 0;
        was = got;
      }
      await p.keyboard.press("Escape");
      await new Promise((r) => setTimeout(r, 40));
      return got;
    };
    let got = await run();
    if (got !== want) { // Not because of what an earlier case left behind?
      const first = got;
      await p.close();
      p = await open(browser);
      got = await run();
      if (got === want) {
        const [a, b] = [first, want].map((t) => t.split("\n"));
        const i = a.findIndex((x, n) => x !== b[n]);
        console.log(
          `${keys} @${pos}: passed on its second try. First: ${a.length} lines for ${b.length},`,
          `line ${i} "${a[i]?.slice(0, 40)}" for "${b[i]?.slice(0, 40)}"`,
        );
      }
    }
    if (got !== want) {
      bad++;
      const short = (t) => {
        t = t.replace(LONG, "<LONG>");
        if (t.length < 300) return JSON.stringify(t);
        const l = t.split("\n"),
          odd = l.filter((x, i) => x !== M[i] && !M.includes(x));
        return `<${l.length} lines, ${l[0]}..${l.at(-1)}, new ones: ${odd.slice(0, 4)}>`;
      };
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
  if (
    !jobs.hiddenDone && (jobs.hiddenDone = true) && !only && part !== "long"
  ) await withoutText(browser);
  await browser.close();
}));
server.close();
console.log(`${total - bad}/${total} Docs tests pass`);
process.exit(bad ? 1 : 0);
