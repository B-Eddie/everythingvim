// The Vim editing engine for text fields and rich text.
//
// VimCore works on a plain string and a caret offset. It never touches the page: a "surface"
// (see vim_executor.js) reads the text and caret, and applies the edits this file asks for. That
// keeps the behavior identical in every kind of field, and lets tests/e2e/parity.mjs compare it with
// real Vim. The word, paragraph, and text object routines follow Vim's own algorithms.
//
// Positions are UTF-16 offsets. A caret never lands inside a surrogate pair, a combining sequence,
// or an emoji joined from several code points.
(() => {
  const SHIFT = "  ";
  const MAX_UNDO = 500;
  // Characters that may join with a neighbor; anything else is a one-unit character.
  const COMPLEX =
    /[\u0300-\u036f\u0483-\u0489\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0900-\u0dff\u0e31-\u0e4e\u1100-\u11ff\u200d\u20d0-\u20ff\ud800-\udfff\ufe00-\ufe0f]/;
  let segmenter = null;
  try {
    segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  } catch (_) {}

  const isSpace = (c) => c === " " || c === "\t" || c === "\u00a0";
  const WORD = /[\p{L}\p{N}\p{M}_]/u;
  const toggled = (s) =>
    Array.from(s, (c) => c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()).join("");
  const PAIRS = { "(": ")", "[": "]", "{": "}" };
  const CLOSERS = { ")": "(", "]": "[", "}": "{" };

  // Navigation over one immutable string.
  class Text {
    constructor(t) {
      this.t = t;
      this.n = t.length;
    }
    ls(p) {
      return p <= 0 ? 0 : this.t.lastIndexOf("\n", p - 1) + 1;
    }
    le(p) {
      const i = this.t.indexOf("\n", p);
      return i < 0 ? this.n : i;
    }
    eol(p) {
      return p >= this.n || this.t[p] === "\n";
    }
    emptyLine(p) {
      return this.eol(p) && (p === 0 || this.t[p - 1] === "\n");
    }
    // Position after/before the character at p.
    next(p) {
      if (p >= this.n) return this.n;
      if (this.t[p] === "\n" || !COMPLEX.test(this.t.slice(p, p + 2))) return p + 1;
      const s = this.t.slice(p, Math.min(this.le(p), p + 64));
      if (segmenter) {
        for (const g of segmenter.segment(s)) return p + g.segment.length;
      }
      return p + String.fromCodePoint(s.codePointAt(0)).length;
    }
    prev(p) {
      if (p <= 0) return 0;
      if (this.t[p - 1] === "\n" || !COMPLEX.test(this.t.slice(Math.max(0, p - 2), p))) {
        return p - 1;
      }
      const from = Math.max(this.ls(p), p - 64);
      const s = this.t.slice(from, p);
      let last = p - 1;
      if (segmenter) { for (const g of segmenter.segment(s)) last = from + g.index; }
      return last;
    }
    // Last caret position on p's line in normal mode.
    last(p) {
      const e = this.le(p);
      return e > this.ls(p) ? this.prev(e) : e;
    }
    clamp(p) {
      p = Math.max(0, Math.min(p, this.n));
      return this.eol(p) ? this.last(p) : p;
    }
    firstNonBlank(p) {
      let i = this.ls(p);
      while (!this.eol(i) && isSpace(this.t[i])) i++;
      return i;
    }
    // Like Vim's beginline(): the first non-blank, or the last blank of an all-blank line.
    bol(p) {
      return this.clamp(this.firstNonBlank(p));
    }
    // Offsets of the line starts, found once per text.
    get starts() {
      if (!this._starts) {
        this._starts = [0];
        for (let i = this.t.indexOf("\n"); i >= 0; i = this.t.indexOf("\n", i + 1)) {
          this._starts.push(i + 1);
        }
      }
      return this._starts;
    }
    lineNo(p) {
      const { starts } = this;
      let lo = 0, hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= p) lo = mid + 1;
        else hi = mid;
      }
      return lo - 1;
    }
    lineCount() {
      return this.starts.length;
    }
    lineStart(no) {
      const { starts } = this;
      return starts[Math.max(0, Math.min(no, starts.length - 1))];
    }
    col(p) {
      let c = 0;
      for (let i = this.ls(p); i < p; i = this.next(i)) c++;
      return c;
    }
    atCol(lineStart, col) {
      const e = this.le(lineStart);
      if (col === Infinity) return e;
      let p = lineStart;
      while (col-- > 0 && p < e) p = this.next(p);
      return p;
    }
    // 0: blank or end of line, 1: punctuation, 2: word. 3+: scripts Vim treats as separate words.
    cls(p, big) {
      if (this.eol(p) || isSpace(this.t[p])) return 0;
      if (big) return 1;
      const cp = this.t.codePointAt(p);
      if (cp >= 0x3040 && cp <= 0x309f) return 3;
      if (cp >= 0x30a0 && cp <= 0x30ff) return 4;
      if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) return 5;
      if (cp >= 0xac00 && cp <= 0xd7a3) return 6;
      if (cp === 0xfffc || (cp >= 0x1f000 && cp <= 0x1faff)) return 7;
      return WORD.test(String.fromCodePoint(cp)) ? 2 : 1;
    }
    blankLine(no) {
      const s = this.lineStart(no);
      return /^[ \t\u00a0]*$/.test(this.t.slice(s, this.le(s)));
    }
  }

  // A moving cursor with Vim's inc()/dec() semantics: the end of a line is a position of its own.
  class Cur {
    constructor(T, p) {
      this.T = T;
      this.p = p;
    }
    inc() {
      const { T } = this;
      if (this.p >= T.n) return -1;
      if (T.t[this.p] === "\n") {
        this.p++;
        return 1;
      }
      this.p = T.next(this.p);
      return T.eol(this.p) ? 2 : 0;
    }
    dec() {
      const { T } = this;
      if (this.p <= 0) return -1;
      if (T.t[this.p - 1] === "\n") {
        this.p--;
        return 1;
      }
      this.p = T.prev(this.p);
      return 0;
    }
    cls(big) {
      return this.T.cls(this.p, big);
    }
    skip(cls, big, dir) {
      while (this.cls(big) === cls) if ((dir > 0 ? this.inc() : this.dec()) === -1) return false;
      return true;
    }
    fwdWord(count, big, eol) {
      while (--count >= 0) {
        const s = this.cls(big);
        let i = this.inc();
        if (i === -1) return false;
        if (i >= 1 && eol && count === 0) return true;
        if (s !== 0) {
          while (this.cls(big) === s) {
            i = this.inc();
            if (i === -1 || (i >= 1 && eol && count === 0)) return true;
          }
        }
        while (this.cls(big) === 0) {
          if (this.T.emptyLine(this.p)) break;
          i = this.inc();
          if (i === -1) return true;
        }
      }
      return true;
    }
    endWord(count, big, stop, empty) {
      while (--count >= 0) {
        const s = this.cls(big);
        if (this.inc() === -1) return false;
        let done = false;
        if (this.cls(big) === s && s !== 0) {
          if (!this.skip(s, big, 1)) return false;
        } else if (!stop || s === 0) {
          while (this.cls(big) === 0) {
            if (empty && this.T.emptyLine(this.p)) {
              done = true;
              break;
            }
            if (this.inc() === -1) return false;
          }
          if (!done && !this.skip(this.cls(big), big, 1)) return false;
        }
        if (!done) this.dec();
        stop = false;
      }
      return true;
    }
    backWord(count, big, stop) {
      while (--count >= 0) {
        const s = this.cls(big);
        if (this.dec() === -1) return false;
        let done = false;
        if (!stop || s === this.cls(big) || s === 0) {
          while (this.cls(big) === 0) {
            if (this.T.emptyLine(this.p)) {
              done = true;
              break;
            }
            if (this.dec() === -1) return true;
          }
          if (!done && !this.skip(this.cls(big), big, -1)) return true;
        }
        if (!done) this.inc();
        stop = false;
      }
      return true;
    }
    backEnd(count, big) {
      while (--count >= 0) {
        const s = this.cls(big);
        if (this.dec() === -1) return false;
        if (s !== 0) { while (this.cls(big) === s) if (this.dec() === -1) return true; }
        while (this.cls(big) === 0) {
          if (this.T.emptyLine(this.p)) break;
          if (this.dec() === -1) return true;
        }
      }
      return true;
    }
  }

  // ---- text objects ----
  // Each returns { a, b, line } where b is exclusive, or null.

  function wordObject(T, p, count, around, big) {
    const c = new Cur(T, p);
    const k = c.cls(big);
    while (c.p > T.ls(p) && T.cls(T.prev(c.p), big) === k) c.p = T.prev(c.p);
    let a = c.p;
    let leading = false;
    let end; // Exclusive.
    const run = (q) => {
      const kk = T.cls(q, big);
      while (!T.eol(q) && T.cls(q, big) === kk) q = T.next(q);
      return q;
    };
    // The next run of blanks or of word characters. Crossing a line end counts as whitespace.
    const oneMore = (q) => {
      if (q >= T.n) return -1;
      if (T.eol(q)) {
        q++;
        return T.eol(q) ? q : (isSpace(T.t[q]) ? run(q) : (around ? q : run(q)));
      }
      return run(q);
    };
    c.p = p;
    if (T.eol(p)) {
      if (!around) return { a: p, b: p };
      end = oneMore(p);
      if (end < 0) return null;
      end = run(end);
    } else if (around) {
      end = run(p);
      if (k === 0) {
        end = T.eol(end) ? oneMore(end) : run(end);
        if (end < 0) return null;
        if (end < T.n && isSpace(T.t[T.prev(end)] || "")) end = run(end);
      } else if (!T.eol(end) && T.cls(end, big) === 0) end = run(end);
      else leading = true;
    } else end = run(p);
    while (--count > 0) {
      let q = oneMore(end);
      if (q < 0) return null;
      if (around) {
        if (k === 0) {
          const q2 = T.eol(q) ? oneMore(q) : run(q);
          if (q2 < 0) return null;
          q = q2;
        } else {
          if (T.cls(T.prev(q), big) === 0) q = run(q);
          if (!T.eol(q) && T.cls(q, big) === 0) {
            q = run(q);
            leading = false;
          } else leading = true;
        }
      }
      end = q;
    }
    if (around && k !== 0 && leading) {
      let q = a;
      while (q > T.ls(a) && isSpace(T.t[q - 1])) q--;
      if (q > T.ls(a)) a = q;
    }
    return { a, b: end };
  }

  function paragraphObject(T, p, count, around) {
    const last = T.lineCount() - 1;
    let start = T.lineNo(p);
    const white = T.blankLine(start);
    while (start > 0 && T.blankLine(start - 1) === white) start--;
    let end = start;
    while (end <= last && T.blankLine(end)) end++;
    end--;
    let i = count;
    if (!around && white) i--;
    while (i-- > 0) {
      if (end === last) return null;
      let doWhite = false;
      if (!around) doWhite = T.blankLine(end + 1);
      if (around || !doWhite) {
        end++;
        while (end < last && !T.blankLine(end + 1)) end++;
      }
      if (i === 0 && white && around) break;
      if (around || doWhite) { while (end < last && T.blankLine(end + 1)) end++; }
    }
    if (!white && !T.blankLine(end) && around) {
      while (start > 0 && T.blankLine(start - 1)) {
        start--;
      }
    }
    return { a: T.lineStart(start), b: T.le(T.lineStart(end)), line: true };
  }

  // Starts of sentences, of the blanks between them, and of the empty lines between paragraphs.
  function sentenceSpans(T) {
    const spans = [];
    let p = 0;
    while (p < T.n) {
      if (T.emptyLine(p)) {
        const a = p;
        while (p < T.n && T.t[p] === "\n") p++;
        spans.push({ a, b: p, blank: true });
        continue;
      }
      const a = p;
      while (p < T.n) {
        if (T.t[p] === "\n" && T.emptyLine(p + 1)) break;
        if (/[.!?]/.test(T.t[p])) {
          let q = p + 1;
          while (q < T.n && /[)\]"']/.test(T.t[q])) q++;
          if (q >= T.n || /[ \t\n]/.test(T.t[q])) {
            p = q;
            break;
          }
        }
        p++;
      }
      spans.push({ a, b: p, blank: false });
      const w = p;
      while (p < T.n && /[ \t]/.test(T.t[p])) p++;
      if (p < T.n && T.t[p] === "\n") {
        p++;
        while (p < T.n && /[ \t]/.test(T.t[p])) p++;
      }
      if (p > w) spans.push({ a: w, b: p, blank: true });
    }
    return spans;
  }

  function sentenceObject(T, p, count, around) {
    const spans = sentenceSpans(T);
    let i = spans.findIndex((s) => p >= s.a && p < s.b);
    if (i < 0) i = spans.length - 1;
    if (i < 0) return null;
    let j = i;
    if (around) {
      j = Math.min(spans.length - 1, i + count * 2 - 1);
      if (spans[i].blank) return { a: spans[i].a, b: spans[j].b };
      if (!spans[j].blank || j === i) {
        if (i > 0 && spans[i - 1].blank) i--;
      }
    } else j = Math.min(spans.length - 1, i + count - 1);
    let b = spans[j].b;
    if (b > spans[j].a && T.t[b - 1] === "\n") b--;
    return { a: spans[i].a, b };
  }

  function quoteObject(T, p, q, around, count) {
    const s = T.ls(p), e = T.le(p);
    const at = (from) => {
      for (let i = from; i < e; i++) {
        if (T.t[i] === "\\") i++;
        else if (T.t[i] === q) return i;
      }
      return -1;
    };
    let a = -1, b = -1;
    if (T.t[p] === q && p < e) {
      // On a quote: pair them up from the start of the line.
      let i = s;
      while (true) {
        a = at(i);
        if (a < 0 || a > p) return null;
        b = at(a + 1);
        if (b < 0) return null;
        if (p <= b) break;
        i = b + 1;
      }
    } else {
      for (let i = p - 1; i >= s && a < 0; i--) {
        if (T.t[i] !== q) continue;
        let n = 0;
        while (i - n > s && T.t[i - n - 1] === "\\") n++;
        if (n % 2 === 0) a = i;
      }
      if (a < 0) a = at(p);
      if (a < 0) return null;
      b = at(a + 1);
      if (b < 0) return null;
    }
    if (!around) return count > 1 ? { a, b: b + 1 } : { a: a + 1, b };
    let b2 = b + 1;
    while (b2 < e && isSpace(T.t[b2])) b2++;
    if (b2 === b + 1) { while (a > s && isSpace(T.t[a - 1])) a--; }
    return { a, b: b2 };
  }

  function findOpen(T, p, open, close, count) {
    let depth = count;
    for (let i = p; i >= 0; i--) {
      if (T.t[i] === close && i !== p) depth++;
      else if (T.t[i] === open && --depth === 0) return i;
    }
    return -1;
  }
  function findClose(T, p, open, close) {
    let depth = 0;
    for (let i = p; i < T.n; i++) {
      if (T.t[i] === open) depth++;
      else if (T.t[i] === close && --depth === 0) return i;
    }
    return -1;
  }

  function blockObject(T, p, open, close, count, around) {
    let a = findOpen(T, p, open, close, count);
    // Not inside a block: use the next one.
    if (a < 0 && (count === 1 || findOpen(T, p, open, close, 1) < 0)) {
      for (a = p; a < T.n && T.t[a] !== close; a++) if (T.t[a] === open && --count === 0) break;
      if (T.t[a] !== open) return null;
    }
    if (a < 0) return null;
    const b = findClose(T, a, open, close);
    if (b < 0) return null;
    if (around) return { a, b: b + 1 };
    let s = a + 1, e = b;
    if (T.t[s] === "\n" && s < e) s++;
    // Leave a closing bracket that sits alone on its line where it is.
    const ls = T.ls(b);
    if (ls > a && ls >= s && /^[ \t]*$/.test(T.t.slice(ls, b))) e = Math.max(s, ls - 1);
    return { a: s, b: e, block: true };
  }

  function tagObject(T, p, count, around) {
    const re = /<(\/?)([A-Za-z][^\s>/]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/g;
    const stack = [], found = [];
    for (let m; (m = re.exec(T.t));) {
      if (m[3]) continue;
      if (!m[1]) stack.push({ name: m[2], a: m.index, ia: re.lastIndex });
      else {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].name !== m[2]) continue;
          const o = stack[i];
          stack.length = i;
          if (o.a <= p && p < re.lastIndex) {
            found.push({ a: o.a, ia: o.ia, ib: m.index, b: re.lastIndex });
          }
          break;
        }
      }
    }
    const o = found[count - 1];
    if (!o) return null;
    return around ? { a: o.a, b: o.b } : { a: o.ia, b: o.ib };
  }

  // ---- engine ----

  class VimCore {
    // host: { surface(), getMode(), setMode(m), setReplaceMode(b), message(text), ... }
    constructor(host) {
      this.host = host;
      this.registers = {};
      this.macros = {};
      this.macroRecording = null;
      this.macroKeys = [];
      this.states = new WeakMap();
      this.lastFind = null;
      this.search = null;
      this.lastChange = null;
    }

    // ---- per-field state ----

    begin() {
      const s = this.host.surface();
      if (!s) return false;
      this.s = s;
      let st = this.states.get(s.el);
      if (!st) {
        st = {
          undo: [],
          redo: [],
          marks: {},
          jumps: [],
          jump: 0,
          changes: [],
          change: 0,
          want: null,
          text: null,
        };
        this.states.set(s.el, st);
      }
      this.st = st;
      this.sync();
      return true;
    }

    // Read the field. Anything that changed since we last looked (typing, the site, a native paste)
    // becomes one undo step.
    sync() {
      const { s, st } = this;
      const r = s.read();
      if (st.text != null && st.text !== r.text && !st.insert) {
        this.pushUndo(st.text, r.text, st.pos ?? 0);
      }
      st.text = r.text;
      this.T = new Text(r.text);
      this.p = r.pos;
      if (st.want != null && st.pos !== r.pos) st.want = null;
      if (this.isVisual()) {
        // The mouse or the site may have changed the selection.
        const sel = st.sel;
        if (!sel || sel.a !== r.start || sel.b !== r.end) {
          st.anchor = r.start;
          this.p = r.end > r.start && this.mode() !== "visualLine" ? this.T.prev(r.end) : r.end;
        } else this.p = st.vp;
      } else if (this.mode() === "normal" && !this.host.isTempNormal?.()) {
        // A click can put the caret after the last character of a line.
        this.p = this.T.clamp(this.p);
      }
    }

    mode() {
      return this.host.getMode();
    }
    isVisual() {
      const m = this.mode();
      return m === "visual" || m === "visualLine";
    }

    pushUndo(before, after, pos) {
      if (before === after) return;
      const { st } = this;
      st.undo.push({ before, after, pos });
      if (st.undo.length > MAX_UNDO) st.undo.shift();
      st.redo.length = 0;
      let at = 0;
      while (at < after.length && before[at] === after[at]) at++;
      if (st.changes[st.changes.length - 1] !== at) st.changes.push(at);
      if (st.changes.length > 100) st.changes.shift();
      st.change = st.changes.length;
      this.shiftMarks(before, after, at);
    }

    shiftMarks(before, after, at) {
      const d = after.length - before.length;
      for (const [k, m] of Object.entries(this.st.marks)) {
        if (m > at) this.st.marks[k] = Math.max(at, m + d);
      }
    }

    // Replace [a, b) with str.
    edit(a, b, str) {
      if (a === b && !str) return true;
      if (this.group == null) this.group = { before: this.T.t, pos: this.undoPos ?? a };
      const want = this.T.t.slice(0, a) + str + this.T.t.slice(b);
      const got = this.s.splice(a, b, str);
      this.T = new Text(got);
      return got === want;
    }

    // Finish a command: record undo, and put the caret where the page can see it.
    commit(p, { keepWant = false, insert = false } = {}) {
      const { st } = this;
      const mode = this.mode();
      if (!keepWant) st.want = null;
      if (p != null) this.p = p;
      this.p = Math.max(0, Math.min(this.p, this.T.n));
      if (this.group) {
        const g = this.group;
        this.group = null;
        if (insert) st.pendingUndo = g;
        else this.pushUndo(g.before, this.T.t, g.pos);
      }
      this.undoPos = null;
      st.text = this.T.t;
      if (this.isVisual()) {
        let a = Math.min(st.anchor, this.p), b = Math.max(st.anchor, this.p);
        if (mode === "visualLine") {
          a = this.T.ls(a);
          b = this.T.le(b);
        } else b = this.T.next(b);
        const back = this.p < st.anchor;
        this.s.select(a, b, back);
        const r = this.s.read();
        st.sel = { a: r.start, b: r.end };
        st.vp = this.p;
        st.pos = r.pos;
        return;
      }
      if (mode !== "insert" && !this.host.isTempNormal?.()) this.p = this.T.clamp(this.p);
      this.s.select(this.p, this.p, false);
      st.pos = this.p;
      st.sel = null;
    }

    // Where the block caret should be drawn: in visual mode it isn't the end of the selection.
    caret() {
      const s = this.host.surface();
      const st = s && this.states.get(s.el);
      return st && st.sel && this.isVisual() ? st.vp : null;
    }

    // ---- registers ----

    setRegister(name, text, type, op) {
      const r = { text, type };
      if (name === "_") return;
      if (name && /[A-Z]/.test(name)) {
        const k = name.toLowerCase();
        const old = this.registers[k];
        if (old) {
          const line = old.type === "line" || type === "line";
          this.registers[k] = {
            type: line ? "line" : "char",
            text: old.text + (line ? "\n" : "") + text,
          };
        } else this.registers[k] = r;
        this.registers['"'] = this.registers[k];
        return;
      }
      if (name && name !== '"') this.registers[name] = r;
      else if (op === "yank") this.registers["0"] = r;
      else if (type === "line" || text.includes("\n")) {
        for (let i = 9; i > 1; i--) {
          if (this.registers[i - 1]) this.registers[i] = this.registers[i - 1];
        }
        this.registers["1"] = r;
      } else this.registers["-"] = r;
      this.registers['"'] = r;
      if (op === "yank" || name === "+" || name === "*") {
        this.host.copy?.(type === "line" ? text + "\n" : text);
      }
    }
    getRegister(name) {
      return this.registers[name ? name.toLowerCase() : '"'] || null;
    }

    // ---- motions ----
    // Returns { p, kind: "ex" | "in" | "line" } or null when the motion fails.

    motion(id, n, has, args, op) {
      const { T, st } = this;
      let p = this.p;
      const vis = this.isVisual();
      const c = new Cur(T, p);
      const ex = (q) => ({ p: q, kind: "ex" });
      const inc = (q) => ({ p: q, kind: "in" });
      const big = id.startsWith("WORD");
      switch (id) {
        case "left": {
          const ls = T.ls(p);
          if (p === ls) return op ? ex(p) : null;
          while (n-- > 0 && p > ls) p = T.prev(p);
          return ex(p);
        }
        case "right": {
          const e = T.le(p);
          const max = op || vis || this.host.isTempNormal?.() ? e : T.last(p);
          if (p >= max && !op) return null;
          while (n-- > 0 && p < max) p = T.next(p);
          return ex(p);
        }
        // Space and Backspace also cross line ends.
        case "char_fwd":
        case "char_back":
          while (n-- > 0) {
            const q = id === "char_back" ? T.prev(p) : T.next(p);
            if (op || vis) p = q;
            else if (id === "char_back") p = T.eol(q) && !T.emptyLine(q) ? T.prev(q) : q;
            else p = T.eol(q) && !T.emptyLine(q) && q < T.n ? q + 1 : q;
          }
          if (!op) p = T.clamp(p);
          return p === this.p ? null : ex(p);
        case "up":
        case "down": {
          const to = this.lineBy(id === "down" ? n : -n);
          if (to == null) return null;
          if (st.want == null) st.want = T.col(p);
          const q = T.atCol(T.lineStart(to), st.want);
          return { p: vis && st.want === Infinity ? q : (T.clamp(q)), kind: "line", keep: true };
        }
        case "display_up":
        case "display_down": {
          const q = this.s.displayMove?.(p, id === "display_down" ? 1 : -1, n);
          if (q == null || q === p) {
            return this.motion(id === "display_down" ? "down" : "up", n, has, args, op);
          }
          return ex(vis || op ? q : T.clamp(q));
        }
        case "line_start":
          return ex(T.ls(p));
        case "first_non_blank":
          return ex(op ? T.firstNonBlank(p) : T.bol(p));
        case "first_non_blank_down":
        case "next_line_start":
        case "prev_line_start": {
          const d = id === "first_non_blank_down" ? n - 1 : id === "next_line_start" ? n : -n;
          const to = this.lineBy(d);
          if (to == null) return null;
          return { p: T.bol(T.lineStart(to)), kind: "line" };
        }
        case "line_end": {
          const to = this.lineBy(n - 1);
          if (to == null) return null;
          const s = T.lineStart(to);
          st.want = Infinity;
          return {
            p: op || vis ? T.le(s) : T.last(s),
            kind: op ? "ex" : "in",
            keep: true,
            eol: true,
          };
        }
        case "last_non_blank":
        case "last_non_blank_end": {
          const to = this.lineBy(n - 1);
          if (to == null) return null;
          const s = T.lineStart(to);
          let q = T.last(s);
          while (q > s && isSpace(T.t[q])) q = T.prev(q);
          return inc(q);
        }
        case "middle_of_line": {
          const s = T.ls(p);
          return ex(T.clamp(T.atCol(s, Math.floor(T.col(T.le(p)) / 2))));
        }
        case "column":
          return ex(T.clamp(T.atCol(T.ls(p), n - 1)));
        case "first_line":
        case "last_line": {
          const last = T.lineCount() - 1;
          const to = has ? Math.min(n - 1, last) : id === "first_line" ? 0 : last;
          this.jumpFrom = p;
          return { p: T.bol(T.lineStart(to)), kind: "line" };
        }
        case "word_start_fwd":
        case "WORD_start_fwd": {
          if (!c.fwdWord(n, big, !!op) && !op) return p < T.last(p) ? ex(T.last(p)) : null;
          if (!op && !vis) c.p = T.clamp(c.p);
          return ex(c.p);
        }
        case "word_end_fwd":
        case "WORD_end_fwd":
          if (!c.endWord(n, big, false, false)) {
            if (!op) return p === T.clamp(T.n) ? null : inc(T.clamp(T.n));
            return inc(T.clamp(T.n));
          }
          return inc(c.p);
        case "word_start_back":
        case "WORD_start_back":
          return { ...ex(c.p), failed: !c.backWord(n, big, false), p: c.p };
        case "word_end_back":
        case "WORD_end_back":
          return { ...inc(c.p), failed: !c.backEnd(n, big), p: c.p };
        case "find_next":
        case "till_next":
        case "find_prev":
        case "till_prev":
          this.lastFind = { id, char: args.char };
          return this.find(id, args.char, n, false);
        case "repeat_ft":
        case "repeat_ft_back": {
          if (!this.lastFind) return null;
          let f = this.lastFind.id;
          if (id === "repeat_ft_back") {
            f = f.endsWith("next") ? f.replace("next", "prev") : f.replace("prev", "next");
          }
          return this.find(f, this.lastFind.char, n, true);
        }
        case "match_pair": {
          if (has) {
            const to = Math.min(T.lineCount(), Math.ceil(n * T.lineCount() / 100)) - 1;
            return { p: T.bol(T.lineStart(to)), kind: "line" };
          }
          let i = p;
          while (!T.eol(i) && !PAIRS[T.t[i]] && !CLOSERS[T.t[i]]) i++;
          if (T.eol(i)) return null;
          const ch = T.t[i];
          const q = PAIRS[ch] ? findClose(T, i, ch, PAIRS[ch]) : findOpen(T, i, CLOSERS[ch], ch, 1);
          this.jumpFrom = p;
          return q < 0 ? null : inc(q);
        }
        case "paragraph_fwd": {
          let line = T.lineNo(p);
          const last = T.lineCount() - 1;
          const empty = (l) => T.emptyLine(T.lineStart(l));
          this.jumpFrom = p;
          while (n-- > 0) {
            let seen = false;
            for (let first = true;; first = false) {
              if (!empty(line)) seen = true;
              if (!first && seen && empty(line)) break;
              if (line === last) {
                if (n > 0) return null;
                const q = T.le(T.lineStart(line));
                return op || vis ? ex(q) : inc(T.last(q));
              }
              line++;
            }
          }
          return ex(T.lineStart(line));
        }
        case "paragraph_back": {
          let line = T.lineNo(p);
          const empty = (l) => T.emptyLine(T.lineStart(l));
          this.jumpFrom = p;
          while (n-- > 0) {
            let seen = false;
            for (let first = true;; first = false) {
              if (!empty(line)) seen = true;
              if (!first && seen && empty(line)) break;
              if (line === 0) {
                if (n > 0) return null;
                return ex(0);
              }
              line--;
            }
          }
          return ex(T.lineStart(line));
        }
        case "sentence_fwd":
        case "sentence_back": {
          const starts = sentenceSpans(T)
            .filter((s) => !s.blank || T.emptyLine(s.a)).map((s) => s.a);
          this.jumpFrom = p;
          const after = starts.filter((x) => x > p), before = starts.filter((x) => x < p);
          if (id === "sentence_fwd") return ex(after[n - 1] ?? (op ? T.n : T.clamp(T.n)));
          return p === 0 ? null : ex(before[before.length - n] ?? 0);
        }
        case "screen_top":
        case "screen_middle":
        case "screen_bottom": {
          const v = this.view();
          const to = id === "screen_top"
            ? Math.min(v.first + n - 1, v.last)
            : id === "screen_bottom"
            ? Math.max(v.last - n + 1, v.first)
            : Math.floor((v.first + v.last) / 2);
          return { p: T.bol(T.lineStart(to)), kind: "line" };
        }
        case "page_down":
        case "page_up":
        case "half_page_down":
        case "half_page_up":
        case "scroll_half_down":
        case "scroll_half_up": {
          const v = this.view();
          const rows = Math.max(1, v.last - v.first + 1);
          const step = id.startsWith("page") ? Math.max(1, rows - 2) : Math.max(1, rows >> 1);
          return this.motion(id.endsWith("down") ? "down" : "up", step * n, true, args, null);
        }
        case "scroll_down":
        case "scroll_up":
          this.s.scrollLines?.(id === "scroll_down" ? n : -n);
          return { p, kind: "ex", keep: true };
        case "scroll_center":
        case "scroll_top":
        case "scroll_bottom":
          this.s.scrollTo?.(id.slice(7), T.lineNo(p));
          return { p, kind: "ex", keep: true };
        case "mark_exact":
        case "mark_line": {
          const m = st.marks[args.char];
          if (m == null) return null;
          const q = Math.min(m, T.n);
          return id === "mark_exact" ? ex(q) : { p: T.bol(q), kind: "line" };
        }
        case "search_next":
        case "search_prev": {
          if (!this.search) return null;
          const fwd = (id === "search_next") === this.search.forward;
          let q = p;
          while (n-- > 0) {
            q = this.findPattern(this.search.re, q, fwd);
            if (q < 0) return null;
          }
          this.jumpFrom = p;
          return ex(q);
        }
      }
      return null;
    }

    // The line `d` lines away, stopping at the ends of the text. Null when already there.
    lineBy(d) {
      const line = this.T.lineNo(this.p), last = this.T.lineCount() - 1;
      if (d > 0 && line === last || d < 0 && line === 0) return null;
      return Math.max(0, Math.min(last, line + d));
    }

    view() {
      const last = this.T.lineCount() - 1;
      const v = this.s.visibleLines?.(last) || { first: 0, last };
      const first = Math.max(0, Math.min(v.first, last));
      return { first, last: Math.max(first, Math.min(v.last, last)) };
    }

    find(id, ch, n, repeating) {
      const { T } = this;
      const fwd = id.endsWith("next"), till = id.startsWith("till");
      const s = T.ls(this.p), e = T.le(this.p);
      let q = this.p;
      // ";" after "t" would otherwise never leave the character it stopped at.
      if (repeating && till && n === 1) {
        if (fwd && T.t.startsWith(ch, T.next(q))) q = T.next(q);
        else if (!fwd && q > s && T.t.startsWith(ch, T.prev(q))) q = T.prev(q);
      }
      while (n-- > 0) {
        q = fwd ? T.t.indexOf(ch, T.next(q)) : (q > s ? T.t.lastIndexOf(ch, q - 1) : -1);
        if (q < 0 || q >= e || q < s) return null;
      }
      if (till) q = fwd ? T.prev(q) : T.next(q);
      return { p: q, kind: fwd ? "in" : "ex" };
    }

    // ---- search ----

    compile(pattern, forceIgnore) {
      return VimCore.compile(pattern, forceIgnore ?? !/\p{Lu}/u.test(pattern));
    }

    // Vim's default ("magic") patterns: + ? | ( ) { } are plain characters unless escaped.
    static compile(pattern, ignoreCase) {
      let ignore = ignoreCase, out = "";
      for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i];
        if (c === "[") {
          const end = pattern.indexOf("]", i + (pattern[i + 1] === "^" ? 3 : 2));
          if (end < 0) out += "\\[";
          else {
            out += pattern.slice(i, end + 1).replace(/(?!^)\[/g, "\\[");
            i = end;
          }
        } else if (c !== "\\") out += /[+?|(){}\]\/]/.test(c) ? "\\" + c : c;
        else {
          const n = pattern[++i];
          if (n == null) out += "\\\\";
          else if (n === "c" || n === "C") ignore = n === "c";
          else if (n === "<") out += "\\b(?=\\w)";
          else if (n === ">") out += "\\b(?<=\\w)";
          else if (n === "=") out += "?";
          else if (/[+?|(){}]/.test(n)) out += n;
          else if (/[dDsSwWnt1-9]/.test(n)) out += "\\" + n;
          else if (n === "a") out += "[A-Za-z]";
          else out += /[.*[\]^$\\/]/.test(n) ? "\\" + n : n;
        }
      }
      const flags = "gmu" + (ignore ? "i" : "");
      try {
        return new RegExp(out, flags);
      } catch (_) {
        return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), flags);
      }
    }
    findPattern(re, p, forward) {
      const hits = [];
      re.lastIndex = 0;
      for (let m; (m = re.exec(this.T.t));) {
        hits.push(m.index);
        if (!m[0]) re.lastIndex++;
        if (hits.length > 100000) break;
      }
      if (!hits.length) return -1;
      if (forward) return hits.find((h) => h > p) ?? hits[0];
      return hits.filter((h) => h < p).pop() ?? hits[hits.length - 1];
    }
    // Called by the "/" prompt.
    searchFor(pattern, forward, forceIgnore) {
      if (!this.begin()) return false;
      if (pattern) {
        this.search = { pattern, forward, re: this.compile(pattern, forceIgnore) };
      } else if (this.search) this.search.forward = forward;
      else return false;
      const r = this.motion("search_next", 1, false, {}, null);
      if (!r) return false;
      this.recordJump();
      this.commit(r.p);
      return true;
    }
    searchWord(forward, n) {
      const { T } = this;
      let q = this.p;
      while (!T.eol(q) && T.cls(q) < 2) q++;
      if (T.eol(q)) return null;
      const w = wordObject(T, q, 1, false, false);
      const word = T.t.slice(w.a, w.b);
      const lit = word.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${lit}(?![\\p{L}\\p{N}_])`, "gu");
      this.search = { pattern: word, forward, re };
      let p = w.a;
      while (n-- > 0) p = this.findPattern(re, p, forward);
      return p;
    }

    // ---- jumps ----

    recordJump() {
      const from = this.jumpFrom;
      this.jumpFrom = null;
      if (from == null) return;
      const { st } = this;
      st.marks["'"] = st.marks["`"] = from;
      st.jumps.push(from);
      if (st.jumps.length > 100) st.jumps.shift();
      st.jump = st.jumps.length;
    }

    // ---- operators ----

    // Applies `op` to [a, b); for line-wise ranges a and b are any positions on the first/last line.
    operate(op, a, b, line, reg, opts = {}) {
      const { T } = this;
      if (line) {
        a = T.ls(a);
        b = T.le(b);
      }
      const text = T.t.slice(a, b);
      switch (op) {
        case "yank":
          this.setRegister(reg, text, line ? "line" : "char", "yank");
          return opts.at ?? a;
        case "delete":
          this.setRegister(reg, text, line ? "line" : "char", "delete");
          this.undoPos = a;
          if (!line) {
            this.edit(a, b, "");
            return this.T.clamp(a);
          }
          if (b < T.n) this.edit(a, b + 1, "");
          else if (a > 0) this.edit(a - 1, b, "");
          else this.edit(a, b, "");
          return this.T.bol(Math.min(a, this.T.n));
        case "change":
          this.setRegister(reg, text, line ? "line" : "char", "delete");
          this.undoPos = a;
          this.edit(a, b, "");
          this.enterInsert(a);
          return a;
        case "lowercase":
        case "uppercase":
        case "toggle_case": {
          const f = op === "lowercase"
            ? (s) => s.toLowerCase()
            : op === "uppercase"
            ? (s) => s.toUpperCase()
            : toggled;
          this.undoPos = opts.at ?? a;
          this.edit(a, b, f(text));
          return opts.at ?? a;
        }
        case "indent":
        case "dedent": {
          const n = opts.levels || 1;
          const out = this.lines(a, b, (l) => {
            if (op === "indent") return l ? (l[0] === "\t" ? "\t" : SHIFT).repeat(n) + l : l;
            for (let i = 0; i < n; i++) l = l.replace(/^(\t| {1,2})/, "");
            return l;
          });
          this.undoPos = T.ls(a);
          this.edit(T.ls(a), T.le(b), out);
          return this.T.bol(T.ls(a));
        }
        case "reindent": {
          const s = T.ls(a);
          const above = s > 0 ? T.t.slice(T.ls(s - 1), s - 1) : "";
          const pad = /^[ \t]*/.exec(above)[0];
          this.undoPos = s;
          this.edit(s, T.le(b), this.lines(a, b, (l) => l.trim() ? pad + l.trimStart() : ""));
          return this.T.bol(s);
        }
        case "reflow":
        case "format": {
          const s = T.ls(a), e = T.le(b);
          const out = T.t.slice(s, e).split(/(\n[ \t]*\n[\s]*)/)
            .map((x, i) => i % 2 ? x : x.replace(/[ \t]*\n[ \t]*/g, " ")).join("");
          this.undoPos = s;
          this.edit(s, e, out);
          return op === "reflow" ? Math.min(this.p, this.T.n) : this.T.bol(s + out.length);
        }
      }
      return this.p;
    }
    lines(a, b, f) {
      return this.T.t.slice(this.T.ls(a), this.T.le(b)).split("\n").map(f).join("\n");
    }

    object(o, count) {
      const { T, p } = this;
      const around = o.id[0] === "a";
      switch (o.id[1]) {
        case "w":
          return wordObject(T, p, count, around, false);
        case "W":
          return wordObject(T, p, count, around, true);
        case "p":
          return paragraphObject(T, p, count, around);
        case "s":
          return sentenceObject(T, p, count, around);
        case "t":
          return tagObject(T, p, count, around);
        case '"':
        case "'":
        case "`":
          return quoteObject(T, p, o.id[1], around, count);
      }
      const open = { b: "(", ")": "(", B: "{", "}": "{", "]": "[", ">": "<" }[o.id[1]] || o.id[1];
      const close = PAIRS[open] || (open === "<" ? ">" : null);
      return close ? blockObject(T, p, open, close, count, around) : null;
    }

    operatorMotion(r) {
      const { T } = this;
      const op = r.operator;
      const n = Math.min(10000, r.count * (r.opCount || 1));
      let id = r.motion.id;
      const start = this.p;
      let m;
      if (op === "change" && /^(word|WORD)_start_fwd$/.test(id) && T.cls(start) !== 0) {
        const c = new Cur(T, start);
        if (!c.endWord(n, id[0] === "W", true, false)) c.p = T.last(T.n);
        m = { p: c.p, kind: "in" };
      } else m = this.motion(id, n, r.hasCount, r.motion.args || {}, op);
      this.jumpFrom = null;
      this.st.want = null;
      if (m?.failed) this.p = m.p; // As in Vim, the caret moves but nothing is changed.
      if (!m || m.failed) return false;
      let a = Math.min(start, m.p), b = Math.max(start, m.p);
      let line = m.kind === "line";
      if (!line) {
        if (m.kind === "in") b = T.eol(b) ? b : T.next(b);
        else if (b > a && !m.eol && b > 0 && T.t[b - 1] === "\n") {
          // An exclusive motion that ends in the first column stops at the end of the line above,
          // and covers whole lines when it also started at or before the first non-blank.
          b--;
          if (a <= T.firstNonBlank(a)) line = true;
        }
      }
      const linewiseOp = ["indent", "dedent", "reindent", "reflow", "format"].includes(op);
      if (a === b && !line && !linewiseOp && op !== "change") {
        return true;
      }
      if (!line && op === "delete") line = this.becomesLines(a, b);
      const at = op === "yank" && line
        ? (id === "first_non_blank_down" ? start : Math.min(m.p, start))
        : line && /case$/.test(op)
        ? a
        : undefined;
      this.commitOp(
        op,
        this.operate(op, a, linewiseOp && !line ? Math.max(a, b - 1) : b, line, r.register, { at }),
      );
      return true;
    }

    // Vim deletes whole lines when a multi-line range starts in the indent and nothing follows it.
    becomesLines(a, b) {
      const { T } = this;
      return T.t.slice(a, b).includes("\n") && a <= T.firstNonBlank(a) &&
        /^[ \t]*$/.test(T.t.slice(b, T.le(b)));
    }

    commitOp(op, p) {
      this.commit(p, { insert: op === "change" });
    }

    operatorObject(r) {
      const n = Math.min(1000, r.count * (r.opCount || 1));
      const o = this.object(r.textobj, n);
      if (!o) return false;
      let { a, b } = o;
      let line = !!o.line;
      if (a >= b && !line) {
        if (r.operator !== "change") {
          this.commit(this.T.clamp(a));
          return true;
        }
      }
      if (!line && r.operator === "delete") line = this.becomesLines(a, b);
      this.commitOp(r.operator, this.operate(r.operator, a, b, line, r.register));
      return true;
    }

    operatorSelf(r) {
      const { T } = this;
      const n = Math.min(10000, r.count * (r.opCount || 1));
      const first = T.lineNo(this.p);
      const to = first + n - 1;
      const last = T.lineCount() - 1;
      if (n > 1 && first === last) return false;
      const b = T.lineStart(Math.min(to, last));
      const at = r.operator === "yank"
        ? this.p
        : /case$/.test(r.operator)
        ? (n > 1 ? this.p : Math.min(this.p, T.bol(this.p)))
        : undefined;
      this.commitOp(r.operator, this.operate(r.operator, this.p, b, true, r.register, { at }));
      return true;
    }

    // ---- insert mode ----

    enterInsert(p, { replace = false } = {}) {
      this.p = p;
      this.st.insert = { text: this.T.t, p, replace };
      this.host.setReplaceMode?.(replace);
      this.host.setMode("insert");
    }

    // What was typed since insert mode began, as an edit relative to where it began.
    typed() {
      const ins = this.st.insert;
      if (!ins) return null;
      const before = ins.text, after = this.T.t;
      let a = 0;
      const max = Math.min(before.length, after.length, ins.p);
      while (a < max && before[a] === after[a]) a++;
      let z = 0;
      while (
        z < before.length - a && z < after.length - a &&
        before[before.length - 1 - z] === after[after.length - 1 - z]
      ) z++;
      // Prefer to explain the change as text inserted at the starting point.
      const tail = before.slice(ins.p);
      if (after.endsWith(tail) && before.slice(0, a) === after.slice(0, a)) z = tail.length;
      return {
        back: ins.p - a,
        del: Math.max(0, before.length - z - ins.p),
        text: after.slice(a, Math.max(a, after.length - z)),
      };
    }

    // Esc: repeat the insert if it had a count, record it for ".", and step left.
    leaveInsert(stay = false) {
      const { st } = this;
      const ins = st.insert;
      let p = this.p;
      if (ins) {
        const t = this.typed();
        const times = ins.count || 1;
        if (t && t.text && times > 1) {
          this.group = st.pendingUndo || { before: ins.text, pos: ins.p };
          const unit = ins.line ? "\n" + t.text : t.text;
          this.edit(p, p, unit.repeat(times - 1));
          p += unit.length * (times - 1);
          st.pendingUndo = this.group;
          this.group = null;
        }
        if (!this.replaying && ins.change) {
          ins.change.typed = t;
          this.lastChange = ins.change;
        }
        const g = st.pendingUndo || { before: ins.text, pos: ins.p };
        this.pushUndo(g.before, this.T.t, g.pos);
        if (this.macroRecording && t && !this.replaying) {
          // Typing isn't fed through the parser, so keep it alongside the recorded keys.
          this.macroKeys.splice(Math.max(0, this.macroKeys.length - 1), 0, { typed: t });
        }
      }
      st.insert = null;
      st.pendingUndo = null;
      st.marks["^"] = p;
      this.host.setReplaceMode?.(false);
      this.host.setMode("normal");
      this.commit(stay ? p : p > this.T.ls(p) ? this.T.prev(p) : p);
    }

    applyTyped(t) {
      if (!t) return;
      const a = Math.max(0, this.p - t.back);
      this.edit(a, Math.min(this.T.n, this.p + t.del), t.text);
      this.p = a + t.text.length;
    }

    insertCommand(id, r) {
      const { T } = this;
      let p = this.p;
      const n = r.count || 1;
      let replace = false, line = false;
      switch (id) {
        case "insert_before":
          break;
        case "insert_start_line":
          p = T.firstNonBlank(p);
          break;
        case "append_after":
          p = T.eol(p) ? p : T.next(p);
          break;
        case "append_end_line":
          p = T.le(p);
          break;
        case "open_below":
        case "open_above":
          if (this.s.singleLine) {
            p = id === "open_below" ? T.n : 0;
            break;
          }
          this.undoPos = p;
          p = id === "open_below" ? T.le(p) : T.ls(p);
          this.edit(p, p, "\n");
          if (id === "open_below") p++;
          line = true;
          break;
        case "replace_mode":
          replace = true;
          break;
      }
      this.enterInsert(p, { replace });
      Object.assign(this.st.insert, { count: n, line });
      this.commit(p, { insert: true });
      if (line) this.st.insert.text = this.T.t;
    }

    // ---- put ----

    put(r, before, { stay = false, indent = false } = {}) {
      const reg = this.getRegister(r.register);
      if (!reg || (!reg.text && reg.type !== "line")) return false;
      const { T } = this;
      const n = Math.min(r.count || 1, 1000);
      let text = reg.text;
      if (this.s.singleLine) text = text.replace(/\n+/g, " ");
      if (reg.type === "line" && !this.s.singleLine) {
        if (indent) {
          const pad = /^[ \t]*/.exec(T.t.slice(T.ls(this.p)))[0];
          const own = /^[ \t]*/.exec(text)[0];
          text = text.split("\n").map((l) =>
            l ? pad + (l.startsWith(own) ? l.slice(own.length) : l.trimStart()) : l
          ).join("\n");
        }
        const block = Array(n).fill(text).join("\n");
        this.undoPos = this.p;
        let at;
        if (before) {
          at = T.ls(this.p);
          this.edit(at, at, block + "\n");
        } else {
          at = T.le(this.p) + 1;
          this.edit(at - 1, at - 1, "\n" + block);
        }
        this.commit(stay ? Math.min(at + block.length + 1, this.T.n) : this.T.bol(at));
        return true;
      }
      const at = before || T.eol(this.p) ? this.p : T.next(this.p);
      const s = text.repeat(n);
      this.undoPos = this.p;
      this.edit(at, at, s);
      this.commit(stay ? at + s.length : text.includes("\n") ? at : this.T.prev(at + s.length));
      return true;
    }

    // ---- visual mode ----

    selectedLines() {
      const { a, b, line } = this.visualRange();
      return [this.T.lineNo(a), this.T.lineNo(line ? b : Math.max(a, b - 1))];
    }
    visualRange() {
      const { T, st } = this;
      let a = Math.min(st.anchor, this.p), b = Math.max(st.anchor, this.p);
      const line = this.mode() === "visualLine";
      if (!line) b = T.next(b);
      return { a, b, line };
    }
    leaveVisual() {
      const { st } = this;
      if (this.isVisual()) {
        st.lastVisual = { anchor: st.anchor, p: this.p, mode: this.mode() };
        st.marks["<"] = Math.min(st.anchor, this.p);
        st.marks[">"] = Math.max(st.anchor, this.p);
      }
      st.sel = null;
      this.host.setMode("normal");
    }

    visualCommand(id, r) {
      const { T } = this;
      const v = this.visualRange();
      const { a, b, line } = v;
      const n = r.count || 1;
      const lastLine = T.lineNo(line ? b : Math.max(a, b - 1));
      const shape = {
        line,
        lines: lastLine - T.lineNo(a),
        chars: T.t.slice(T.ls(Math.max(a, b - 1)) > a ? T.ls(b - 1) : a, b).length,
      };
      const op = {
        visual_yank: "yank",
        visual_delete: "delete",
        visual_delete_char: "delete",
        visual_change: "change",
        visual_substitute: "change",
        visual_indent: "indent",
        visual_dedent: "dedent",
        visual_toggle_case: "toggle_case",
        visual_lowercase: "lowercase",
        visual_uppercase: "uppercase",
        visual_reindent: "reindent",
        visual_format: "format",
      }[id];
      if (op) {
        const back = this.p < T.ls(this.st.anchor);
        this.leaveVisual();
        const lineOp = /indent|dedent|format/.test(op);
        const e = lineOp && !line ? Math.max(a, b - 1) : b;
        const at = op === "yank" || /case$/.test(op) ? (line && !back ? T.ls(a) : a) : undefined;
        this.commitOp(op, this.operate(op, a, e, line, r.register, { at, levels: n }));
        this.record(r, { shape });
        return;
      }
      switch (id) {
        case "visual_other_end": {
          const t = this.st.anchor;
          this.st.anchor = this.p;
          this.commit(t);
          return;
        }
        case "visual_paste":
        case "visual_paste_before": {
          const reg = this.getRegister(r.register);
          if (!reg) return;
          this.leaveVisual();
          const old = T.t.slice(line ? T.ls(a) : a, line ? T.le(b) : b);
          const count = Math.min(n, 1000);
          let text = Array(count).fill(reg.text).join(reg.type === "line" ? "\n" : "");
          const s = line ? T.ls(a) : a, e = line ? T.le(b) : b;
          let p;
          if (reg.type === "line" && !line && !this.s.singleLine) {
            text = "\n" + text + "\n";
            p = s + 1;
          } else if (this.s.singleLine) text = text.replace(/\n+/g, " ");
          this.undoPos = s;
          this.edit(s, e, text);
          if (id === "visual_paste") {
            this.setRegister(null, old, line ? "line" : "char", "delete");
          }
          if (p == null) {
            p = line || reg.type === "line"
              ? this.T.bol(s)
              : text.includes("\n")
              ? s
              : Math.max(s, this.T.prev(s + text.length));
          } else p = this.T.bol(p);
          this.commit(p);
          this.record(r, { shape });
          return;
        }
        case "visual_join":
        case "visual_join_no_space": {
          this.leaveVisual();
          const lines = lastLine - T.lineNo(a) + 1;
          this.p = a;
          if (!this.join(Math.max(2, lines), id === "visual_join")) {
            return this.commit(line ? T.ls(a) : a);
          }
          this.record(r, { shape });
          return;
        }
        case "visual_replace_char": {
          const ch = r.command.args.char;
          this.leaveVisual();
          const s = line ? T.ls(a) : a, e = line ? T.le(b) : b;
          let out = "";
          for (let i = s; i < e; i = T.next(i)) out += T.t[i] === "\n" ? "\n" : ch;
          this.undoPos = s;
          this.edit(s, e, out);
          this.commit(s);
          this.record(r, { shape });
          return;
        }
        case "visual_mode":
        case "visual_line_mode": {
          const m = id === "visual_mode" ? "visual" : "visualLine";
          if (this.mode() === m) {
            this.leaveVisual();
            this.commit();
          } else {
            this.host.setMode(m);
            this.commit();
          }
          return;
        }
      }
    }

    visualObject(r) {
      const { T, st } = this;
      const fresh = st.anchor === this.p;
      const save = this.p;
      if (!fresh && this.p > st.anchor && this.p < T.n) this.p = T.next(this.p);
      let o = this.object(r.textobj, r.count || 1);
      this.p = save;
      if (!o) return;
      // Selecting a bracket block again grows to the enclosing one.
      if (!fresh && (o.block || /[()[\]{}<>bBt]/.test(r.textobj.id[1]))) {
        const cur = this.visualRange();
        for (let n = 1; o && n < 50 && !(o.a < cur.a || o.b > cur.b); n++) {
          o = this.object(r.textobj, n);
        }
        if (!o) return;
        st.anchor = o.a;
      } else if (fresh || o.a < st.anchor) st.anchor = o.a;
      if (o.b <= o.a && !o.line) return;
      if (o.line) this.host.setMode("visualLine");
      this.commit(o.line ? o.b : T.prev(o.b));
    }

    // ---- other commands ----

    join(count, space) {
      const { T } = this;
      const s = T.ls(this.p);
      if (T.le(s) === T.n) {
        if (count > 2) this.p = s;
        return false;
      }
      count = Math.min(count, T.lineCount() - T.lineNo(s));
      let e = s;
      for (let i = 1; i < count; i++) e = T.le(e) + 1;
      e = T.le(e);
      const lines = T.t.slice(s, e).split("\n");
      let out = lines[0], at = out.length, before = lines[0];
      for (const l of lines.slice(1)) {
        at = out.length;
        if (!space) out += l;
        else {
          const rest = l.replace(/^[ \t]+/, "");
          out += (rest && rest[0] !== ")" && out && !before.endsWith(" ") ? " " : "") + rest;
          before = rest;
        }
      }
      this.undoPos = this.p;
      this.edit(s, e, out);
      this.commit(s + at);
      return true;
    }

    increment(d) {
      const { T } = this;
      const s = T.ls(this.p), line = T.t.slice(s, T.le(this.p));
      const col = this.p - s;
      for (const m of line.matchAll(/-?\d+/g)) {
        if (m.index + m[0].length <= col) continue;
        let num = m[0], a = s + m.index;
        const width = /^-?0\d/.test(num) ? num.replace("-", "").length : 0;
        const v = BigInt(num) + BigInt(d);
        const abs = (v < 0n ? -v : v).toString().padStart(width, "0");
        const out = (v < 0n ? "-" : "") + abs;
        this.undoPos = this.p;
        this.edit(a, a + num.length, out);
        this.commit(a + out.length - 1);
        return true;
      }
      return false;
    }

    undo() {
      const { st } = this;
      const e = st.undo.pop();
      if (!e) return false;
      st.redo.push(e);
      this.restore(e.after, e.before);
      const T = this.T;
      const at = this.firstDiff(e.before, e.after);
      // Vim returns to the remembered column on the changed line, or to its first non-blank.
      const same = T.lineNo(Math.min(e.pos, T.n)) === T.lineNo(Math.min(at, T.n));
      this.commit(same ? e.pos : T.bol(Math.min(at, T.n)));
      return true;
    }
    redo() {
      const { st } = this;
      const e = st.redo.pop();
      if (!e) return false;
      st.undo.push(e);
      this.restore(e.before, e.after, true);
      const T = this.T;
      const at = Math.min(this.firstDiff(e.before, e.after), T.n);
      const same = T.lineNo(Math.min(e.pos, T.n)) === T.lineNo(at);
      this.commit(same ? e.pos : T.bol(at));
      return true;
    }
    firstDiff(a, b) {
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return i;
    }
    restore(from, to, redo) {
      if (this.s.restore?.(from, to, redo)) {
        this.T = new Text(this.s.read().text);
        return;
      }
      const cur = this.s.read().text;
      const a = this.firstDiff(cur, to);
      let z = 0;
      while (
        z < cur.length - a && z < to.length - a && cur[cur.length - 1 - z] === to[to.length - 1 - z]
      ) z++;
      this.T = new Text(this.s.splice(a, cur.length - z, to.slice(a, to.length - z)));
    }

    record(result, extra = {}) {
      if (this.replaying) return;
      this.lastChange = { result, ...extra };
      if (this.st.insert) this.st.insert.change = this.lastChange;
    }

    repeatLast(count, has) {
      const c = this.lastChange;
      if (!c) return;
      this.replaying = true;
      try {
        let r = c.result;
        if (has) {
          r = { ...r, count, opCount: undefined, hasCount: true };
          c.result = r;
        }
        if (c.shape) this.selectShape(c.shape);
        const insertsBefore = this.st.insert;
        this.dispatch(r);
        if (this.mode() === "insert" && this.st.insert && this.st.insert !== insertsBefore) {
          const pending = this.st.pendingUndo;
          this.group = pending || { before: this.st.insert.text, pos: this.st.insert.p };
          this.applyTyped(c.typed);
          this.st.pendingUndo = this.group;
          this.group = null;
          this.leaveInsert();
        }
      } finally {
        this.replaying = false;
      }
    }

    selectShape(s) {
      const { T } = this;
      this.st.anchor = this.p;
      const last = Math.min(T.lineCount() - 1, T.lineNo(this.p) + s.lines);
      const start = T.lineStart(last);
      this.p = s.line
        ? start
        : Math.min(T.le(start), (s.lines ? start : this.p) + Math.max(0, s.chars - 1));
      this.host.setMode(s.line ? "visualLine" : "visual");
      this.st.sel = null;
    }

    // ---- dispatch ----

    exec(result) {
      if (!result || !result.kind || !this.begin()) return;
      this.group = null;
      this.undoPos = null;
      this.jumpFrom = null;
      this.dispatch(result);
    }

    dispatch(r) {
      switch (r.kind) {
        case "motion": {
          const m = this.motion(r.motion.id, r.count || 1, r.hasCount, r.motion.args || {}, null);
          if (!m) {
            this.jumpFrom = null;
            this.commit(null, { keepWant: true });
            return;
          }
          if (r.motion.id !== "repeat_ft") this.recordJump();
          this.commit(m.p, { keepWant: m.keep });
          return;
        }
        case "operator_motion":
          if (this.operatorMotion(r)) this.recordOp(r);
          else this.commit();
          return;
        case "operator_self":
          if (this.operatorSelf(r)) this.recordOp(r);
          else this.commit();
          return;
        case "operator_textobj":
          if (this.operatorObject(r)) this.recordOp(r);
          else this.commit();
          return;
        case "visual_textobj":
          this.visualObject(r);
          return;
        case "command":
          if (r.command.modes && !r.command.modes.includes(this.mode())) return;
          this.command(r.command.id, r);
      }
    }
    recordOp(r) {
      if (r.operator !== "yank") this.record(r);
    }

    command(id, r) {
      const { T, st } = this;
      const n = Math.min(10000, r.count || 1);
      const args = r.command.args || {};
      const as = (motion, operator, extra = {}) =>
        this.dispatch({
          ...r,
          kind: "operator_motion",
          operator,
          motion: { id: motion },
          ...extra,
        });

      if (
        this.isVisual() &&
        (id.startsWith("visual_") || id === "visual_mode" || id === "visual_line_mode")
      ) return this.visualCommand(id, r);

      switch (id) {
        case "insert_before":
        case "insert_start_line":
        case "append_after":
        case "append_end_line":
        case "open_below":
        case "open_above":
        case "replace_mode":
          this.insertCommand(id, r);
          this.record(r);
          return;
        case "insert_replace_char": {
          // Overtype one character; past the end of the line it just appends.
          const p = this.p;
          this.edit(p, T.eol(p) ? p : T.next(p), args.char);
          this.group = null;
          this.commit(p + args.char.length, { insert: true });
          return;
        }
        case "delete_char":
          return as("right", "delete");
        case "delete_char_back":
          if (this.p === T.ls(this.p)) return this.commit();
          return as("left", "delete");
        case "substitute_char":
          return as("right", "change");
        case "substitute_line":
          return this.dispatch({ ...r, kind: "operator_self", operator: "change" });
        case "change_to_eol":
          return as("line_end", "change");
        case "delete_to_eol":
          return as("line_end", "delete");
        case "yank_to_eol":
          // "Y" is "yy" in Vim, but this extension has always yanked to the end of the line, which
          // is also Neovim's default.
          return as("line_end", "yank");
        case "replace_char": {
          let e = this.p;
          for (let i = 0; i < n; i++) {
            if (T.eol(e)) return this.commit();
            e = T.next(e);
          }
          this.undoPos = this.p;
          const p = this.p;
          this.edit(p, e, args.char === "\n" ? "\n" : args.char.repeat(n));
          this.commit(args.char === "\n" ? p + 1 : p + args.char.length * (n - 1));
          this.record(r);
          return;
        }
        case "toggle_case_char": {
          let e = this.p;
          for (let i = 0; i < n && !T.eol(e); i++) e = T.next(e);
          if (e === this.p) return this.commit();
          this.undoPos = this.p;
          const out = toggled(T.t.slice(this.p, e));
          const p = this.p;
          this.edit(p, e, out);
          this.commit(p + out.length);
          this.record(r);
          return;
        }
        case "join_lines":
        case "join_lines_no_space":
          if (this.join(Math.max(2, n), id === "join_lines")) this.record(r);
          else this.commit();
          return;
        case "paste_after":
        case "paste_before":
        case "paste_after_cursor_stay":
        case "paste_before_cursor_stay":
        case "paste_adjust_indent": {
          const ok = this.put(r, id.startsWith("paste_before"), {
            stay: id.endsWith("cursor_stay"),
            indent: id === "paste_adjust_indent",
          });
          if (ok) this.record(r);
          return;
        }
        case "increment":
        case "decrement":
          if (this.increment(id === "increment" ? n : -n)) this.record(r);
          return;
        case "undo":
        case "undo_line":
          for (let i = 0; i < n && this.undo(); i++);
          return;
        case "redo":
          for (let i = 0; i < n && this.redo(); i++);
          return;
        case "repeat":
          return this.repeatLast(n, r.hasCount);
        case "visual_mode":
        case "visual_line_mode":
          st.anchor = this.p;
          st.sel = null;
          this.host.setMode(id === "visual_mode" ? "visual" : "visualLine");
          if (n > 1 && id === "visual_mode") {
            for (let i = 1; i < n && !T.eol(this.p); i++) this.p = T.next(this.p);
          } else if (n > 1) {
            this.p = T.lineStart(Math.min(T.lineCount(), T.lineNo(this.p) + n) - 1);
          }
          this.commit();
          return;
        case "visual_reselect": {
          const v = st.lastVisual;
          if (!v) return;
          st.anchor = Math.min(v.anchor, T.n);
          st.sel = null;
          this.host.setMode(v.mode);
          this.commit(Math.min(v.p, T.n));
          return;
        }
        case "search_next":
        case "search_prev":
          return this.dispatch({ ...r, kind: "motion", motion: { id } });
        case "search_word_forward":
        case "search_word_backward": {
          this.jumpFrom = this.p;
          const p = this.searchWord(id === "search_word_forward", n);
          if (p == null || p < 0) return;
          this.recordJump();
          this.commit(p);
          return;
        }
        case "open_command_line":
          this.host.openPrompt?.(":");
          if (this.isVisual()) {
            this.leaveVisual();
            this.commit(this.T.clamp(this.p));
          }
          return;
        case "search_forward":
        case "search_backward":
          this.host.openPrompt?.(id === "search_forward" ? "/" : "?");
          return;
        case "set_mark":
          st.marks[args.char] = this.p;
          return;
        case "jump_mark":
        case "goto_mark_line":
        case "jump_prev_pos":
        case "goto_prev_context":
        case "jump_last_change":
        case "jump_last_edit_pos":
        case "jump_last_exit": {
          const key = { jump_prev_pos: "`", goto_prev_context: "`", jump_last_exit: "^" }[id] ||
            args.char;
          const p = id.startsWith("jump_last_") && id !== "jump_last_exit"
            ? st.changes[st.changes.length - 1]
            : st.marks[key];
          if (p == null) return;
          this.jumpFrom = this.p;
          this.recordJump();
          const q = Math.min(p, T.n);
          this.commit(id.startsWith("goto") ? T.bol(q) : q);
          return;
        }
        case "jump_older":
        case "jump_newer": {
          if (id === "jump_older") {
            if (st.jump <= 0) return;
            if (st.jump === st.jumps.length) st.jumps.push(this.p);
            st.jump--;
          } else {
            if (st.jump >= st.jumps.length - 1) return;
            st.jump++;
          }
          this.commit(Math.min(st.jumps[st.jump], T.n));
          return;
        }
        case "change_prev":
        case "change_next": {
          const to = st.change + (id === "change_prev" ? -1 : 1);
          if (to < 0 || to >= st.changes.length) return;
          st.change = to;
          this.commit(Math.min(st.changes[to], T.n));
          return;
        }
        case "start_macro_recording":
          this.macroRecording = args.char;
          this.macroKeys = [];
          this.host.message?.("recording @" + args.char);
          return;
        case "stop_macro_recording": {
          if (!this.macroRecording) return;
          this.macros[this.macroRecording] = this.macroKeys;
          this.macroKeys = [];
          this.macroRecording = null;
          return;
        }
        case "play_macro": {
          const name = args.char === "@" ? this.lastMacro : args.char;
          const keys = this.macros[name];
          if (!keys || this.playing > 20) return;
          this.lastMacro = name;
          this.playing = (this.playing || 0) + 1;
          try {
            for (let i = 0; i < Math.min(n, 1000); i++) {
              for (const k of keys) {
                if (typeof k === "string") this.host.feedKey(k);
                else if (this.begin()) {
                  this.applyTyped(k.typed);
                  this.st.pendingUndo ||= this.group;
                  this.group = null;
                  this.commit(null, { insert: true });
                }
              }
            }
          } finally {
            this.playing--;
          }
          return;
        }
        case "open_overlay":
          this.host.openOverlay?.();
          return;
        case "focus_next":
          this.host.focusNext?.();
          return;

        // Insert mode.
        case "insert_delete_char_back":
        case "insert_delete_word":
        case "insert_delete_line": {
          let a = this.p;
          const s = T.ls(a);
          if (a === s) a = Math.max(0, a - 1);
          else if (id === "insert_delete_char_back") a = T.prev(a);
          else if (id === "insert_delete_line") a = s;
          else {
            while (a > s && isSpace(T.t[a - 1])) a = T.prev(a);
            if (a > s) {
              const k = T.cls(T.prev(a));
              while (a > s && T.cls(T.prev(a)) === k) a = T.prev(a);
            }
          }
          this.edit(a, this.p, "");
          this.keepInsertGroup();
          this.commit(a, { insert: true });
          return;
        }
        case "insert_line_break":
        case "insert_register": {
          const reg = this.getRegister(args.char);
          const text = id === "insert_line_break"
            ? "\n"
            : reg
            ? reg.text + (reg.type === "line" ? "\n" : "")
            : "";
          if (!text) return;
          const p = this.p;
          this.edit(p, p, text);
          this.keepInsertGroup();
          this.commit(p + text.length, { insert: true });
          return;
        }
        case "insert_indent":
        case "insert_dedent": {
          const s = T.ls(this.p);
          const del = id === "insert_dedent" ? /^(\t| {1,2})?/.exec(T.t.slice(s))[0].length : 0;
          const add = id === "insert_indent" ? SHIFT : "";
          const p = Math.max(s, this.p - del + add.length);
          this.edit(s, s + del, add);
          this.keepInsertGroup();
          this.commit(p, { insert: true });
          return;
        }
        case "insert_temp_normal":
          this.host.setTempNormal?.(true);
          this.leaveInsert(true);
          return;
        case "exit_insert":
        case "exit_insert_ctrl_c":
          return this.leaveInsert();
      }
      if (id.startsWith("exit_")) {
        if (this.mode() === "insert") return this.leaveInsert();
        this.leaveVisual();
        this.commit();
      }
    }

    // Edits made by insert-mode commands belong to the undo step of the whole insert.
    keepInsertGroup() {
      if (this.st.insert) {
        this.st.pendingUndo ||= { before: this.st.insert.text, pos: this.st.insert.p };
      }
      this.group = null;
    }

    // Insert mode was entered some other way (clicking into the field, returning from Ctrl-O).
    noteInsert() {
      const s = this.host.surface();
      if (!s || this.states.get(s.el)?.insert || !this.begin()) return;
      this.st.insert = { text: this.T.t, p: this.p };
    }
    // The field lost focus: whatever was typed is one undo step.
    noteBlur(el) {
      const st = this.states.get(el);
      if (!st || !st.insert) return;
      st.text = (st.pendingUndo || st.insert).before ?? st.insert.text;
      st.insert = null;
      st.pendingUndo = null;
    }

    // ---- ":" commands ----

    exGotoLine(n) {
      if (!this.begin()) return;
      this.jumpFrom = this.p;
      this.recordJump();
      this.commit(this.T.bol(this.T.lineStart(Math.max(0, n - 1))));
    }
    // The replacement of ":s": & and \0 are the match, \1 to \9 the groups, \n and \r a line break.
    static expand(rep, m) {
      return rep.replace(
        /\\(.)|&/gs,
        (all, c) =>
          all === "&"
            ? m[0]
            : /\d/.test(c)
            ? (typeof m[c] === "string" ? m[c] : "")
            : { n: "\n", r: "\n", t: "\t" }[c] ?? c,
      );
    }
    static sortLines(lines, flags) {
      const num = (l) => parseFloat(/-?\d+(\.\d+)?/.exec(l)?.[0] ?? "-Infinity");
      let out = [...lines].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      if (/n/.test(flags)) out = [...lines].sort((a, b) => num(a) - num(b) || 0);
      if (/i/.test(flags)) out = [...lines].sort((a, b) => a.localeCompare(b));
      if (/u/.test(flags)) out = [...new Set(out)];
      return /!/.test(flags) ? out.reverse() : out;
    }
    // The first and last line of "%", "3", "2,5", ".,$", ".,+3" or "'a,'b".
    lineRange(range, whole = false) {
      const { T } = this, last = T.lineCount() - 1, here = T.lineNo(this.p);
      if (range === "%" || !range && whole) return [0, last];
      const line = (address) => {
        const m = /^(\d+|\.|\$|'.)?([+-]\d*)?$/.exec(address.trim());
        if (!m) return NaN;
        const mark = m[1]?.[0] === "'" ? this.st.marks[m[1][1]] : null;
        const base = !m[1] || m[1] === "."
          ? here
          : m[1] === "$"
          ? last
          : mark != null
          ? T.lineNo(mark)
          : parseInt(m[1], 10) - 1;
        const by = m[2] ? (/\d/.test(m[2]) ? parseInt(m[2], 10) : m[2] === "+" ? 1 : -1) : 0;
        return Math.max(0, Math.min(last, base + by));
      };
      const [x, y] = String(range || ".").split(",").map(line);
      return [Math.min(x, y ?? x), Math.max(x, y ?? x)];
    }

    // What the ":" commands change, as separate edits so that the text between keeps its formatting.
    substituteEdits({ pat, rep, range, global, ignorecase }) {
      const { T } = this;
      const re = this.compile(String(pat || ""), !!ignorecase);
      const [from, to] = this.lineRange(range);
      const edits = [];
      for (let no = from; no <= to; no++) {
        const start = T.lineStart(no);
        for (const m of T.t.slice(start, T.le(start)).matchAll(re)) {
          const a = start + m.index;
          edits.push({ a, b: a + m[0].length, str: VimCore.expand(String(rep || ""), m) });
          if (!global) break;
        }
      }
      return edits;
    }
    globalDeleteEdits(pattern) {
      const { T } = this;
      const re = new RegExp(this.compile(pattern, false).source, "u");
      const gone = [], edits = [];
      for (let no = 0; no < T.lineCount(); no++) {
        gone.push(re.test(T.t.slice(T.lineStart(no), T.le(T.lineStart(no)))));
      }
      for (let no = 0; no < gone.length; no++) {
        if (!gone[no]) continue;
        const first = no;
        while (gone[no + 1]) no++;
        const a = T.lineStart(first), b = T.le(T.lineStart(no));
        edits.push({ a: b < T.n ? a : Math.max(0, a - 1), b: b < T.n ? b + 1 : b, str: "" });
      }
      return edits;
    }
    sortEdits(flags) {
      const { T } = this;
      const lines = T.t.split("\n"), sorted = VimCore.sortLines(lines, flags), edits = [];
      lines.forEach((line, no) => {
        const a = T.lineStart(no);
        if (no >= sorted.length) edits.push({ a: a - 1, b: a + line.length, str: "" });
        else if (sorted[no] !== line) edits.push({ a, b: a + line.length, str: sorted[no] });
      });
      return edits;
    }
    applyEdits(edits, message) {
      this.undoPos = this.p;
      const first = edits[0].a, last = edits.at(-1);
      let caret = last.a;
      for (const { a, b, str } of edits.slice(0, -1)) caret += str.length - (b - a);
      if (this.s.plain) {
        // No formatting to keep, so one edit does it.
        let out = "", at = first;
        for (const { a, b, str } of edits) {
          out += this.T.t.slice(at, a) + str;
          at = b;
        }
        this.edit(first, last.b, out);
      } else for (const { a, b, str } of [...edits].reverse()) this.edit(a, b, str);
      this.commit(this.T.bol(Math.min(caret, this.T.n)));
      this.host.message?.(message);
    }

    exSubstitute(opts) {
      if (!this.begin()) return;
      const edits = this.substituteEdits(opts);
      if (!edits.length) return this.host.message?.("Pattern not found: " + opts.pat, true);
      this.applyEdits(edits, `${edits.length} substitution${edits.length === 1 ? "" : "s"}`);
    }
  }

  globalThis.VimCore = VimCore;
  globalThis.VimText = Text;
})();
