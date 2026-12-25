// A stand-in for Google Docs: a page at a docs.google.com address with the same hidden, editable
// mirror of the text (what Docs provides when Braille support is on) that answers the same keys.
// It checks our logic. It can't prove that Docs itself hasn't changed.
import { launch, serve, type } from "./harness.mjs";

const page = `<!doctype html><title>Doc - Google Docs</title><body>
<div class="docs-titlebar">Doc</div><div class="kix-appview-editor" style="height:400px;overflow:auto"><canvas></canvas></div>
<iframe class="docs-texteventtarget-iframe" style="width:600px;height:200px"></iframe>
<script>
const f = document.querySelector("iframe"), d = f.contentDocument;
d.open(); d.write("<!doctype html><body><div role=textbox contenteditable=true class=kix-page-paginated style='white-space:pre-wrap;outline:0'></div>"); d.close();
const box = d.querySelector("[role=textbox]");
window.setDoc = (text, pos) => {
  box.innerHTML = "";
  for (const line of text.split("\\n")) { const p = d.createElement("p"); p.style.margin = 0; if (line) p.textContent = line; else p.append(d.createElement("br")); box.append(p); }
  box.focus();
  let node = box.firstChild, n = pos || 0;
  while (n > (node.textContent.length)) { n -= node.textContent.length + 1; node = node.nextSibling; }
  d.getSelection().collapse(node.firstChild, n);
};
window.setHTML = (h) => { box.innerHTML = h; box.focus(); d.getSelection().collapse(box.querySelector("p").firstChild, 0); };
window.getHTML = () => box.innerHTML;
window.getDoc = () => [...box.children].map((p) => p.innerText.replace(/\\n$/, "")).join("\\n");
const go = { 37: ["backward", "character"], 39: ["forward", "character"], 38: ["backward", "line"], 40: ["forward", "line"], 36: ["backward", "lineboundary"], 35: ["forward", "lineboundary"] };
d.addEventListener("keydown", (e) => {
  if (e.isTrusted) return;
  const s = d.getSelection(), act = e.shiftKey ? "extend" : "move";
  const g = go[e.keyCode];
  if (g) {
    if (e.metaKey) s.modify(act, g[0], g[1] === "character" ? "lineboundary" : "documentboundary");
    else if (e.ctrlKey || e.altKey) s.modify(act, g[0], g[1] === "line" ? "paragraph" : g[1] === "lineboundary" ? "documentboundary" : "word");
    else s.modify(act, g[0], g[1]);
  } else if (e.keyCode === 46) d.execCommand(s.isCollapsed ? "forwardDelete" : "delete");
  else if (e.keyCode === 8) d.execCommand("delete");
  else if (e.keyCode === 32) d.execCommand("insertText", false, " ");
  else if (e.keyCode === 13) d.execCommand("insertParagraph");
  e.preventDefault();
});
box.addEventListener("beforeinput", (e) => {
  if (e.isTrusted || e.inputType !== "insertReplacementText") return;
  e.preventDefault();
  if (e.data) for (const part of e.data.split(/(\\n)/)) part === "\\n" ? d.execCommand("insertParagraph") : part && d.execCommand("insertText", false, part); else d.execCommand("delete");
});
</script>`;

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
];
// Formatting that an edit elsewhere must not disturb.
const rich = "<p>one <b>bold</b> <a href='https://example.com'>link</a></p><p>one</p>";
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
  for (let c; (c = jobs.shift());) {
    const [text, pos, keys, want, delay] = c;
    const p = await open(browser);
    await p.evaluate((t, n) => window.setDoc(t, n), text, pos);
    await type(p, keys, delay);
    await new Promise((r) => setTimeout(r, 250));
    const got = await p.evaluate(() => window.getDoc());
    if (got !== want) {
      bad++;
      console.log(
        `${keys} @${pos} in ${JSON.stringify(text)}: got ${JSON.stringify(got)} want ${
          JSON.stringify(want)
        }`,
      );
    }
    await p.close();
  }
  if (!jobs.formatDone && (jobs.formatDone = true) && !only) {
    const p = await open(browser);
    await p.evaluate((h) => window.setHTML(h), rich);
    await type(p, ":%s/one/1/<CR>", 90);
    await new Promise((r) => setTimeout(r, 600));
    const kept = await p.evaluate(() => window.getHTML());
    if (!/1 <b>bold<\/b> <a [^>]*>link<\/a><\/p><p[^>]*>1/.test(kept)) {
      bad++;
      console.log("formatting lost by :s : " + kept);
    }
  }
  await browser.close();
}));
server.close();
console.log(`${total - bad}/${total} Docs tests pass`);
process.exit(bad ? 1 : 0);
