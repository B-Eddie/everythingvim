// Connects VimCore to real page fields. A "surface" presents a <textarea>, <input>, or contenteditable
// element as one plain string plus a caret, and applies edits through the browser's own editing
// commands, so sites and frameworks see ordinary user input and native undo keeps working.
(() => {
  function getEditor() {
    try {
      // Firefox content scripts use a sandbox global distinct from the Xray Window wrapper. Read the
      // getter from the same global the router uses.
      return globalThis.__VIM_CURRENT_EDITOR__ ? globalThis.__VIM_CURRENT_EDITOR__() : null;
    } catch (_) {
      return null;
    }
  }

  const isTextField = (el) => !!el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT");

  function isNotionEditor(el) {
    return !!(el?.matches?.(".whenContentEditable") && el.closest(".notion-selectable-container"));
  }

  // ---- framework-safe value writes ----
  // Assigning `el.value` directly bypasses the setter that React wraps, so controlled inputs revert
  // the edit. The native setter plus a real InputEvent keeps frameworks in sync. This is only the
  // fallback for when the browser refuses execCommand(), and the way the overlay writes back.

  function nativeValueSetter(el) {
    try {
      const proto = el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      return Object.getOwnPropertyDescriptor(proto, "value")?.set || null;
    } catch (_) {
      return null;
    }
  }

  function inputEvent(type, inputType, data, cancelable) {
    return new InputEvent(type, {
      bubbles: true,
      cancelable,
      composed: true,
      inputType,
      data: data == null ? null : String(data),
    });
  }
  function fireBeforeInput(el, inputType, data) {
    // Notion treats beforeinput as an editor transaction, and a synthetic one has no target ranges.
    if (isNotionEditor(el)) return true;
    return el.dispatchEvent(inputEvent("beforeinput", inputType || "insertText", data, true));
  }
  function fireInputEvents(el, inputType, data) {
    el.dispatchEvent(inputEvent("input", inputType || "insertText", data, false));
    return true;
  }

  function commitInputValue(el, value, caret, inputType, data) {
    if (!fireBeforeInput(el, inputType, data)) return false;
    const setter = nativeValueSetter(el);
    if (setter) setter.call(el, value);
    else el.value = value;
    try {
      const pos = Math.max(0, Math.min(caret, el.value.length));
      el.setSelectionRange(pos, pos);
    } catch (_) {}
    fireInputEvents(el, inputType, data);
    return true;
  }

  // Replace [start, end) and return the new caret offset.
  function spliceInput(el, start, end, insert, inputType) {
    const text = el.value;
    const data = insert || "";
    const type = inputType || (data ? "insertText" : "deleteContentBackward");
    const value = text.slice(0, start) + data + text.slice(end);
    const done = commitInputValue(el, value, start + data.length, type, data || null);
    return done ? start + data.length : start;
  }

  // When it joins blocks, Chrome writes out the styles that the text had. Our hidden caret must not
  // be one of them, or "caret-color: transparent" ends up in the person's email.
  function withoutHiddenCaret(edit) {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el?.style?.caretColor !== "transparent") return edit();
    el.style.caretColor = "";
    if (!el.getAttribute("style")) el.removeAttribute("style");
    try {
      return edit();
    } finally {
      el.style.caretColor = "transparent";
    }
  }

  function editSelection(str) {
    try {
      return withoutHiddenCaret(() =>
        str
          ? document.execCommand("insertText", false, str)
          : document.execCommand("delete", false, null)
      );
    } catch (_) {
      return false;
    }
  }

  // Firefox turns a "\n" into a <br>. A paragraph is what Enter makes, and keeps list items separate.
  const IS_FIREFOX = navigator.userAgent.includes("Firefox/");
  function editRichSelection(str) {
    const plain = document.activeElement?.closest?.("[contenteditable=plaintext-only]");
    if (!IS_FIREFOX || plain || !str.includes("\n")) return editSelection(str);
    if (!getSelection().isCollapsed) editSelection("");
    let ok = true;
    for (const part of str.split(/(\n)/)) {
      if (part === "\n") {
        ok = withoutHiddenCaret(() => document.execCommand("insertParagraph")) ||
          editSelection("\n");
      } else if (part) ok = editSelection(part);
    }
    return ok;
  }

  function lineHeight(el) {
    const cs = getComputedStyle(el);
    return parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 14) * 1.2;
  }

  // One step along the lines as displayed, for gj and gk.
  function moveDisplayLines(sel, dir, n) {
    for (let i = 0; i < n; i++) sel.modify("move", dir > 0 ? "forward" : "backward", "line");
  }

  // ---- <textarea> and <input> ----

  class InputSurface {
    plain = true;
    constructor(el) {
      this.el = el;
      this.singleLine = el.tagName === "INPUT";
    }
    read() {
      const { el } = this;
      const start = el.selectionStart ?? 0, end = el.selectionEnd ?? start;
      return {
        text: el.value,
        pos: el.selectionDirection === "backward" ? start : end,
        start,
        end,
      };
    }
    select(a, b, back) {
      this.el.setSelectionRange(a, b, back ? "backward" : "forward");
    }
    splice(a, b, str) {
      const { el } = this;
      const before = el.value;
      this.select(a, b);
      // execCommand() needs focus. It also respects maxlength and keeps the browser's own undo.
      const focused = el.getRootNode().activeElement === el;
      if (!(focused && editSelection(str)) && el.value === before) {
        if (el.maxLength >= 0) {
          str = str.slice(0, Math.max(0, el.maxLength - before.length + (b - a)));
        }
        spliceInput(el, a, b, str);
      }
      return el.value;
    }
    displayMove(pos, dir, n) {
      if (this.singleLine) return pos;
      this.select(pos, pos);
      moveDisplayLines(window.getSelection(), dir, n);
      const now = this.el.selectionEnd;
      return now;
    }
    visibleLines(last) {
      if (this.singleLine) return { first: 0, last: 0 };
      const { el } = this;
      const lh = lineHeight(el);
      const first = Math.round(el.scrollTop / lh);
      return {
        first,
        last: Math.min(last, first + Math.max(1, Math.floor(el.clientHeight / lh)) - 1),
      };
    }
    scrollLines(n) {
      this.el.scrollTop += n * lineHeight(this.el);
    }
    scrollTo(where, line) {
      const { el } = this;
      const lh = lineHeight(el);
      const space = { top: 0, center: 0.5, bottom: 1 }[where] * (el.clientHeight - lh);
      el.scrollTop = line * lh - space;
    }
  }

  // ---- contenteditable ----

  const BLOCK = /^(block|flow-root|list-item|flex|grid|table)/;
  const ATOMS = new Set([
    "IMG",
    "VIDEO",
    "AUDIO",
    "CANVAS",
    "IFRAME",
    "OBJECT",
    "SVG",
    "svg",
    "INPUT",
    "BUTTON",
    "SELECT",
    "TEXTAREA",
    "HR",
  ]);
  const ATOM_CHAR = "\ufffc";
  const FILLER = /[\ufeff\u2060\u200b]/;
  const indexIn = (node) => Array.prototype.indexOf.call(node.parentNode.childNodes, node);

  // Builds { text, lines, stops } for `root`, following how the browser lays the text out: collapsed
  // whitespace, blocks and <br> as line breaks, and the invisible <br> that props up an empty line.
  // Each stop maps a run of text (or an uneditable atom, or an empty line) back to the DOM.
  function buildModel(root) {
    const lines = [], stops = [];
    let text = "", line = null;

    const openLine = () => {
      if (line) return line;
      if (lines.length) text += "\n";
      line = { start: text.length, stops: [] };
      lines.push(line);
      return line;
    };
    const closeLine = () => {
      const last = line?.stops[line.stops.length - 1];
      // Trailing collapsible whitespace isn't rendered.
      if (
        last?.map && text.endsWith(" ") && last.node.nodeValue[last.map[last.len - 1]] !== "\u00a0"
      ) {
        text = text.slice(0, -1);
        last.len--;
        last.map.splice(last.len, 1);
      }
      line = null;
    };
    const add = (stop, str) => {
      openLine();
      stop.start = text.length;
      stop.len = str.length;
      text += str;
      line.stops.push(stop);
      stops.push(stop);
    };
    const emptyLine = (node, offset) => {
      openLine();
      const stop = { node, offset, start: text.length, len: 0, empty: true };
      line.stops.push(stop);
      stops.push(stop);
    };

    const addText = (node, ws) => {
      const s = node.nodeValue;
      // Editors put invisible filler in empty lines to give the caret somewhere to go.
      if (FILLER.test(s)) {
        const map = [];
        let out = "";
        for (let i = 0; i < s.length; i++) {
          if (FILLER.test(s[i]) || s[i] === "\n") continue;
          out += s[i] === "\u00a0" ? " " : s[i];
          map.push(i);
        }
        if (out) {
          map.push(map[map.length - 1] + 1);
          add({ node, map }, out);
        } else if (!line) emptyLine(node, 0);
        return;
      }
      if (ws === "normal" || ws === "nowrap" || ws === "collapse") {
        const map = [];
        let out = "";
        for (let i = 0; i < s.length; i++) {
          if (/[ \t\n\r\f]/.test(s[i])) {
            const prev = out
              ? out[out.length - 1]
              : line && line.stops.length
              ? text[text.length - 1]
              : " ";
            // A space after a real no-break space still renders.
            if (prev === " " && s[i - 1] !== "\u00a0") continue;
            out += " ";
          } else out += s[i] === "\u00a0" ? " " : s[i];
          map.push(i);
        }
        if (!out) return;
        map.push(map[map.length - 1] + 1);
        add({ node, map }, out);
        return;
      }
      let i = 0;
      for (const [n, part] of s.split("\n").entries()) {
        if (n > 0) {
          if (!line) emptyLine(node, i - 1);
          line = null;
        }
        if (part) add({ node, base: i }, part.replace(/\u00a0/g, " "));
        i += part.length + 1;
      }
    };

    const visit = (node, ws) => {
      if (node.nodeType === 3) {
        if (node.nodeValue) addText(node, ws);
        return;
      }
      if (node.nodeType !== 1) return;
      const cs = getComputedStyle(node);
      if (cs.display === "none") return;
      if (node.tagName === "BR") {
        if (!line) emptyLine(node.parentNode, indexIn(node));
        closeLine();
        return;
      }
      const block = BLOCK.test(cs.display);
      if (ATOMS.has(node.tagName) || node.getAttribute("contenteditable") === "false") {
        // Skip zero-size decorations such as widget cursors.
        const box = node.getBoundingClientRect();
        if (!box.width || !box.height) return;
        if (block) closeLine();
        add({ node, atom: true }, ATOM_CHAR);
        if (block) closeLine();
        return;
      }
      if (block) closeLine();
      const before = lines.length;
      for (const child of node.childNodes) visit(child, cs.whiteSpace);
      if (!block) return;
      if (lines.length === before && !line && node.offsetHeight > 0 && !node.firstElementChild) {
        emptyLine(node, 0);
      }
      closeLine();
    };

    if (isNotionEditor(root)) {
      // Notion's editing host wraps the title, blocks, drag handles, and other controls. Only its
      // text leaves are the document.
      for (
        const leaf of root.querySelectorAll('.content-editable-leaf-rtl[contenteditable="true"]')
      ) {
        if (!leaf.isContentEditable || !leaf.getClientRects().length) continue;
        const before = lines.length;
        for (const child of leaf.childNodes) visit(child, getComputedStyle(leaf).whiteSpace);
        if (lines.length === before) emptyLine(leaf, 0);
        closeLine();
      }
    } else {
      const ws = getComputedStyle(root).whiteSpace;
      for (const child of root.childNodes) visit(child, ws);
      closeLine();
    }
    if (!lines.length) emptyLine(root, 0);
    return { text, lines, stops };
  }

  const stopStart = (s) =>
    s.atom
      ? { node: s.node.parentNode, offset: indexIn(s.node) }
      : { node: s.node, offset: s.empty ? s.offset : s.map ? 0 : s.base };
  const stopEnd = (s) =>
    s.atom
      ? { node: s.node.parentNode, offset: indexIn(s.node) + 1 }
      : { node: s.node, offset: s.empty ? s.offset : s.map ? s.map[s.len] ?? 0 : s.base + s.len };

  class RichSurface {
    constructor(el) {
      this.el = el;
      this.singleLine = false;
    }

    // Rebuilt only when the DOM has changed since the last look.
    model() {
      const { el } = this;
      let c = RichSurface.cache.get(el);
      if (!c) {
        c = { model: null };
        c.observer = new MutationObserver(() => c.model = null);
        c.observer.observe(el, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["class", "style", "contenteditable", "hidden"],
        });
        RichSurface.cache.set(el, c);
      }
      if (c.observer.takeRecords().length) c.model = null;
      return c.model ||= buildModel(el);
    }

    selection() {
      const root = this.el.getRootNode();
      return (root !== document && root.getSelection?.()) || window.getSelection();
    }

    offsetOf(node, offset) {
      const { stops } = this.model();
      const { el } = this;
      if (!node || !(el === node || el.contains(node))) return null;
      const point = document.createRange();
      point.setStart(node, offset);
      point.collapse(true);
      // The last stop that begins at or before the point.
      let lo = 0, hi = stops.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const s = stopStart(stops[mid]);
        if (point.comparePoint(s.node, s.offset) <= 0) lo = mid + 1;
        else hi = mid;
      }
      const s = stops[lo - 1], next = stops[lo];
      if (!s) return 0;
      if (s.node === node && node.nodeType === 3) {
        if (s.empty) return s.start;
        if (!s.map) return s.start + Math.min(offset - s.base, s.len);
        let i = 0;
        while (i < s.len && s.map[i] < offset) i++;
        return s.start + i;
      }
      const at = stopStart(s);
      if (at.node === node && at.offset === offset) return s.start;
      // Between two stops: a point just inside the next one's block belongs to it.
      if (
        next && node.nodeType === 1 && node !== el && node.contains(next.node) &&
        !node.contains(s.node)
      ) {
        return next.start;
      }
      if (next && node.childNodes[offset]?.contains?.(next.node)) return next.start;
      return s.start + s.len;
    }

    // `end` prefers the end of the run before a boundary over the start of the one after it.
    pointAt(i, end) {
      const { lines } = this.model();
      let lo = 0, hi = lines.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].start <= i) lo = mid + 1;
        else hi = mid;
      }
      const { stops } = lines[Math.max(0, lo - 1)];
      const s = stops.find((x) => end ? i <= x.start + x.len : i < x.start + x.len) ||
        stops[stops.length - 1];
      const k = Math.max(0, Math.min(i - s.start, s.len));
      if (s.empty) return { node: s.node, offset: s.offset };
      if (s.atom) return k ? stopEnd(s) : stopStart(s);
      if (!s.map) return { node: s.node, offset: s.base + k };
      return { node: s.node, offset: k && end ? s.map[k - 1] + 1 : s.map[k] };
    }

    read() {
      const { text } = this.model();
      const sel = this.selection();
      const f = sel?.rangeCount ? this.offsetOf(sel.focusNode, sel.focusOffset) : null;
      const a = sel?.rangeCount ? this.offsetOf(sel.anchorNode, sel.anchorOffset) : null;
      const pos = f ?? 0, anchor = a ?? pos;
      return { text, pos, start: Math.min(pos, anchor), end: Math.max(pos, anchor) };
    }
    select(a, b, back) {
      const s = this.pointAt(a), e = a === b ? s : this.pointAt(b, true);
      const [x, y] = back ? [e, s] : [s, e];
      this.selection().setBaseAndExtent(x.node, x.offset, y.node, y.offset);
    }
    splice(a, b, str) {
      const { el } = this;
      const { text } = this.model();
      // Removing whole lines: take the line break before them, so the next line keeps its formatting.
      if (!str && a > 0 && b > a && text[a - 1] === "\n" && text[b - 1] === "\n") {
        a--;
        b--;
      }
      const active = el.getRootNode().activeElement;
      if (active !== el && !el.contains(active)) el.focus({ preventScroll: true });
      this.select(a, b);
      if (!editRichSelection(str) && this.model().text === text && !isNotionEditor(el)) {
        const type = str ? "insertText" : "deleteContentBackward";
        if (fireBeforeInput(el, type, str || null)) {
          const range = this.selection().getRangeAt(0);
          range.deleteContents();
          if (str) range.insertNode(document.createTextNode(str));
          fireInputEvents(el, type, str || null);
        }
      }
      return this.model().text;
    }
    // Native undo keeps links and formatting that a plain-text rewrite would lose.
    restore(_from, to, redo) {
      for (let i = 0; i < 20; i++) {
        const before = this.model().text;
        try {
          if (!document.execCommand(redo ? "redo" : "undo")) return false;
        } catch (_) {
          return false;
        }
        const now = this.model().text;
        if (now === to) return true;
        if (now === before && i > 2) return false;
      }
      return false;
    }

    displayMove(pos, dir, n) {
      this.select(pos, pos);
      moveDisplayLines(this.selection(), dir, n);
      return this.read().pos;
    }
    lineTop(i) {
      const { lines } = this.model();
      const p = this.pointAt(lines[i].start);
      const r = document.createRange();
      r.setStart(p.node, p.offset);
      const rect = r.getClientRects()[0];
      return (rect || (p.node.nodeType === 1 ? p.node : p.node.parentNode).getBoundingClientRect())
        .top;
    }
    visibleLines(last) {
      const box = this.el.getBoundingClientRect();
      const top = Math.max(0, box.top), bottom = Math.min(innerHeight, box.bottom);
      const firstBelow = (y) => {
        let lo = 0, hi = last + 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (this.lineTop(mid) < y) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };
      return { first: firstBelow(top - 2), last: Math.max(0, firstBelow(bottom - 8) - 1) };
    }
    scroller() {
      for (let n = this.el; n && n !== document.body; n = n.parentElement) {
        if (
          n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)
        ) {
          return n;
        }
      }
      return document.scrollingElement;
    }
    scrollLines(n) {
      this.scroller()?.scrollBy(0, n * lineHeight(this.el));
    }
    scrollTo(where, line) {
      const s = this.scroller();
      if (!s) return;
      const page = s === document.scrollingElement;
      const top = page ? 0 : s.getBoundingClientRect().top;
      const height = page ? innerHeight : s.clientHeight;
      const space = { top: 0, center: 0.5, bottom: 1 }[where] * (height - lineHeight(this.el));
      s.scrollBy(0, this.lineTop(line) - top - space);
    }
  }
  RichSurface.cache = new WeakMap();

  // ---- editors that own their document (ProseMirror, Slate, Lexical, ...) ----
  // These render the page from their own model, often a moment after the input event. Each edit goes
  // in through an event the framework already handles; until it shows up in the page, `goal` holds the
  // text and caret Vim is working with. If an edit never shows up, the router is told, and it offers the
  // pop-up editor instead.

  function pasteEvent(text, html) {
    const init = { bubbles: true, cancelable: true };
    let event;
    if (IS_FIREFOX) {
      // Firefox ignores `clipboardData` here. Its own `data` option gives a clipboard we can add to.
      event = new ClipboardEvent("paste", { ...init, data: text, dataType: "text/plain" });
    } else {
      event = new ClipboardEvent("paste", { ...init, clipboardData: new DataTransfer() });
      event.clipboardData.setData("text/plain", text);
    }
    if (html) event.clipboardData.setData("text/html", html);
    return event;
  }
  function keyEvent(key, keyCode, extra) {
    const init = { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true };
    return new KeyboardEvent("keydown", { ...init, ...extra });
  }
  function beforeInput(el, inputType, data) {
    const event = inputEvent("beforeinput", inputType, data, true);
    try {
      const { startContainer, startOffset, endContainer, endOffset } =
        (el.getRootNode().getSelection?.() || getSelection()).getRangeAt(0);
      const range = new StaticRange({ startContainer, startOffset, endContainer, endOffset });
      const init = { bubbles: true, cancelable: true, composed: true, inputType };
      return el.dispatchEvent(
        new InputEvent("beforeinput", { ...init, data: data ?? null, targetRanges: [range] }),
      );
    } catch (_) {
      return el.dispatchEvent(event);
    }
  }
  // An event the framework doesn't cancel is one it expects the browser to carry out.
  const viaInputEvents = {
    backspaceJoins: true,
    erase: (el) => beforeInput(el, "deleteContentBackward") && editSelection(""),
    text: (el, s) => beforeInput(el, "insertText", s) && editSelection(s),
    newline: (el) => beforeInput(el, "insertParagraph") && editRichSelection("\n"),
  };
  const viaCommands = {
    erase: () => editSelection(""),
    text: (_el, s) => editSelection(s),
    newline: () => editRichSelection("\n"),
  };
  const ROUTES = {
    // Splits the paragraph like Enter does. A synthetic Enter would send the message in chat apps.
    prosemirror: {
      ...viaCommands,
      newline: (el) => el.dispatchEvent(pasteEvent("\n", "<p></p><p></p>")),
    },
    quill: viaCommands,
    // TinyMCE cleans up after a join when it handles Backspace itself.
    tinymce: {
      ...viaCommands,
      backspaceJoins: true,
      erase: (el) => el.dispatchEvent(keyEvent("Backspace", 8)) && editSelection(""),
    },
    lexical: viaInputEvents,
    // Slate leaves single letters to the browser, and Firefox then announces them a second time.
    // It always inserts a replacement itself.
    slate: {
      ...viaInputEvents,
      text: (el, s) => beforeInput(el, "insertReplacementText", s) && editSelection(s),
    },
    ckeditor: viaInputEvents,
    draftjs: {
      erase: (el) => el.dispatchEvent(keyEvent("Backspace", 8)),
      text: (el, s) => el.dispatchEvent(pasteEvent(s)),
      newline: (el) => el.dispatchEvent(pasteEvent("\n")),
    },
  };

  class ManagedSurface extends RichSurface {
    constructor(el, kind, host) {
      super(el);
      this.route = ROUTES[kind];
      this.host = host;
      this.queue = [];
      this.goal = null;
    }
    read() {
      const g = this.goal;
      return g ? { text: g.text, pos: g.back ? g.a : g.b, start: g.a, end: g.b } : super.read();
    }
    select(a, b, back) {
      if (this.goal) Object.assign(this.goal, { a, b, back });
      else super.select(a, b, back);
    }
    restore() {
      return false;
    }
    displayMove(pos, dir, n) {
      return this.goal ? pos : super.displayMove(pos, dir, n);
    }
    splice(a, b, str) {
      const { text } = this.read();
      const caret = a + str.length;
      const goal = text.slice(0, a) + str + text.slice(b);
      if (!str && a > 0 && b > a && text[a - 1] === "\n" && text[b - 1] === "\n") {
        a--;
        b--;
      }
      const erase = (x, y) => this.queue.push({ a: x, b: y, do: (r) => r.erase(this.el), str: "" });
      // Editors ignore the last line break of a selection that ends at the start of a paragraph, so
      // trailing breaks go one at a time.
      let end = b;
      while (end > a && text[end - 1] === "\n") end--;
      if (end > a) erase(a, end);
      for (; end < b; end++) erase(a, a + 1);
      for (const part of str.split(/(\n)/)) {
        if (!part) continue;
        const run = part === "\n" ? (r) => r.newline(this.el) : (r) => r.text(this.el, part);
        this.queue.push({ a, b: a, do: run, str: part });
        a += part.length;
      }
      this.goal = { text: goal, a: caret, b: caret, back: false };
      this.run();
      return goal;
    }
    async run() {
      if (this.running) return;
      this.running = true;
      let ok = true;
      for (let step; ok && (step = this.queue.shift());) {
        const before = this.model().text;
        const want = before.slice(0, step.a) + step.str + before.slice(step.b);
        const joins = this.route.backspaceJoins && !step.str &&
          before.slice(step.a, step.b) === "\n";
        super.select(joins ? step.b : step.a, step.b);
        // Frameworks learn the selection from this event, which the browser would only send later.
        document.dispatchEvent(new Event("selectionchange"));
        step.do(this.route);
        ok = await this.settles(want);
        // Let the framework finish rendering before the next step moves the selection.
        if (this.queue.length) await new Promise((r) => setTimeout(r, 0));
      }
      this.running = false;
      const goal = this.goal;
      this.goal = null;
      this.queue.length = 0;
      if (!ok) return this.host.editRejected?.(this.el);
      const place = () => {
        if (!this.el.contains(this.selection().focusNode)) return;
        super.select(goal.a, goal.b, goal.back);
        document.dispatchEvent(new Event("selectionchange"));
      };
      place();
      // Rendering can move the caret once more. Put it back, unless more has happened since.
      await new Promise((r) => setTimeout(r, 0));
      const now = super.read();
      const moved = now.start !== goal.a || now.end !== goal.b;
      if (!this.goal && moved && now.text === goal.text) place();
      this.host.editSettled?.();
    }
    async settles(want) {
      for (let i = 0; i < 60; i++) {
        await (i < 2 ? null : new Promise((r) => setTimeout(r, i < 6 ? 0 : 8)));
        if (this.model().text === want) return true;
      }
      return false;
    }
  }

  // ---- executor ----

  class Executor extends globalThis.VimCore {
    constructor(modeAPI) {
      const surfaces = new WeakMap();
      super(Object.assign(Object.create(modeAPI), {
        surface() {
          const el = getEditor();
          if (!el || !(isTextField(el) || el.isContentEditable)) return null;
          let s = surfaces.get(el);
          if (!s) {
            const kind = isTextField(el) ? null : modeAPI.editorKind?.(el);
            s = isTextField(el)
              ? new InputSurface(el)
              : ROUTES[kind]
              ? new ManagedSurface(el, kind, modeAPI)
              : new RichSurface(el);
            surfaces.set(el, s);
          }
          return s;
        },
        message: (text, isError) => modeAPI.showMessage?.(text, isError),
      }));
    }

    // Where to draw the block caret in rich text.
    caretPoint() {
      const s = this.host.surface();
      if (!(s instanceof RichSurface)) return null;
      return s.pointAt(this.caret() ?? s.read().pos);
    }

    // "+p and "*p paste straight from the system clipboard, which only the browser may read.
    put(r, before, opts) {
      if (r.register === "+" || r.register === "*") {
        const at = before || this.T.eol(this.p) ? this.p : this.T.next(this.p);
        const old = this.T.t;
        this.s.select(at, at);
        let done = false;
        try {
          done = document.execCommand("paste");
        } catch (_) {}
        const now = this.s.read();
        if (done && now.text !== old) {
          this.T = new globalThis.VimText(now.text);
          this.group = { before: old, pos: this.p };
          this.commit(this.T.prev(now.pos));
          return true;
        }
      }
      return super.put(r, before, opts);
    }

    // ---- command line (":", "/", "?") ----

    get _lastSearch() {
      return this.search;
    }
    _searchFindAndMove(pattern, direction, _count, _op) {
      const ignore = this._searchIgnoreCaseOverride;
      if (!this.searchFor(pattern, direction === "forward", ignore)) {
        this.host.message("Pattern not found: " + pattern, true);
      }
    }
    searchOperatorPending(operator, pattern, direction, count, register, ignore) {
      if (!this.begin()) return;
      this.search = {
        pattern,
        forward: direction === "forward",
        re: this.compile(pattern, ignore ?? undefined),
      };
      this.exec({
        kind: "operator_motion",
        operator,
        motion: { id: "search_next", args: {} },
        count: count || 1,
        register,
      });
    }
    clearSearchHighlight() {}
    exShowRegisters() {
      const text = Object.entries(this.registers)
        .map(([k, r]) => `"${k} ${r.text.slice(0, 40).replace(/\n/g, "^J")}`).join("   ");
      this.host.message(text || "No registers");
    }
    exShowMarks() {
      if (!this.begin()) return;
      const text = Object.entries(this.st.marks)
        .map(([k, p]) => `${k}: line ${this.T.lineNo(p) + 1}`).join("   ");
      this.host.message(text || "No marks");
    }
    exShowJumps() {
      if (!this.begin()) return;
      const text = this.st.jumps.map((p) => `line ${this.T.lineNo(p) + 1}`).join("   ");
      this.host.message(text || "No jumps");
    }
    exGlobalDelete(pattern) {
      if (!this.begin()) return;
      const edits = this.globalDeleteEdits(pattern);
      const count = this.T.lineCount();
      if (!edits.length) return this.host.message("Pattern not found: " + pattern, true);
      this.applyEdits(edits, "");
      const d = count - this.T.lineCount();
      this.host.message(`${d} fewer line${d === 1 ? "" : "s"}`);
    }
    exSort(args) {
      if (!this.begin()) return;
      const edits = this.sortEdits(String(args || ""));
      if (edits.length) this.applyEdits(edits, "Sorted");
      else this.host.message("Already sorted");
    }
    exSetOption() {
      this.host.message("Options aren't used in text fields", true);
    }
  }

  window.createVimExecutor = (modeAPI) => new Executor(modeAPI);
  // Reused by the overlay when it writes text back.
  window.__everythingVimInput = {
    commitInputValue,
    spliceInput,
    fireInputEvents,
    fireBeforeInput,
    pasteEvent,
  };
  globalThis.__everythingVimSurfaces = { InputSurface, RichSurface };
})();
