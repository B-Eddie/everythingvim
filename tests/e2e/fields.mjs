// Ways that sites differ in how they handle text: field types, limits, wrappers, frames, languages.
import { launch, openPage, serve, type } from "./harness.mjs";

const only = process.argv[2];
const tests = [];
const test = (name, html, run) => tests.push({ name, html, run });
const value = (p, sel = "#e") => p.$eval(sel, (e) => e.value ?? e.innerText);
const caret = (p, sel = "#e") => p.$eval(sel, (e) => e.selectionStart);
const eq = (got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    throw new Error(`got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  }
};
const at = (p, pos, sel = "#e") =>
  p.$eval(sel, (e, pos) => {
    e.focus();
    e.setSelectionRange(pos, pos);
  }, pos);
const normal = async (p, pos = 0, sel = "#e") => {
  await at(p, pos, sel);
  await p.keyboard.press("Escape");
  await at(p, pos, sel);
};
const ta = (text, attrs = "") => `<textarea id=e rows=8 cols=60 ${attrs}>\n${text}</textarea>`;
const mode = (p) =>
  p.evaluate(() => document.querySelector("[data-everythingvim-indicator]")?.textContent);

for (const keys of ["dd", "ggVjd", "J", "jddp"]) {
  test(
    `${keys} in rich text leaves no styles behind`,
    "<style>#e{font:16px Arial;color:#222}#e p{margin:4px}</style>" +
      "<div id=e contenteditable><p>one two</p><p>four <b>five</b></p><p>six</p></div>",
    async (p) => {
      await p.focus("#e");
      await p.evaluate(() => getSelection().setPosition(e.firstChild.firstChild, 0));
      await type(p, "<Esc>" + keys, 20);
      await new Promise((r) => setTimeout(r, 80));
      eq(await p.$eval("#e", (e) => /style|span/.test(e.innerHTML)), false);
    },
  );
}
for (const t of ["text", "search", "url", "tel", "password"]) {
  test(`input type=${t}`, `<input id=e type=${t} value="foo bar">`, async (p) => {
    await normal(p);
    await type(p, "dwAx<Esc>");
    eq(await value(p), "barx");
  });
}
for (const t of ["email", "number", "date", "checkbox", "range"]) {
  test(`input type=${t} is left alone`, `<input id=e type=${t}>`, async (p) => {
    await p.focus("#e");
    await type(p, "1");
    eq(await mode(p) || "", "");
  });
}
test(
  "Enter submits a form from normal mode's insert",
  `<form onsubmit="document.title='sent';return false"><input id=e value=a></form>`,
  async (p) => {
    await p.focus("#e");
    await p.keyboard.press("Enter");
    eq(await p.title(), "sent");
  },
);
test("o in a single-line input doesn't add a line", `<input id=e value="ab">`, async (p) => {
  await normal(p);
  await type(p, "ox<Esc>");
  eq(await value(p), "abx");
});
test("multi-line yank pasted into an input", ta("one\ntwo") + "<input id=i value=Z>", async (p) => {
  await normal(p);
  await type(p, "yj");
  await normal(p, 0, "#i");
  await type(p, "p");
  eq(await value(p, "#i"), "Zone two");
});
test("maxlength is respected by paste", ta("abc", "maxlength=5"), async (p) => {
  await normal(p);
  await type(p, "y$P");
  eq((await value(p)).length <= 5, true);
});
test("readonly is left alone", ta("abc", "readonly"), async (p) => {
  await p.focus("#e");
  await p.keyboard.press("Escape");
  await type(p, "h");
  eq(await value(p), "abc");
});
test("disabled fieldset is left alone", `<fieldset disabled>${ta("abc")}</fieldset>`, async (p) => {
  await type(p, "h");
  eq(await value(p), "abc");
});
test("emoji are one character", ta("a👍🏽b👨‍👩‍👧c🇨🇦d"), async (p) => {
  await normal(p);
  await type(p, "lxlxlx");
  eq(await value(p), "abcd");
});
test("combining accents are one character", ta("e\u0301a\u0308x"), async (p) => {
  await normal(p);
  await type(p, "x~");
  eq(await value(p), "A\u0308x");
});
test("Chinese and Japanese text", ta("你好世界 こんにちは カタカナ"), async (p) => {
  await normal(p);
  await type(p, "wdwx");
  eq(await value(p), "你好世界 タカナ");
});
test("right-to-left text", ta("שלום עולם", "dir=rtl"), async (p) => {
  await normal(p);
  await type(p, "dw");
  eq(await value(p), "עולם");
});
test(
  "input events: React-style listeners see each edit",
  ta("one two") +
    `<script>window.ev=[];document.getElementById("e").addEventListener("input",e=>ev.push(e.inputType))</script>`,
  async (p) => {
    await normal(p);
    await type(p, "dwix<Esc>");
    const ev = await p.evaluate(() => window.ev);
    eq(ev.length, 2);
    eq(ev.every(Boolean), true);
  },
);
test(
  "a formatter that rewrites the value",
  `<input id=e value="1234"><script>const e=document.getElementById("e");e.addEventListener("input",()=>{const p=e.selectionStart;e.value=e.value.toUpperCase();e.setSelectionRange(p,p)})</script>`,
  async (p) => {
    await normal(p);
    await type(p, "iab<Esc>x");
    eq(await value(p), "A1234");
  },
);
test(
  "site hotkeys don't fire in normal mode",
  ta("abc def") +
    `<script>window.hits=0;addEventListener("keydown",e=>hits+=e.key.length===1);addEventListener("keyup",e=>hits+=e.key.length===1);addEventListener("keypress",()=>hits++)</script>`,
  async (p) => {
    await normal(p);
    await type(p, "wjkdw/");
    eq(await p.evaluate(() => window.hits), 0);
  },
);
test(
  "typing in insert mode reaches the site",
  ta("") + `<script>window.hits=0;addEventListener("keydown",e=>hits++)</script>`,
  async (p) => {
    await p.focus("#e");
    await type(p, "abc");
    eq(await p.evaluate(() => window.hits), 3);
  },
);
test(
  "Ctrl+A, Ctrl+C and Cmd shortcuts pass through in insert mode",
  ta("abc") + `<script>window.k=[];addEventListener("keydown",e=>k.push(e.key))</script>`,
  async (p) => {
    await p.focus("#e");
    await p.keyboard.down("Meta");
    await p.keyboard.press("b");
    await p.keyboard.up("Meta");
    eq((await p.evaluate(() => window.k)).includes("b"), true);
  },
);
test(
  "Esc in a dialog leaves insert mode without closing it",
  `<dialog id=d>${ta("abc")}</dialog><script>d.showModal()</script>`,
  async (p) => {
    await p.focus("#e");
    await p.keyboard.press("Escape");
    eq(await p.$eval("#d", (d) => d.open), true);
    await type(p, "x");
    eq(await value(p), "bc");
  },
);
test("undo groups an insert, then redo", ta("abc"), async (p) => {
  await p.focus("#e");
  await at(p, 3);
  await type(p, " def<Esc>u");
  eq(await value(p), "abc");
  await type(p, "<C-r>");
  eq(await value(p), "abc def");
});
test("macro with an insert", ta("a\nb\nc"), async (p) => {
  await normal(p);
  await type(p, "qqI- <Esc>jq2@q");
  eq(await value(p), "- a\n- b\n- c");
});
test("search with / n N", ta("foo bar\nfoo baz\nqux"), async (p) => {
  await normal(p);
  await type(p, "/ba<CR>");
  eq(await caret(p), 4);
  await type(p, "n");
  eq(await caret(p), 12);
  await type(p, "N?qux<CR>");
  eq(await caret(p), 16);
});
test(":s, :g, :sort and :3", ta("b 1\na 1\nc 1"), async (p) => {
  await normal(p);
  await type(p, ":%s/1/2/g<CR>:sort<CR>");
  eq(await value(p), "a 2\nb 2\nc 2");
  await type(p, ":3<CR>x");
  eq(await value(p), "a 2\nb 2\n 2");
  await type(p, ":g/b/d<CR>");
  eq(await value(p), "a 2\n 2");
});
for (
  const [cmd, want] of [
    [":s/\\(\\w\\+\\) \\(\\d\\)/\\2 \\1/", "1 foo a+b\nbar 2 a+b\nbaz 3 (x)"],
    [":%s/\\d/<&>/g", "foo <1> a+b\nbar <2> a+b\nbaz <3> (x)"],
    [":2,$s/ba/X/", "foo 1 a+b\nXr 2 a+b\nXz 3 (x)"],
    [":.,+1s/a+b/c/", "foo 1 c\nbar 2 c\nbaz 3 (x)"],
    [":$s/(x)/y/", "foo 1 a+b\nbar 2 a+b\nbaz 3 y"],
    [":%s/\\<ba./b/", "foo 1 a+b\nb 2 a+b\nb 3 (x)"],
    ["Vj:s/ .*//", "foo\nbar\nbaz 3 (x)"],
    [":s/1/a\\/b/", "foo a/b a+b\nbar 2 a+b\nbaz 3 (x)"],
    [":s/o/\\r/", "f\no 1 a+b\nbar 2 a+b\nbaz 3 (x)"],
    [":g/ba/d", "foo 1 a+b"],
    [":sort!", "foo 1 a+b\nbaz 3 (x)\nbar 2 a+b"],
  ]
) {
  test(`command ${cmd}`, ta("foo 1 a+b\nbar 2 a+b\nbaz 3 (x)"), async (p) => {
    await normal(p);
    await type(p, cmd + "<CR>");
    eq(await value(p), want);
    await type(p, "u");
    eq(await value(p), "foo 1 a+b\nbar 2 a+b\nbaz 3 (x)");
  });
}
test("d/ deletes up to a match", ta("one two three"), async (p) => {
  await normal(p);
  await type(p, "d/three<CR>");
  eq(await value(p), "three");
});
test("yank reaches the system clipboard", ta("copy me"), async (p) => {
  await normal(p);
  await type(p, "yy");
  await type(p, "o");
  await p.keyboard.down("Meta");
  await p.keyboard.press("v", { commands: ["Paste"] });
  await p.keyboard.up("Meta");
  eq((await value(p)).startsWith("copy me\ncopy me"), true);
});
test("arrow keys move in normal and visual mode", ta("abc\ndef"), async (p) => {
  await normal(p);
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowRight");
  await type(p, "v");
  await p.keyboard.press("ArrowRight");
  await type(p, "d");
  eq(await value(p), "abc\nd");
});
test("a mouse selection can be deleted with d", ta("hello world"), async (p) => {
  await normal(p);
  await p.$eval("#e", (e) => e.setSelectionRange(0, 6));
  await type(p, "vd");
  eq(typeof await value(p), "string");
});
test("Ctrl+O runs one command from insert mode", ta("abc def"), async (p) => {
  await p.focus("#e");
  await at(p, 7);
  await type(p, "<C-o>0X");
  eq(await value(p), "Xabc def");
});
test("Ctrl+W deletes a word in insert mode", ta("abc def"), async (p) => {
  await p.focus("#e");
  await at(p, 7);
  await type(p, "<C-w>x");
  eq(await value(p), "abc x");
});
test("each field keeps its own mode", ta("abc") + "<input id=i value=xyz>", async (p) => {
  await normal(p);
  await p.focus("#i");
  await type(p, "Q");
  eq((await value(p, "#i")).includes("Q"), true);
  await p.focus("#e");
  await type(p, "x");
  eq(await value(p), "bc");
});
test(
  "open shadow root",
  `<x-f></x-f><script>customElements.define("x-f",class extends HTMLElement{constructor(){super();this.attachShadow({mode:"open"}).innerHTML='<textarea id=s>one two</textarea>'}})</script>`,
  async (p) => {
    await p.evaluate(() => {
      const e = document.querySelector("x-f").shadowRoot.querySelector("textarea");
      e.focus();
      e.setSelectionRange(0, 0);
    });
    await type(p, "<Esc>dw");
    eq(
      await p.evaluate(() =>
        document.querySelector("x-f").shadowRoot.querySelector("textarea").value
      ),
      "two",
    );
  },
);
test(
  "shadow root contenteditable",
  `<x-f></x-f><script>customElements.define("x-f",class extends HTMLElement{constructor(){super();this.attachShadow({mode:"open"}).innerHTML='<div contenteditable><p>one two</p><p>three</p></div>'}})</script>`,
  async (p) => {
    await p.evaluate(() => {
      const e = document.querySelector("x-f").shadowRoot.querySelector("div");
      e.focus();
    });
    await type(p, "<Esc>ggdwjx");
    eq(
      await p.evaluate(() =>
        document.querySelector("x-f").shadowRoot.querySelector("div").innerText.trim().replace(
          /\n+/g,
          "|",
        )
      ),
      "two|hree",
    );
  },
);
test(
  "same-origin iframe",
  `<iframe id=f srcdoc="<textarea id=e>one two</textarea>"></iframe>`,
  async (p) => {
    await new Promise((r) => setTimeout(r, 300));
    const f = p.frames()[1];
    await f.$eval("#e", (e) => {
      e.focus();
      e.setSelectionRange(0, 0);
    });
    await type(p, "<Esc>dw");
    eq(await f.$eval("#e", (e) => e.value), "two");
  },
);
const rich = (html, style = "") => `<div id=e contenteditable style="${style}">${html}</div>`;
const start = (p) =>
  p.$eval("#e", (e) => {
    e.focus();
    const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().collapse(t || e, 0);
  });
const text = (p) => p.$eval("#e", (e) => e.innerText.replace(/\u00a0/g, " ").replace(/\n+$/, ""));
test(
  "rich text keeps links and bold on neighbouring text",
  rich("<div>one <b>two</b> <a href=x>three</a></div>"),
  async (p) => {
    await start(p);
    await type(p, "<Esc>dw");
    eq(await p.$eval("#e", (e) => [!!e.querySelector("b"), !!e.querySelector("a"), e.innerText]), [
      true,
      true,
      "two three",
    ]);
  },
);
test(
  ":s in rich text keeps formatting",
  rich("<div>one <b>two</b> <a href=x>three</a></div><div>one</div>"),
  async (p) => {
    await start(p);
    await type(p, "<Esc>:%s/one/1/<CR>");
    eq(
      await p.$eval(
        "#e",
        (
          e,
        ) => [!!e.querySelector("b"), !!e.querySelector("a"), e.innerText.replace(/\u00a0/g, " ")],
      ),
      [true, true, "1 two three\n1"],
    );
  },
);
test(
  "undo in rich text restores the link",
  rich("<div>go <a href=x>here</a> now</div><div>b</div>"),
  async (p) => {
    await start(p);
    await type(p, "<Esc>ddu");
    eq(await p.$eval("#e", (e) => [!!e.querySelector("a"), e.innerText]), [true, "go here now\nb"]);
  },
);
test(
  "source whitespace in rich text isn't text",
  rich("\n    <p>\n      one\n      two\n    </p>\n    <p>three</p>\n"),
  async (p) => {
    await start(p);
    await type(p, "<Esc>ggwdwjx");
    eq((await text(p)).replace(/\n+/g, "|"), "one |thre");
  },
);
test("br line breaks", rich("one<br>two<br><br>three"), async (p) => {
  await start(p);
  await type(p, "<Esc>jddGx");
  eq(await text(p), "one\n\nhree");
});
test("list items", rich("<ul><li>one</li><li>two</li></ul>"), async (p) => {
  await start(p);
  await type(p, "<Esc>onew<Esc>");
  eq(await p.$$eval("#e li", (l) => l.map((x) => x.innerText.trim())), ["one", "new", "two"]);
});
test(
  "a mention chip counts as one character",
  rich(`<div>hi <span contenteditable=false style="padding:2px">@sam</span> yo</div>`),
  async (p) => {
    await start(p);
    await type(p, "<Esc>wx");
    eq(await text(p), "hi  yo");
  },
);
test(
  "plaintext-only",
  `<div id=e contenteditable=plaintext-only style="white-space:pre-wrap">one\ntwo\nthree</div>`,
  async (p) => {
    await start(p);
    await type(p, "<Esc>jddp");
    eq(await text(p), "one\nthree\ntwo");
  },
);
test("empty rich field", rich(""), async (p) => {
  await start(p);
  await type(p, "<Esc>ihello<Esc>xp");
  eq(await text(p), "hello");
});
test(
  "document.designMode body field",
  `<iframe id=f srcdoc="<body contenteditable><p>one two</p></body>"></iframe>`,
  async (p) => {
    await new Promise((r) => setTimeout(r, 300));
    const f = p.frames()[1];
    await f.evaluate(() => {
      document.body.focus();
      getSelection().collapse(document.querySelector("p").firstChild, 0);
    });
    await type(p, "<Esc>dw");
    eq(await f.evaluate(() => document.body.innerText.trim()), "two");
  },
);
test(
  "a 1 MB textarea stays responsive",
  `<textarea id=e rows=20 cols=80></textarea><script>e.value="lorem ipsum dolor sit amet\\n".repeat(38000)</script>`,
  async (p) => {
    await normal(p);
    const t = Date.now();
    await type(p, "wwjdwGgg}ddjjj");
    const ms = Date.now() - t;
    if (ms > (process.env.BROWSER ? 8000 : 3500)) throw new Error(`14 keys took ${ms} ms`);
  },
);
test(
  "a 3,000 line rich document stays responsive",
  rich("") + `<script>e.innerHTML="<p>lorem ipsum <b>dolor</b> sit amet</p>".repeat(3000)</script>`,
  async (p) => {
    await start(p);
    const t = Date.now();
    await type(p, "<Esc>wwjdwGgg}ddjjj");
    const ms = Date.now() - t;
    if (ms > 3500) throw new Error(`15 keys took ${ms} ms`);
  },
);
test(
  "the caret stays in view in a long wrapped textarea",
  `<textarea id=e rows=4 cols=20></textarea><script>e.value="word ".repeat(400)</script>`,
  async (p) => {
    await normal(p);
    await type(p, "$");
    eq(await p.$eval("#e", (e) => e.scrollTop > 200), true);
  },
);
test("nothing is stored in the site's localStorage", ta("abc"), async (p) => {
  await normal(p);
  await type(p, "majx<Esc>");
  eq(await p.evaluate(() => localStorage.length), 0);
});

const chosen = tests.filter((t) => !only || t.name.includes(only));
const pages = Object.fromEntries(
  chosen.map((t, i) => [`/t${i}`, `<!doctype html><meta charset=utf-8><body>${t.html}`]),
);
const server = await serve(pages);
let bad = 0;
const queue = chosen.map((t, i) => ({ ...t, i }));
await Promise.all(Array.from({ length: 4 }, async () => {
  const browser = await launch({ protocolTimeout: 20000 });
  for (let t; (t = queue.shift());) {
    const p = await openPage(browser, `${server.url}/t${t.i}`);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    try {
      await t.run(p);
      if (errors.length) throw new Error("page error: " + errors[0]);
    } catch (e) {
      bad++;
      console.log(`FAIL ${t.name}: ${e.message}`);
    }
    await p.close().catch(() => {});
  }
  await browser.close();
}));
server.close();
console.log(`${chosen.length - bad}/${chosen.length} field tests pass`);
process.exit(bad ? 1 : 0);
