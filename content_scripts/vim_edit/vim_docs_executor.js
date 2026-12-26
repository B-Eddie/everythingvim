(() => {
  // Menu items for operations with class-based selectors
  const MENU_ITEMS = {
    cut: {
      iconClass: "docs-icon-editors-ia-cut",
      fallbackText: "Cut",
    },
    paste: {
      iconClass: "docs-icon-editors-ia-paste",
      fallbackText: "Paste",
    },
    undo: {
      iconClass: "docs-icon-editors-ia-undo",
      fallbackText: "Undo",
    },
    redo: {
      iconClass: "docs-icon-editors-ia-redo",
      fallbackText: "Redo",
    },
    copy: {
      iconClass: "docs-icon-editors-ia-copy",
      fallbackText: "Copy",
    },
  };

  const KEY_CODES = {
    backspace: 8,
    tab: 9,
    enter: 13,
    space: 32,
    esc: 27,
    pageUp: 33,
    pageDown: 34,
    end: 35,
    home: 36,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    delete: 46,
  };

  // Numeric keyCode -> real KeyboardEvent `key`/`code`. Google Docs (canvas)
  // ignores synthetic keydowns whose `key` is "" — keyCode alone is not
  // enough — so every dispatched key must also carry the proper `key`.
  // NOTE: callers pass the NUMERIC keyCode (sendKeyEvent may remap it for
  // macOS), so this map is keyed by number to match createKeyboardEvent's
  // second parameter.
  const KEY_CODE_INFO = {
    8: { key: "Backspace", code: "Backspace" },
    9: { key: "Tab", code: "Tab" },
    13: { key: "Enter", code: "Enter" },
    27: { key: "Escape", code: "Escape" },
    32: { key: " ", code: "Space" },
    33: { key: "PageUp", code: "PageUp" },
    34: { key: "PageDown", code: "PageDown" },
    35: { key: "End", code: "End" },
    36: { key: "Home", code: "Home" },
    37: { key: "ArrowLeft", code: "ArrowLeft" },
    38: { key: "ArrowUp", code: "ArrowUp" },
    39: { key: "ArrowRight", code: "ArrowRight" },
    40: { key: "ArrowDown", code: "ArrowDown" },
    46: { key: "Delete", code: "Delete" },
  };

  function createKeyboardEvent(eventType, keyCode, mods) {
    const info = KEY_CODE_INFO[keyCode] || {};
    const event = new KeyboardEvent(eventType, {
      bubbles: true,
      cancelable: true,
      view: window,
      key: info.key || "",
      code: info.code || "",
      keyCode: keyCode,
      which: keyCode,
      ctrlKey: mods.control || false,
      altKey: mods.alt || false,
      shiftKey: mods.shift || false,
      metaKey: mods.meta || false,
    });
    try {
      Object.defineProperties(event, { keyCode: { value: keyCode }, which: { value: keyCode } });
    } catch (_e) {}
    return event;
  }

  // Perf: cache iframe + editor element; Docs rarely recreates the iframe.
  let _execIframe = null;
  let _execIframeAt = 0;
  let _execEditEl = null;
  let _execEditElDoc = null;
  const EXEC_IFRAME_TTL = 2000;
  function getExecIframe() {
    const now = Date.now();
    if (_execIframe && _execIframe.isConnected && (now - _execIframeAt) < EXEC_IFRAME_TTL) {
      return _execIframe;
    }
    try {
      const el = document.querySelector(".docs-texteventtarget-iframe");
      if (el) {
        _execIframe = el;
        _execIframeAt = now;
        return el;
      }
    } catch (_) {}
    _execIframe = null;
    return null;
  }
  function findEditorElement() {
    const editorIframe = getExecIframe();
    if (editorIframe && editorIframe.contentDocument) {
      const idoc = editorIframe.contentDocument;
      if (_execEditElDoc === idoc && _execEditEl && _execEditEl.isConnected) return _execEditEl;
      const el = idoc.activeElement || idoc.body;
      _execEditEl = el;
      _execEditElDoc = idoc;
      return el;
    }
    const iframe = document.getElementsByTagName("iframe")[0];
    if (iframe && iframe.contentDocument) {
      return iframe.contentDocument.activeElement || iframe.contentDocument.body;
    }
    return document.activeElement || document.body;
  }

  let wanted = null; // Where setCaretIndex() put the selection, until Docs has followed.

  function sendKeyEvent(key, mods = { shift: false, control: false, alt: false, meta: false }) {
    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    let keyCode = KEY_CODES[key];
    let finalMods = { ...mods };
    if (finalMods.alt === undefined) finalMods.alt = false;

    if (isMac) {
      if (key === "home") {
        if (finalMods.control) {
          keyCode = KEY_CODES.up;
          finalMods.meta = true;
          finalMods.control = false;
        } else {
          keyCode = KEY_CODES.left;
          finalMods.meta = true;
        }
      } else if (key === "end") {
        if (finalMods.control) {
          keyCode = KEY_CODES.down;
          finalMods.meta = true;
          finalMods.control = false;
        } else {
          keyCode = KEY_CODES.right;
          finalMods.meta = true;
        }
      }
    }

    // macOS specific: swap Control and Alt as per legacy behavior
    if (isMac) {
      const tempControl = finalMods.control;
      finalMods.control = finalMods.alt;
      finalMods.alt = tempControl;
    }

    try {
      const editorEl = findEditorElement();
      if (!editorEl) return;
      wanted = null;
      tellDocs();
      // Dispatch real modifier keydowns so Docs honors combos like Shift+Arrow
      const modKeys = [];
      if (finalMods.control) modKeys.push("Control");
      if (finalMods.alt) modKeys.push("Alt");
      if (finalMods.meta) modKeys.push("Meta");
      if (finalMods.shift) modKeys.push("Shift");
      modKeys.forEach((m) =>
        editorEl.dispatchEvent(new KeyboardEvent("keydown", { key: m, code: m, bubbles: true }))
      );

      const keyDownEvent = createKeyboardEvent("keydown", keyCode, finalMods);
      const keyUpEvent = createKeyboardEvent("keyup", keyCode, finalMods);
      editorEl.dispatchEvent(keyDownEvent);
      editorEl.dispatchEvent(keyUpEvent);

      // Release modifiers
      modKeys.slice().reverse().forEach((m) =>
        editorEl.dispatchEvent(new KeyboardEvent("keyup", { key: m, code: m, bubbles: true }))
      );
    } catch (_) {}
  }

  function focusEditor() {
    const editorIframe = getExecIframe();
    const editorWindow = editorIframe?.contentWindow;
    const editorDocument = editorWindow?.document;
    if (editorWindow && editorDocument) {
      if (typeof editorWindow.focus === "function") {
        try {
          editorWindow.focus();
        } catch (_) {}
      }
      if (_execEditElDoc === editorDocument && _execEditEl && _execEditEl.isConnected) {
        try {
          _execEditEl.focus({ preventScroll: true });
        } catch (_) {
          try {
            _execEditEl.focus();
          } catch (_) {}
        }
        return;
      }
      const editorRoot = editorDocument.querySelector('[contenteditable="true"]') ||
        editorDocument.body;
      _execEditEl = editorRoot;
      _execEditElDoc = editorDocument;
      try {
        editorRoot?.focus({ preventScroll: true });
      } catch (_) {
        try {
          editorRoot?.focus();
        } catch (_) {}
      }
    }
  }

  function simulateClick(el, x = 0, y = 0) {
    if (!el) {
      return;
    }
    const eventSequence = ["mouseover", "mousedown", "mouseup", "click"];
    for (const eventName of eventSequence) {
      const event = document.createEvent("MouseEvents");
      event.initMouseEvent(
        eventName,
        true,
        true,
        window,
        1,
        x,
        y,
        x,
        y,
        false,
        false,
        false,
        false,
        0,
        null,
      );
      el.dispatchEvent(event);
    }
  }

  function findMenuItemElement(item) {
    // Undo/redo are always available in the toolbar, while Docs creates Edit
    // menu entries lazily. Avoid silently losing redo before that menu opens.
    if (item === MENU_ITEMS.undo || item === MENU_ITEMS.redo) {
      for (
        const button of document.querySelectorAll('[role="button"][aria-label], button[aria-label]')
      ) {
        const label = button.getAttribute("aria-label") || "";
        if (
          (label === item.fallbackText || label.startsWith(item.fallbackText + " (")) &&
          button.getAttribute("aria-disabled") !== "true" && !button.disabled
        ) return button;
      }
    }
    // Try finding by icon class first (most reliable across languages)
    const iconSelector = `.docs-icon-img.${item.iconClass}`;
    let iconElements = document.querySelectorAll(iconSelector);

    for (const iconEl of iconElements) {
      // Find the parent menuitem element
      let parent = iconEl;
      while (parent && !parent.classList.contains("goog-menuitem")) {
        parent = parent.parentElement;
      }
      if (parent) return parent;
    }

    // Fallback: Try to find by text content in the menuitem label
    let menuItems = document.querySelectorAll(".goog-menuitem");
    for (const menuItem of menuItems) {
      const labelEl = menuItem.querySelector(".goog-menuitem-label");
      if (labelEl && labelEl.textContent.includes(item.fallbackText)) {
        return menuItem;
      }
    }

    // Second fallback: Try to find by aria-label
    for (const menuItem of menuItems) {
      if (
        menuItem.getAttribute("aria-label") &&
        menuItem.getAttribute("aria-label").includes(item.fallbackText)
      ) {
        return menuItem;
      }
    }

    // If all fails, try opening the Edit menu and searching again
    const editMenus = Array.from(document.querySelectorAll(".menu-button"))
      .filter((button) => button.textContent.trim() === "Edit");

    if (editMenus.length > 0) {
      simulateClick(editMenus[0]);

      // Try again to find by icon class after menu is open
      iconElements = document.querySelectorAll(iconSelector);
      for (const iconEl of iconElements) {
        let parent = iconEl;
        while (parent && !parent.classList.contains("goog-menuitem")) {
          parent = parent.parentElement;
        }

        if (parent) {
          return parent;
        }
      }
    }

    return null;
  }

  function clickMenu(item) {
    const element = findMenuItemElement(item);
    if (element) {
      simulateClick(element);
    } else {
      // menu item not found — silently fall back
      // Try to use keyboard shortcuts as last resort
      if (item === MENU_ITEMS.cut) {
        document.execCommand("cut");
      } else if (item === MENU_ITEMS.copy) {
        document.execCommand("copy");
      } else if (item === MENU_ITEMS.paste) {
        document.execCommand("paste");
      }
    }
  }

  function getIframeSelection() {
    const iframe = getExecIframe() || document.querySelector(".docs-texteventtarget-iframe");
    if (!iframe) return null;
    try {
      const iframeWindow = iframe.contentWindow;
      const selection = iframeWindow.getSelection();
      if (!selection || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      return {
        text,
        length: text.length,
        startOffset: range.startOffset,
        endOffset: range.endOffset,
        collapsed: selection.isCollapsed,
        rangeCount: selection.rangeCount,
        selection,
        range,
      };
    } catch (_e) {
      return null;
    }
  }

  function getSelectedText() {
    const at = new GDocsNavigator().caretIndex();
    if (at.index < 0) return getIframeSelection()?.text || "";
    return readMirror().text.slice(at.start, at.index);
  }

  // Yanked text goes to the clipboard too. Not with Docs' own copy command: after that, Docs misses
  // the next move of the selection.
  function copyToSystemClipboard(text) {
    if (!text) return;
    try {
      navigator.clipboard.writeText(text).catch(() => textareaFallbackCopy(text));
    } catch (_) {
      textareaFallbackCopy(text);
    }
  }
  function textareaFallbackCopy(text) {
    let ta = null;
    try {
      ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch (_) {}
    } catch (_) {
    } finally {
      try {
        ta && ta.remove();
      } catch (_) {}
      try {
        focusEditor();
      } catch (_) {}
    }
  }

  // Perf: cache Docs scroll container (re-validated by isConnected).
  let _scrollContainer = null;
  function getDocsScrollContainer() {
    if (
      _scrollContainer && _scrollContainer.isConnected &&
      _scrollContainer.scrollHeight > _scrollContainer.clientHeight
    ) return _scrollContainer;
    try {
      const el = document.querySelector(
        ".kix-appview-editor, .kix-appview, .kix-zoomdocumentplugin-outer",
      );
      if (el) {
        _scrollContainer = el;
        return el;
      }
    } catch (_) {}
    return null;
  }
  // Coalesce zt/zz/zb scrolls: only the last one in a burst runs.
  let _scrollRaf = 0;
  let _pendingScrollPos = null;
  function scrollSelectionIntoView(position /* 'top' | 'center' | 'bottom' */) {
    _pendingScrollPos = position;
    if (_scrollRaf) return;
    try {
      _scrollRaf = requestAnimationFrame(function () {
        _scrollRaf = 0;
        const pos = _pendingScrollPos;
        _pendingScrollPos = null;
        try {
          scrollSelectionIntoViewNow(pos);
        } catch (_) {}
      });
    } catch (_) {
      const pos = _pendingScrollPos;
      _pendingScrollPos = null;
      _scrollRaf = 0;
      try {
        scrollSelectionIntoViewNow(pos);
      } catch (_) {}
    }
  }
  function scrollSelectionIntoViewNow(position) {
    try {
      const desiredOffset = (rect, viewportH) => {
        return position === "top"
          ? 20
          : (position === "bottom"
            ? Math.max(viewportH - rect.height - 20, 0)
            : Math.max((viewportH - rect.height) / 2, 0));
      };

      const getScrollParent = (el) => {
        // Fast path: cached Docs container covers 99% of cases.
        const cached = getDocsScrollContainer();
        if (cached) return cached;
        let node = el;
        let depth = 0;
        while (node && node !== document.body && depth < 6) {
          depth++;
          let cs = null;
          try {
            cs = window.getComputedStyle(node);
          } catch (_) {
            node = node.parentElement;
            continue;
          }
          const oy = cs && cs.overflowY;
          const isScrollable = oy === "auto" || oy === "scroll" || oy === "overlay";
          if (isScrollable && node.scrollHeight > node.clientHeight) return node;
          node = node.parentElement;
        }
        return cached;
      };

      const scrollWithin = (container, targetRect) => {
        const cRect = container.getBoundingClientRect();
        const viewH = container.clientHeight || (window.innerHeight || 0);
        const desiredTop = desiredOffset(targetRect, viewH);
        const visibleTop = targetRect.top - cRect.top;
        const delta = visibleTop - desiredTop;
        container.scrollTo({ top: container.scrollTop + delta, behavior: "auto" });
      };

      // 1) Prefer top-level caret overlay and scroll its nearest scrollable ancestor
      const caret = document.querySelector(
        ".kix-cursor-caret, .kix-cursor, .kix-selection-overlay",
      );
      if (caret && typeof caret.getBoundingClientRect === "function") {
        const rect = caret.getBoundingClientRect();
        if (rect && Number.isFinite(rect.top)) {
          const sp = getScrollParent(caret.parentElement || caret);
          if (sp) {
            scrollWithin(sp, rect);
            return;
          }
          // Last resort: window scroll (cached container already tried in getScrollParent)
          const viewH = window.innerHeight || document.documentElement.clientHeight || 0;
          const desiredTop = desiredOffset(rect, viewH);
          const delta = rect.top - desiredTop;
          // Skip tiny scrolls that cause jitter.
          if (Math.abs(delta) < 2) return;
          window.scrollTo({
            top: (window.scrollY || document.documentElement.scrollTop || 0) + delta,
            behavior: "auto",
          });
          return;
        }
      }

      // 2) Fallback to selection inside the event-target iframe
      const iframe = getExecIframe();
      const win = iframe && iframe.contentWindow;
      if (!win) return;
      const sel = win.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const iframeRect = iframe.getBoundingClientRect();
      // Convert iframe-local rect to top-level viewport coordinates
      const topRect = {
        top: rect.top + iframeRect.top,
        height: rect.height,
      };
      const scrollContainer = getDocsScrollContainer();
      if (scrollContainer) {
        const cRect = scrollContainer.getBoundingClientRect();
        const viewH = scrollContainer.clientHeight || (window.innerHeight || 0);
        const desiredTop = desiredOffset(topRect, viewH);
        const visibleTop = topRect.top - cRect.top;
        const delta = visibleTop - desiredTop;
        scrollContainer.scrollTo({ top: scrollContainer.scrollTop + delta, behavior: "auto" });
        return;
      }
      // Fallback to window scroll
      const viewH = window.innerHeight || document.documentElement.clientHeight || 0;
      const desiredTop = desiredOffset(topRect, viewH);
      const delta = topRect.top - desiredTop;
      window.scrollTo({
        top: (window.scrollY || document.documentElement.scrollTop || 0) + delta,
        behavior: "auto",
      });
    } catch (_) {}
  }

  const Adapter = {
    left: (opts = {}) => sendKeyEvent("left", opts),
    right: (opts = {}) => sendKeyEvent("right", opts),
    up: (opts = {}) => sendKeyEvent("up", opts),
    down: (opts = {}) => sendKeyEvent("down", opts),
    home: (opts = {}) => sendKeyEvent("home", opts),
    end: (opts = {}) => sendKeyEvent("end", opts),
    pageUp: (opts = {}) => sendKeyEvent("pageUp", opts),
    pageDown: (opts = {}) => sendKeyEvent("pageDown", opts),
    delete: (opts = {}) => sendKeyEvent("delete", opts),
    backspace: (opts = {}) => sendKeyEvent("backspace", opts),
    ctrlLeft: (opts = {}) => sendKeyEvent("left", { ...opts, control: true }),
    ctrlRight: (opts = {}) => sendKeyEvent("right", { ...opts, control: true }),
    ctrlUp: (opts = {}) => sendKeyEvent("up", { ...opts, control: true }),
    ctrlDown: (opts = {}) => sendKeyEvent("down", { ...opts, control: true }),
    ctrlHome: (opts = {}) => sendKeyEvent("home", { ...opts, control: true }),
    ctrlEnd: (opts = {}) => sendKeyEvent("end", { ...opts, control: true }),
  };

  // The element that holds the document's text. A long document has one element per page, and then
  // it's their common parent: with only the first page, "G" and "dG" would stop at its end.
  function findMirrorRoot(doc) {
    const pages = doc.querySelectorAll(".kix-page-paginated");
    if (pages.length > 1) {
      let root = pages[0].parentElement;
      const last = pages[pages.length - 1];
      while (root && !root.contains(last)) root = root.parentElement;
      if (root) return root;
    }
    return pages[0] || doc.querySelector(".kix-paginateddocumentplugin") ||
      doc.querySelector(".kix-page") || doc.querySelector("[contenteditable='true']") || doc.body;
  }

  const BLOCK_TAGS = new Set("P DIV LI TABLE TR H1 H2 H3 H4 H5 H6".split(" "));
  let mirror = null;

  // The document's text, and where each piece of it is in the mirror. In there, a paragraph that
  // wraps has <br role="presentation"> at the end of each row on the screen, which isn't part of
  // the text, and some spaces are non-breaking. Kept until the mirror changes.
  function readMirror() {
    const doc = getExecIframe()?.contentDocument;
    if (!doc?.body) return null;
    if (mirror?.doc === doc && !mirror.stale && !mirror.watcher.takeRecords().length) return mirror;
    mirror?.watcher.disconnect();
    const root = findMirrorRoot(doc);
    const starts = new Map(), ends = new Map(), spots = [];
    let text = "";
    const visit = (node, fixed) => {
      const start = text.length;
      starts.set(node, start);
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.nodeValue;
        if (text.length > start) spots.push({ node, start, end: text.length, fixed });
      } else if (node.nodeName === "BR") {
        if (node.getAttribute("role") !== "presentation") {
          text += "\n";
          spots.push({ node, start, end: start });
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        fixed ||= node.getAttribute("contenteditable") === "false";
        for (let child = node.firstChild; child; child = child.nextSibling) visit(child, fixed);
        if (BLOCK_TAGS.has(node.nodeName) && !text.endsWith("\n")) text += "\n";
      }
      ends.set(node, text.length);
    };
    visit(root, false);
    const made = { doc, root, starts, ends, spots, text: text.replace(/\u00a0/g, " ") };
    made.whole = !!mirror?.whole && mirror.doc === doc && mirror.text === made.text;
    made.watcher = new MutationObserver(() => made.stale = true);
    made.watcher.observe(doc.body, { childList: true, subtree: true, characterData: true });
    return mirror = made;
  }

  // The place in the mirror for a position in the text. The last character of a wrapped row can't
  // hold the caret, so before it is the end of the piece in front of it.
  function mirrorSpot({ root, spots }, index) {
    let lo = 0, hi = spots.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (spots[mid].end < index) lo = mid + 1;
      else hi = mid;
    }
    let near = null;
    for (let i = lo; i < spots.length && spots[i].start <= index; i++) {
      const { node, start, fixed } = spots[i];
      if (node.nodeType === Node.TEXT_NODE && !fixed) return [node, index - start];
      near ||= spots[i];
    }
    if (!near) return [root, root.childNodes.length];
    let node = near.node;
    while (near.fixed && node.parentNode.isContentEditable === false) node = node.parentNode;
    const at = [...node.parentNode.childNodes].indexOf(node);
    return [node.parentNode, at + (near.fixed && index > near.start ? 1 : 0)];
  }

  // After an edit, Docs keeps only the paragraphs around the cursor in the mirror: sometimes just one
  // on each side. It adds more as the cursor moves. MotionExecutor.loadWhole() gets all of them, and
  // these say which commands stay close enough to do without. The rest work on the whole document.
  const IN_LINE =
    /^(left|right|char_|line_start|first_non_blank$|last_non_blank$|find_|till_|repeat_ft|column|middle_of_line|scroll_|screen_|page_|half_page_|display_|paragraph_)/;
  const NEAR =
    /^(up|down|word_|WORD_|line_end|last_non_blank_end|(next|prev)_line_start|first_non_blank_down)/;
  const NEAR_OBJECT = /^(word|WORD|quote)_/;
  const FAR_COMMAND =
    /^(jump_|goto_mark|change_(next|prev)$|search_(next|prev|word)|visual_reselect)/;

  // Where a slice of the document lies in its earlier text `old`. `caret` is where the cursor is in
  // the slice, and `was` where it was in `old`. What was edited is near the cursor, so the slice's
  // first and last lines are still as they were, unless the cursor is on them: then the document
  // starts or ends there.
  function placeSlice(old, slice, caret, was) {
    let at = 0, end = old.length;
    const best = (tries, score, off) => {
      let found = null, most = -1, least = 0;
      for (const i of tries) {
        const n = score(i), d = Math.abs(off(i));
        if (n > most || (n === most && d < least)) [found, most, least] = [i, n, d];
      }
      return found;
    };
    const breaks = [];
    for (let i = old.indexOf("\n"); i >= 0; i = old.indexOf("\n", i + 1)) breaks.push(i);
    if (slice.lastIndexOf("\n", caret - 1) >= 0 && caret > 0) {
      at = best([0, ...breaks.map((i) => i + 1)], (i) => {
        let n = 0;
        while (n < slice.length && old[i + n] === slice[n]) n++;
        return n;
      }, (i) => i + caret - was);
    }
    const next = slice.indexOf("\n", caret);
    if (next >= 0 && next < slice.length - 1) {
      end = best([...breaks.map((i) => i + 1), old.length].filter((i) => i >= at), (i) => {
        let n = 0;
        while (n < slice.length && i - n > at && old[i - 1 - n] === slice.at(-1 - n)) n++;
        return n;
      }, (i) => i - slice.length - at);
    }
    return [at, end];
  }

  // Docs has its own cursor. It follows the mirror's selection when the browser reports a change,
  // some 10 ms after it was made and much later on a busy computer. After Docs has moved the
  // selection itself it ignores what happens until that report. So every command starts and ends
  // with docsCaughtUp(), and so does a step that moves the selection after an edit.
  let watched = null; // The mirror's window, and the selection that was last reported.
  const selectionNow = (win) => {
    const s = win.getSelection();
    return s ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : [];
  };
  function docsIsBehind() {
    const win = getExecIframe()?.contentWindow;
    if (!win) return false;
    if (watched?.win !== win) {
      const w = watched = { win, seen: selectionNow(win), waiting: [] };
      win.addEventListener("selectionchange", (e) => {
        if (!e.isTrusted) return;
        w.seen = selectionNow(win);
        for (const done of w.waiting.splice(0)) setTimeout(done); // After Docs' own listener.
      }, true);
    }
    return selectionNow(win).some((x, i) => x !== watched.seen[i]);
  }
  async function docsCaughtUp() {
    const end = Date.now() + 500;
    while (docsIsBehind()) {
      const left = end - Date.now();
      if (left <= 0) {
        watched.seen = selectionNow(watched.win); // No report is coming.
        return;
      }
      await new Promise((resolve) => {
        watched.waiting.push(resolve);
        setTimeout(resolve, left);
      });
    }
  }
  function insertIntoDocs(text, target = readMirror().root) {
    const dataTransfer = new DataTransfer(), inputType = "insertReplacementText";
    dataTransfer.setData("text/plain", text);
    const init = { inputType, data: text, dataTransfer, bubbles: true, cancelable: true };
    target.dispatchEvent(new InputEvent("beforeinput", init));
  }
  // Before sending a key or an edit right after moving the selection: has Docs look now.
  function tellDocs() {
    if (docsIsBehind()) watched.win.document.dispatchEvent(new Event("selectionchange"));
  }

  // Precise scanner over Docs selection using safe peeks
  class GDocsNavigator {
    constructor() {
      this.MAX_SCAN = 2048;
    }
    getSelAndRange() {
      const iframe = getExecIframe();
      if (!iframe) return { sel: null, range: null };
      try {
        const sel = iframe.contentWindow.getSelection();
        if (!sel || sel.rangeCount === 0) return { sel: null, range: null };
        const range = sel.getRangeAt(0).cloneRange();
        return { sel, range };
      } catch (_e) {
        return { sel: null, range: null };
      }
    }
    isWhitespace(ch) {
      return !ch || /\s/.test(ch);
    }
    isNewline(ch) {
      return ch === "\n";
    }
    isWordChar(ch) {
      return /[A-Za-z0-9_]/.test(ch || "");
    }

    classify(ch, kind /* 'word' | 'WORD' */) {
      if (this.isWhitespace(ch)) return "ws";
      if (kind === "WORD") return "nonws";
      return this.isWordChar(ch) ? "word" : "punct";
    }

    // Peeks return a character without changing the final selection
    peekRightCharN(n) {
      const at = this.caretIndex(), text = this.extractDocumentText().replace(/\n$/, "");
      return at.index < 0 ? null : text.slice(at.focus, at.focus + n).at(-1) ?? null;
    }

    peekLeftCharN(n) {
      const at = this.caretIndex();
      if (at.index < 0) return null;
      return this.extractDocumentText().slice(Math.max(0, at.focus - n), at.focus)[0] ?? null;
    }

    moveRightBy(n, withShift) {
      const at = this.caretIndex();
      if (n > 0 && at.index >= 0) this.setCaretIndex(at.focus + n, withShift);
    }
    moveLeftBy(n, withShift) {
      const at = this.caretIndex();
      if (n > 0 && at.index >= 0) this.setCaretIndex(at.focus - n, withShift);
    }

    // ---- word/WORD ----
    nextStartDelta(kind) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      // step into first char
      if (typeof sel.modify === "function") {
        sel.modify("extend", "forward", "character");
        let s = sel.toString();
        let curLen = s.length || 0;
        if (curLen > prevLen) {
          let ch = s.charAt(s.length - 1);
          const firstT = this.classify(ch, kind);
          // consume non-ws cluster if first is non-ws
          if (firstT !== "ws") {
            while (this.classify(ch, kind) === firstT) {
              n++;
              prevLen = curLen;
              sel.modify("extend", "forward", "character");
              s = sel.toString();
              curLen = s.length || 0;
              if (curLen <= prevLen) break;
              ch = s.charAt(s.length - 1);
              if (n > this.MAX_SCAN) break;
            }
          }
          // then consume following whitespace
          let seenNL = false;
          while (this.classify(ch, kind) === "ws") {
            n++;
            prevLen = curLen;
            sel.modify("extend", "forward", "character");
            s = sel.toString();
            curLen = s.length || 0;
            if (curLen <= prevLen) break;
            ch = s.charAt(s.length - 1);
            if (this.isNewline(ch)) {
              if (seenNL) {
                n = Math.max(n - 1, 0);
                break;
              }
              seenNL = true;
            }
            if (n > this.MAX_SCAN) break;
          }
          sel.removeAllRanges();
          sel.addRange(range);
          return n;
        }
        // didn't advance; restore and fall back
        sel.removeAllRanges();
        sel.addRange(range);
      }
      // Fallback: compute from linearized text (Firefox/Docs quirk)
      try {
        const ci = this.caretIndex();
        const text = this.extractDocumentText();
        if (!ci || typeof ci.index !== "number" || ci.index < 0 || !text) return 0;
        let i = ci.index;
        if (i >= text.length) return 0;
        let local = 0;
        let ch = text[i];
        const firstT = this.classify(ch, kind);
        if (firstT !== "ws") {
          while (i < text.length && this.classify(text[i], kind) === firstT) {
            local++;
            i++;
            if (local > this.MAX_SCAN) break;
          }
        }
        let seenNL = false;
        while (i < text.length && this.classify(text[i], kind) === "ws") {
          const c = text[i];
          local++;
          i++;
          if (this.isNewline(c)) {
            if (seenNL) {
              local = Math.max(local - 1, 0);
              break;
            }
            seenNL = true;
          }
          if (local > this.MAX_SCAN) break;
        }
        return local;
      } catch (_) {
        return 0;
      }
    }

    nextEndDelta(kind) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      // skip leading whitespace
      if (typeof sel.modify === "function") {
        sel.modify("extend", "forward", "character");
        let s = sel.toString();
        let curLen = s.length || 0;
        if (curLen <= prevLen) {
          sel.removeAllRanges();
          sel.addRange(range);
          return 0;
        }
        let ch = s.charAt(s.length - 1);
        while (this.classify(ch, kind) === "ws") {
          n++;
          prevLen = curLen;
          sel.modify("extend", "forward", "character");
          s = sel.toString();
          curLen = s.length || 0;
          if (curLen <= prevLen) {
            sel.removeAllRanges();
            sel.addRange(range);
            return Math.max(n - 1, 0);
          }
          ch = s.charAt(s.length - 1);
          if (n > this.MAX_SCAN) {
            sel.removeAllRanges();
            sel.addRange(range);
            return Math.max(n - 1, 0);
          }
        }
        // consume run of same class, landing on last char
        const t = this.classify(ch, kind);
        while (this.classify(ch, kind) === t) {
          n++;
          prevLen = curLen;
          sel.modify("extend", "forward", "character");
          s = sel.toString();
          curLen = s.length || 0;
          if (curLen <= prevLen) break;
          ch = s.charAt(s.length - 1);
          if (n > this.MAX_SCAN) break;
        }
        sel.removeAllRanges();
        sel.addRange(range);
        return n;
      }
      // Fallback string-based computation
      try {
        const ci = this.caretIndex();
        const text = this.extractDocumentText();
        if (!ci || typeof ci.index !== "number" || ci.index < 0 || !text) return 0;
        let i = ci.index;
        let local = 0;
        const len = text.length;
        if (i >= len) return 0;
        while (i < len && this.classify(text[i], kind) === "ws") {
          local++;
          i++;
          if (i >= len) return Math.max(local - 1, 0);
          if (local > this.MAX_SCAN) return Math.max(local - 1, 0);
        }
        if (i >= len) return Math.max(local - 1, 0);
        const t = this.classify(text[i], kind);
        while (i < len && this.classify(text[i], kind) === t) {
          local++;
          i++;
          if (local > this.MAX_SCAN) break;
        }
        return Math.max(local - 1, 0);
      } catch (_) {
        return 0;
      }
    }

    // Distance to previous line boundary (newline) without crossing it
    prevLineBoundaryDelta() {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      let guard = 0;
      while (true) {
        sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(0);
        if (this.isNewline(ch)) break;
        n++;
        prevLen = curLen;
        if (++guard > this.MAX_SCAN) break;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return n;
    }

    // ---- whitespace scan across line boundary (for J) ----
    whitespaceForwardDelta() {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      let guard = 0;
      while (true) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        prevLen = curLen;
        const ch = s.charAt(s.length - 1);
        if (this.classify(ch, "word") !== "ws") break;
        n++;
        if (++guard > this.MAX_SCAN) break;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return n;
    }

    // Delta to first non-blank character to the right (stops at newline)
    firstNonBlankForwardDelta() {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      let guard = 0;
      while (true) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        if (!this.isWhitespace(ch)) break;
        if (this.isNewline(ch)) {
          n = 0;
          break;
        }
        n++;
        prevLen = curLen;
        if (++guard > this.MAX_SCAN) break;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return n;
    }

    prevStartDelta(kind) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      // step into first char to the left
      if (typeof sel.modify === "function") {
        sel.modify("extend", "backward", "character");
        let s = sel.toString();
        let curLen = s.length || 0;
        if (curLen > prevLen) {
          let ch = s.charAt(0);
          // skip whitespace on the left
          while (this.classify(ch, kind) === "ws") {
            n++;
            prevLen = curLen;
            sel.modify("extend", "backward", "character");
            s = sel.toString();
            curLen = s.length || 0;
            if (curLen <= prevLen) {
              sel.removeAllRanges();
              sel.addRange(range);
              return n;
            }
            ch = s.charAt(0);
            if (n > this.MAX_SCAN) {
              sel.removeAllRanges();
              sel.addRange(range);
              return n;
            }
          }
          // consume run of same class
          const t = this.classify(ch, kind);
          while (this.classify(ch, kind) === t) {
            n++;
            prevLen = curLen;
            sel.modify("extend", "backward", "character");
            s = sel.toString();
            curLen = s.length || 0;
            if (curLen <= prevLen) break;
            ch = s.charAt(0);
            if (n > this.MAX_SCAN) break;
          }
          sel.removeAllRanges();
          sel.addRange(range);
          return n;
        }
        // didn't advance; restore and fall back
        sel.removeAllRanges();
        sel.addRange(range);
      }
      // Fallback: string-based scanning to the left
      try {
        const ci = this.caretIndex();
        const text = this.extractDocumentText();
        if (!ci || typeof ci.index !== "number" || ci.index <= 0 || !text) return 0;
        let i = ci.index - 1;
        let local = 0;
        if (i < 0) return 0;
        while (i >= 0 && this.classify(text[i], kind) === "ws") {
          local++;
          i--;
          if (local > this.MAX_SCAN) return local;
          if (i < 0) return local;
        }
        if (i < 0) return local;
        const t = this.classify(text[i], kind);
        while (i >= 0 && this.classify(text[i], kind) === t) {
          local++;
          i--;
          if (local > this.MAX_SCAN) break;
        }
        return local;
      } catch (_) {
        return 0;
      }
    }

    prevEndDelta(kind) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      // step into first char to the left
      if (typeof sel.modify === "function") {
        sel.modify("extend", "backward", "character");
        let s = sel.toString();
        let curLen = s.length || 0;
        if (curLen > prevLen) {
          let ch = s.charAt(0);
          // skip whitespace on the left
          while (this.classify(ch, kind) === "ws") {
            n++;
            prevLen = curLen;
            sel.modify("extend", "backward", "character");
            s = sel.toString();
            curLen = s.length || 0;
            if (curLen <= prevLen) {
              sel.removeAllRanges();
              sel.addRange(range);
              return Math.max(n - 1, 0);
            }
            ch = s.charAt(0);
            if (n > this.MAX_SCAN) {
              sel.removeAllRanges();
              sel.addRange(range);
              return Math.max(n - 1, 0);
            }
          }
          // consume run of same class, landing just before its start
          const t = this.classify(ch, kind);
          while (this.classify(ch, kind) === t) {
            n++;
            prevLen = curLen;
            sel.modify("extend", "backward", "character");
            s = sel.toString();
            curLen = s.length || 0;
            if (curLen <= prevLen) break;
            ch = s.charAt(0);
            if (n > this.MAX_SCAN) break;
          }
          sel.removeAllRanges();
          sel.addRange(range);
          return Math.max(n - 1, 0);
        }
        // didn't advance; restore and fall back
        sel.removeAllRanges();
        sel.addRange(range);
      }
      // Fallback string-based scanning
      try {
        const ci = this.caretIndex();
        const text = this.extractDocumentText();
        if (!ci || typeof ci.index !== "number" || ci.index <= 0 || !text) return 0;
        let i = ci.index - 1;
        let local = 0;
        while (i >= 0 && this.classify(text[i], kind) === "ws") {
          local++;
          i--;
          if (i < 0) return Math.max(local - 1, 0);
          if (local > this.MAX_SCAN) return Math.max(local - 1, 0);
        }
        if (i < 0) return Math.max(local - 1, 0);
        const t = this.classify(text[i], kind);
        while (i >= 0 && this.classify(text[i], kind) === t) {
          local++;
          i--;
          if (local > this.MAX_SCAN) break;
        }
        return Math.max(local - 1, 0);
      } catch (_) {
        return 0;
      }
    }

    // ---- find/till ----
    findRightDelta(target, till = false) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      let guard = 0;
      const CHUNK_CHARS = 32; // scan up to 32 characters per pass
      while (n <= this.MAX_SCAN) {
        // Advance by several character steps to amortize DOM calls
        for (let i = 0; i < CHUNK_CHARS; i++) sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) {
          sel.removeAllRanges();
          sel.addRange(range);
          return till ? Math.max(n - 1, 0) : n;
        }
        const appended = s.slice(prevLen);
        // Look for target in newly appended substring
        const hit = appended.indexOf(target);
        if (hit !== -1) {
          const delta = n + hit + 1;
          sel.removeAllRanges();
          sel.addRange(range);
          return till ? Math.max(delta - 1, 0) : delta;
        }
        const advanced = curLen - prevLen;
        n += advanced;
        prevLen = curLen;
        if (++guard > 128) break;
        if (n >= this.MAX_SCAN) break;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return till ? Math.max(n - 1, 0) : n;
    }

    findLeftDelta(target, till = false) {
      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return 0;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = sel.toString().length || 0;
      let guard = 0;
      const CHUNK_CHARS = 32;
      while (n <= this.MAX_SCAN) {
        for (let i = 0; i < CHUNK_CHARS; i++) sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) {
          sel.removeAllRanges();
          sel.addRange(range);
          return till ? Math.max(n - 1, 0) : n;
        }
        const appendedLen = curLen - prevLen;
        const appended = s.slice(0, appendedLen);
        // We want the closest char to the caret (right side), so search from end of appended
        const hit = appended.lastIndexOf(target);
        if (hit !== -1) {
          const within = appendedLen - hit; // distance inside this chunk
          const delta = n + within;
          sel.removeAllRanges();
          sel.addRange(range);
          return till ? Math.max(delta - 1, 0) : delta;
        }
        n += appendedLen;
        prevLen = curLen;
        if (++guard > 128) break;
        if (n >= this.MAX_SCAN) break;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return till ? Math.max(n - 1, 0) : n;
    }

    // ---- pairs ----
    matchPairMove(withShift) {
      const pairs = { "(": ")", "[": "]", "{": "}", "<": ">" };
      const rev = { ")": "(", "]": "[", "}": "{", ">": "<" };
      const right = this.peekRightCharN(1);
      const left = this.peekLeftCharN(1);
      let dir = null;
      let opener = null;
      let closer = null;
      let offsetLeft = 0;
      if (right && pairs[right]) {
        dir = "right";
        opener = right;
        closer = pairs[right];
      } else if (left && rev[left]) {
        dir = "left";
        opener = rev[left];
        closer = left;
        offsetLeft = 1;
      } else return false;

      const { sel, range } = this.getSelAndRange();
      if (!sel || !range) return false;

      if (dir === "right") {
        // scan right with stack using incremental selection
        sel.removeAllRanges();
        sel.addRange(range);
        let depth = 0;
        let n = 0;
        let prevLen = 0;
        for (let guard = 0; guard < this.MAX_SCAN; guard++) {
          sel.modify("extend", "forward", "character");
          const s = sel.toString();
          const curLen = s.length || 0;
          if (curLen <= prevLen) break;
          const ch = s.charAt(s.length - 1);
          n++;
          if (ch === opener) depth++;
          else if (ch === closer) {
            depth--;
            if (depth === 0) {
              sel.removeAllRanges();
              sel.addRange(range);
              this.moveRightBy(n, withShift);
              return true;
            }
          }
          prevLen = curLen;
        }
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        // scan left with stack using incremental selection
        sel.removeAllRanges();
        sel.addRange(range);
        let depth = 0;
        let n = 0;
        let prevLen = 0;
        for (let guard = 0; guard < this.MAX_SCAN; guard++) {
          sel.modify("extend", "backward", "character");
          const s = sel.toString();
          const curLen = s.length || 0;
          if (curLen <= prevLen) break;
          const ch = s.charAt(0);
          n++;
          if (ch === closer) depth++;
          else if (ch === opener) {
            depth--;
            if (depth === 0) {
              sel.removeAllRanges();
              sel.addRange(range);
              this.moveLeftBy(n - offsetLeft, withShift);
              return true;
            }
          }
          prevLen = curLen;
        }
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return false;
    }

    // Where the selection is in the text. "index" is where it ends.
    caretIndex() {
      const { sel, range } = this.getSelAndRange();
      const map = sel && readMirror();
      if (!map) return { index: -1, min: 0, max: 0 };
      const { starts, ends, text } = map;
      const offset = (node, at) => {
        while (node && !starts.has(node)) {
          const parent = node.parentNode;
          at = parent ? [...parent.childNodes].indexOf(node) : 0;
          node = parent;
        }
        if (!node) return 0;
        if (node.nodeType === Node.TEXT_NODE) return starts.get(node) + at;
        return at > 0 ? ends.get(node.childNodes[at - 1]) ?? ends.get(node) : starts.get(node);
      };
      return {
        index: offset(range.endContainer, range.endOffset),
        start: offset(range.startContainer, range.startOffset),
        anchor: offset(sel.anchorNode, sel.anchorOffset),
        focus: offset(sel.focusNode, sel.focusOffset),
        min: 0,
        max: Math.max(0, text.length - 1),
      };
    }

    getEditorRoot() {
      const map = readMirror();
      return map ? { root: map.root, doc: map.doc } : { root: null, doc: null };
    }

    extractDocumentText() {
      return readMirror()?.text || "";
    }

    // Compute a path of child indices from editor root to the selection focus node, with its offset
    getFocusPathAndOffset() {
      const { sel } = this.getSelAndRange();
      const { root, doc } = this.getEditorRoot();
      if (!sel || !root || !doc) return null;
      try {
        const focusNode = sel.focusNode;
        let node = focusNode;
        const path = [];
        // Walk up to root building indices
        while (node && node !== root) {
          const parent = node.parentNode;
          if (!parent) break;
          const idx = Array.prototype.indexOf.call(parent.childNodes || [], node);
          path.push(idx < 0 ? 0 : idx);
          node = parent;
        }
        if (node !== root) return null; // not under recognized root
        path.reverse();
        return { path, offset: sel.focusOffset };
      } catch (_) {
        return null;
      }
    }

    // Resolve a node by path from editor root; returns Node or null
    resolvePath(path) {
      const { root } = this.getEditorRoot();
      if (!root || !Array.isArray(path)) return null;
      let node = root;
      for (const idx of path) {
        const children = node.childNodes || [];
        if (idx < 0 || idx >= children.length) return null;
        node = children[idx];
      }
      return node || null;
    }

    // Set collapsed selection using a path + offset (fast jump)
    setSelectionByPath(path, offset) {
      const { sel } = this.getSelAndRange();
      const { doc } = this.getEditorRoot();
      if (!sel || !doc) return false;
      const node = this.resolvePath(path);
      if (!node) return false;
      try {
        const r = doc.createRange();
        const off = Math.max(
          0,
          Math.min(
            offset || 0,
            node.nodeType === Node.TEXT_NODE
              ? (node.nodeValue || "").length
              : (node.childNodes?.length || 0),
          ),
        );
        r.setStart(node, off);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      } catch (_) {
        return false;
      }
    }

    // Puts the caret at a position in the text, or moves the selection's end there.
    setCaretIndex(index, withShift = false) {
      const { sel } = this.getSelAndRange();
      const map = sel && readMirror();
      if (!map) return false;
      try {
        const spot = mirrorSpot(map, Math.max(0, Math.min(index, map.text.length)));
        if (withShift) sel.extend(...spot);
        else sel.collapse(...spot);
        const { anchor, focus } = this.caretIndex(), base = this.baseOf(map);
        wanted = { anchor: base + anchor, focus: base + focus };
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  function repeat(n, fn) {
    for (let i = 0; i < (n || 1); i++) fn(i);
  }

  // ---------- Async primitives for awaiting Google Docs reactions ----------
  // sleep(ms): fallback delay used only where we genuinely cannot observe an event.
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // For the menu: resolves when Docs has done something, or after 200 ms.
  async function waitForDocsMenu() {
    const root = readMirror()?.root;
    if (root) {
      await new Promise((resolve) => {
        const watcher = new MutationObserver(() => {
          watcher.disconnect();
          resolve();
        });
        watcher.observe(root, { childList: true, subtree: true, characterData: true });
        setTimeout(() => (watcher.disconnect(), resolve()), 200);
      });
    }
    await docsCaughtUp();
  }

  class MotionExecutor {
    constructor(modeAPI, settingsAPI) {
      this.modeAPI = modeAPI;
      this.settingsAPI = settingsAPI || { getUseDisplayLines: () => false };
      this.nav = new GDocsNavigator();
      this.nav.baseOf = (map) => {
        if (this.known?.map !== map) this.noteText();
        return this.base;
      };
      this.lastFind = null; // { dir: 'right'|'left', target: 'x', till: boolean }
      this.vlDisp = null; // visual-line displacement counter
      this.rows = null; // How far visualRows() has gone, and from where.
      this.docsAt = 0; // Where Docs' cursor was after the last settle().
      this.registers = { '"': { text: "", type: "char" } }; // in-memory registers with type
      this._lastSelType = "char";
      this._lastChange = null; // for '.' repeat
      this._pendingInsertCmd = null; // tracks entry command for insert repeat
      this.marks = {}; // map from char -> { index }
      this._prevPos = null; // previous jump position for ``
      this._jumpList = [];
      this._jumpIdx = -1;
      this._changeList = [];
      this._changeIdx = -1;
      this._lastExitPos = null; // { index }
      // Positions that are kept are in the whole document. The mirror starts at `base` in it.
      this.base = 0;
      this.edited = null;
      this.selected = false; // Did Docs have text selected when it was last in step?
      this.unsure = null; // The last edit, until it is known that Docs made it in the right place.
      this.known = null; // { map, text, whole, caret }: the document as far as it was seen
      this._lastSearch = null; // { pattern, dir: 'forward'|'backward' }
      // Load persisted last-exit position (per-document) if available
      try {
        const key = "vim_last_exit:" + (location && location.pathname ? location.pathname : "");
        const raw = window.localStorage ? window.localStorage.getItem(key) : null;
        if (raw) {
          const obj = JSON.parse(raw);
          if (obj && typeof obj.index === "number") this._lastExitPos = obj;
        }
      } catch (_) {}
    }

    async exec(result) {
      if (!result || !result.kind) return;
      focusEditor();
      if (docsIsBehind()) await docsCaughtUp();
      this.selected = !this.nav.getSelAndRange().sel?.isCollapsed;
      await this.run(result);
      await this.settle();
      await this.placeCursor();
      await this.settle();
      this.noteText();
    }

    // Puts the cursor where Vim would after a command that ended in normal mode.
    async placeCursor() {
      let did = this._operated;
      this._operated = null;
      if (this.modeAPI.getMode() !== "normal") return;
      this.noteText();
      if (did && did.at < this.base) await this.loadWhole();
      const core = this.core(), at = this.nav.caretIndex();
      if (!core) return;
      const { T } = core;
      if (did) {
        did = { ...did, a: Math.max(0, did.a - this.base), at: Math.max(0, did.at - this.base) };
      }
      let to = core.p;
      if (did && /^(yank|.*case)$/.test(did.op)) to = did.at;
      else if (did && did.op !== "change" && did.line) to = T.bol(Math.min(did.a, T.n));
      to = T.clamp(Math.min(to, T.n));
      if (to !== at.index || at.start !== at.index) this.nav.setCaretIndex(to, false);
    }

    caughtUp() {
      return this.settle();
    }

    // Waits until Docs has seen the selection. When the cursor gets near the edge of the mirror, Docs
    // redraws it a little later and puts the selection back where it was, so this checks.
    async settle() {
      await docsCaughtUp();
      const isRange = () => !this.nav.getSelAndRange().sel?.isCollapsed;
      if (wanted && wanted.anchor !== wanted.focus && this.isFar(wanted.anchor)) {
        // Docs can ignore a selection that starts off the screen, and there is no telling: the next
        // edit would then go where its cursor still is. With only the cursor there is, below.
        const { anchor, focus } = wanted;
        await this.select(anchor, anchor);
        await this.settle();
        this.docsAt = anchor;
        await this.select(anchor, focus);
      }
      if (wanted && this.selected && !(isRange() && this.modeAPI.isVisual())) {
        // Docs may have missed the move and still have text selected, which the next edit would
        // replace. It never misses a key.
        const { anchor, focus } = wanted;
        sendKeyEvent("left");
        await docsCaughtUp();
        await this.select(anchor, focus);
      }
      this.selected = false;
      for (let i = 0; wanted && i < 5; i++) {
        const { anchor, focus } = wanted;
        if (this.isSelected(anchor, focus)) {
          if (anchor !== focus || !readMirror().root.isContentEditable) break;
          // An edit that changes nothing makes Docs show where its own cursor is.
          insertIntoDocs("");
          if (this.isSelected(anchor, focus)) break;
          await docsCaughtUp();
        }
        await this.select(anchor, focus);
      }
      wanted = null;
      this.selected = isRange();
      this.docsAt = this.selected ? this.base + this.nav.caretIndex().focus : this.position();
      const { unsure } = this;
      this.unsure = null;
      if (unsure && await this.wentElsewhere(unsure)) {
        await this.select(unsure.a, unsure.b);
        await this.settle();
        if (!this.isSelected(unsure.a, unsure.b)) return;
        this.insertReplacementText(unsure.str);
        if (this.unsure) this.unsure.tries = unsure.tries + 1;
        await this.settle();
      }
    }

    // Whether a place is more than a few lines from where Docs' cursor was last.
    isFar(at) {
      const { docsAt = 0 } = this, a = Math.min(at, docsAt), b = Math.max(at, docsAt);
      return b - a > 400 || (this.known?.text.slice(a, b).split("\n").length || 0) > 6;
    }

    isSelected(anchor, focus) {
      this.noteText();
      const at = this.nav.caretIndex();
      return this.base + at.anchor === anchor && this.base + at.focus === focus;
    }

    // Selects between two places in the document.
    async select(anchor, focus) {
      this.noteText();
      const end = this.base + (readMirror()?.text.length || 0);
      if (Math.min(anchor, focus) < this.base || Math.max(anchor, focus) > end) {
        wanted = null;
        await this.loadWhole();
      }
      this.nav.setCaretIndex(anchor - this.base, false);
      if (focus !== anchor) this.nav.setCaretIndex(focus - this.base, true);
      await docsCaughtUp();
    }

    // About one time in 600, Docs misses a move of the selection and makes the next edit where its
    // cursor was before. This tells whether it did, and takes back what it put there.
    async wentElsewhere({ a, b, str, old, map, tries }) {
      if (tries > 3 || old.slice(a, b) === str) return false;
      if (readMirror() === map) {
        // Nothing changed. Docs has then put the selection back, or is late.
        const at = this.nav.caretIndex(), { base } = this;
        const moved = base + at.start !== a || base + at.index !== b;
        for (let i = 0; !moved && i < 20 && readMirror() === map; i++) await sleep(10);
      }
      const expected = old.slice(0, a) + str + old.slice(b);
      if (readMirror() !== map) this.noteText();
      if (readMirror() === map || this.known.text !== expected) {
        // The part that is there can look the same with the edit as without it, after pasting a
        // line next to itself for example.
        await this.readWhole();
      }
      const end = this.position();
      if (this.known.text === old) {
        this.edited = null;
        return true;
      }
      // Docs replaced c..d with `str` instead of a..b.
      const { text } = this.known, c = end - str.length, d = old.length - (text.length - end);
      if ((c === a && d === b) || text === expected) return false;
      if (c < 0 || d < c || text !== old.slice(0, c) + str + old.slice(d)) return false;
      const inside = a <= c && d <= b; // Then the rest of a..b can still go.
      const lost = old.slice(c, d);
      if (!inside && (lost.length > 80 || lost.includes("\n"))) {
        // With its formatting. But Docs can undo many edits at once, and then only the text can be
        // put back.
        this.edited = null;
        clickMenu(MENU_ITEMS.undo);
        await waitForDocsMenu();
        if (await this.readWhole() === old) return true;
        clickMenu(MENU_ITEMS.redo);
        await waitForDocsMenu();
        if (await this.readWhole() !== text) {
          this.lost = true;
          return false;
        }
      }
      const [from, to] = inside ? [a, b - (d - c) + str.length] : [c, end];
      await this.select(from, to);
      await this.settle();
      if (!this.isSelected(from, to)) return false;
      this.insertReplacementText(inside ? str : lost);
      if (this.unsure) this.unsure.tries = tries + 1;
      await this.settle();
      return !inside;
    }

    // Looks at the whole document again, whatever was known of it.
    async readWhole() {
      readMirror().whole = false;
      await this.loadWhole();
      const map = readMirror(), { text } = map;
      this.edited = null;
      this.base = 0;
      this.known = { map, text, whole: true, caret: this.nav.caretIndex().index };
      return text;
    }

    needsWhole(result) {
      const { kind } = result, operator = kind.startsWith("operator");
      const near = (n) => {
        if (n < 2) return false;
        const { text } = readMirror() || {}, at = this.nav.caretIndex();
        if (!text || at.index < 0) return false;
        const lines = (t) => t.split("\n").length - 1;
        return Math.min(lines(text.slice(0, at.start)), lines(text.slice(at.index)) - 1) < n;
      };
      const count = result.count || 1;
      if (/textobj$/.test(kind)) {
        return !NEAR_OBJECT.test(result.textobj?.type || "") || near(count);
      }
      if (kind === "operator_self") return near(count);
      if (kind === "command") {
        const id = result.command?.id || "";
        return FAR_COMMAND.test(id) || (/line|yank|paste|_eol/.test(id) && near(count));
      }
      const id = result.motion?.id || "";
      if (IN_LINE.test(id) && !(operator && /^(screen|page|half|display|scroll|para)/.test(id))) {
        return false;
      }
      if (!operator && /^(up|down)$/.test(id) && this.modeAPI.getMode() !== "visualLine") {
        return false;
      }
      return !NEAR.test(id) || near(count + (operator && /down$|^next/.test(id) ? 1 : 0));
    }

    // Has Docs put the whole document in the mirror, by selecting to its start and to its end. Puts
    // the selection and the view back.
    async loadWhole() {
      if (!readMirror() || readMirror().whole) return;
      await this.settle();
      this.noteText();
      const before = this.nav.caretIndex(), { text } = readMirror();
      if (before.index < 0) return;
      const near = (t, i) => [t.slice(Math.max(0, i - 60), i), t.slice(i, i + 60)].join("\0");
      const here = near(text, before.anchor), length = before.focus - before.anchor;
      const pane = document.querySelector(".kix-appview-editor"), top = pane?.scrollTop;
      sendKeyEvent("home", { control: true, shift: true });
      let at = this.nav.caretIndex().anchor; // Now counted from the document's start.
      let all = null;
      for (let i = 0; i < 6 && readMirror().text !== all; i++) {
        // A little after an edit Docs draws the mirror again, with only what is near the cursor.
        if (i) await sleep(60);
        sendKeyEvent("home", { control: true });
        sendKeyEvent("end", { control: true, shift: true });
        all = readMirror().text;
        // A key, which Docs never misses, so that it can't be left with everything selected.
        sendKeyEvent("home", { control: true });
        await this.settle();
      }
      const map = readMirror();
      if (near(map.text, at) !== here) {
        // In a table, Docs selects whole cells. Look for the place by its text.
        const [a, b] = here.split("\0"), found = map.text.indexOf(a + b);
        if (found >= 0) at = found + a.length;
      }
      map.whole = map.text === all;
      this.nav.setCaretIndex(at, false);
      if (length) this.nav.setCaretIndex(at + length, true);
      await this.settle();
      if (pane && pane.scrollTop !== top) pane.scrollTop = top;
      this.noteText();
    }

    // Works out where the mirror's text is in the document, and moves the marks and the other kept
    // positions along with what was edited since the last time.
    noteText() {
      const map = readMirror(), was = this.known;
      if (!map || map === was?.map) {
        if (map) was.caret = this.base + this.nav.caretIndex().index;
        return;
      }
      const caret = this.nav.caretIndex().index;
      let { text } = map, base = 0, move = null;
      const inside = was && !was.whole ? text.indexOf(was.text) : -1;
      if (inside >= 0) move = (i) => i + inside; // More of it was added.
      else if (was) {
        const { edited } = this;
        const at = edited ? edited.caret - caret : -1;
        if (!map.whole && at >= 0 && edited.text.startsWith(text, at)) {
          base = at;
          text = edited.text;
        } else if (!map.whole) {
          const [at, end] = placeSlice(was.text, text, caret, was.caret);
          base = at;
          text = was.text.slice(0, at) + text + was.text.slice(end);
        }
        const old = was.text, max = Math.min(old.length, text.length);
        let head = 0, tail = 0;
        while (head < max && old[head] === text[head]) head++;
        while (tail < max - head && old.at(-1 - tail) === text.at(-1 - tail)) tail++;
        if (old !== text) {
          move = (i) => {
            if (i <= head) return i;
            return i >= old.length - tail ? i + text.length - old.length : head;
          };
        }
      }
      if (move) {
        const all = [this._prevPos, this._lastExitPos, ...Object.values(this.marks)];
        for (const pos of new Set([...all, ...this._jumpList, ...this._changeList])) {
          if (typeof pos?.index === "number") pos.index = move(pos.index);
        }
        if (this._lastVisual) {
          this._lastVisual.start = move(this._lastVisual.start);
          this._lastVisual.end = move(this._lastVisual.end);
        }
      }
      this.edited = null;
      this.base = base;
      this.known = { map, text, whole: map.whole || !!was?.whole, caret: base + caret };
    }

    // The cursor's position in the document, or -1.
    position() {
      this.noteText();
      const { index } = this.nav.caretIndex();
      return index < 0 ? -1 : this.base + index;
    }

    async goTo(position) {
      await this.select(position, position);
    }

    async run(result) {
      if (!this.known?.whole || this.needsWhole(result)) await this.loadWhole();
      if (!/^(display_)?(up|down)$/.test(result.motion?.id)) this.rows = null;
      if (this.modeAPI.isVisual() && result.command?.id !== "visual_reselect") {
        const mode = this.modeAPI.getMode();
        // Motions move the end of the selection, so only commands and operators end it.
        if (result.kind !== "motion") this.rememberVisual(mode);
      }
      switch (result.kind) {
        case "motion":
          return this.execMotion(
            result.motion.id,
            result.count || 1,
            this.modeAPI.isVisual(),
            result.motion.args || {},
            result.hasCount,
          );
        case "operator_motion":
          return this.execOperatorMotion(result);
        case "operator_self":
          return this.execOperatorSelf(result);
        case "operator_textobj":
          return this.execOperatorTextObj(result);
        case "visual_textobj":
          {
            const core = this.core(true);
            const o = core?.object(result.textobj, result.count || 1);
            if (core && !o) return;
            if (o) {
              if (o.line && this.modeAPI.getMode() !== "visualLine") {
                this.modeAPI.setMode("visualLine");
              }
              core.st.anchor = o.a;
              this.selectTo(core, o.line ? o.b : core.T.prev(o.b));
              return;
            }
          }
          this.selectTextObject(result.textobj);
          return;
        case "command":
          // Mode gating based on config-provided modes
          const curMode = this.modeAPI.getMode();
          const modes = result.command && result.command.modes;
          if (modes && !modes.includes(curMode)) return; // ignore if explicitly gated
          return this.execCommand(result.command.id, result);
        default:
          return;
      }
    }

    setLastChange(change) {
      this._lastChange = change;
    }
    // startInsert records what triggered insert-mode entry so '.' can replay it.
    //   opts: {
    //     id: 'insert_before' | 'append_after' | ... | 'substitute_char' | 'change_operator_motion' | ...
    //     count: entry count (e.g., 5 for "5i")
    //     kind: 'insert' (default) | 'replace' | 'change'
    //     // For 'change' kind, any of:
    //     operator, motion, textobj, register
    //   }
    // Backwards-compatible: if first arg is a string, treat as legacy (id, count) signature.
    startInsert(optsOrId, legacyCount) {
      let opts;
      if (typeof optsOrId === "string") {
        opts = { id: optsOrId, count: legacyCount || 1, kind: "insert" };
      } else {
        opts = Object.assign({ kind: "insert", count: 1 }, optsOrId || {});
      }
      this._pendingInsertCmd = opts;
    }
    // finishInsert: called on ESC. ops is an array of {type:'text',value} or {type:'bs',count}.
    // For backwards compat, accepts a plain string and converts to a single text op.
    async finishInsert(ops) {
      await this.settle();
      await this.recordInsert(ops);
      await this.settle();
      // Leaving insert mode puts the cursor on the character before it.
      const core = this.core();
      if (!core) return;
      const { T, p } = core;
      if (p > T.ls(p)) this.nav.setCaretIndex(T.prev(p), false);
      await this.settle();
    }

    // A key that was pressed while Docs was busy, now that insert mode is on.
    typeKey(key) {
      if (key.length === 1) this.insertReplacementText(key);
      else {
        const name =
          { Enter: "enter", Backspace: "backspace", Tab: "tab", Delete: "delete" }[key] ||
          key.replace("Arrow", "").toLowerCase();
        if (KEY_CODES[name]) sendKeyEvent(name, {});
      }
    }

    async recordInsert(ops) {
      if (!this._pendingInsertCmd) return;
      const entry = this._pendingInsertCmd;
      this._pendingInsertCmd = null;
      let opsArr;
      if (Array.isArray(ops)) opsArr = ops;
      else if (typeof ops === "string" && ops.length > 0) opsArr = [{ type: "text", value: ops }];
      else opsArr = [];
      this._lastChange = {
        type: entry.kind || "insert",
        entryId: entry.id,
        entryCount: entry.count || 1,
        ops: opsArr,
        operator: entry.operator,
        motion: entry.motion,
        textobj: entry.textobj,
        register: entry.register,
      };
      // Vim: a count on i/I/a/A repeats the typed text (e.g. 5ifoobar<Esc>
      // inserts foobar 5 times). The first copy is already in the document;
      // insert the remaining copies now. (Change/replace counts apply to the
      // deletion instead, so they are deliberately excluded.)
      const extra = (entry.count || 1) - 1;
      if (extra > 0 && opsArr.length && this._insertCountRepeatsText(entry.id)) {
        const copies = [];
        for (let r = 0; r < extra; r++) copies.push(...opsArr);
        await this._applyInsertOps(copies);
      }
    }
    // Pure character-insert entries whose count multiplies the typed text.
    // o/O create lines up front and change/replace counts size the deletion.
    _insertCountRepeatsText(entryId) {
      return entryId === "insert_before" || entryId === "insert_start_line" ||
        entryId === "append_after" || entryId === "append_end_line";
    }
    // Ops expanded by the entry count, for '.' replay (mirrors finishInsert).
    _expandedInsertOps(c) {
      const ops = c.ops || [];
      if ((c.entryCount || 1) > 1 && this._insertCountRepeatsText(c.entryId)) {
        const out = [];
        for (let r = 0; r < (c.entryCount || 1); r++) out.push(...ops);
        return out;
      }
      return ops;
    }
    async replayLastChange(overrideCount) {
      const c = this._lastChange;
      if (!c) return false;
      const useCount = (overrideCount && overrideCount > 0) ? overrideCount : (c.count || 1);
      switch (c.type) {
        case "operator_motion":
          return this.execOperatorMotion({
            operator: c.operator,
            motion: c.motion,
            count: useCount,
            register: c.register,
          });
        case "operator_self":
          return this.execOperatorSelf({
            operator: c.operator,
            count: useCount,
            register: c.register,
          });
        case "operator_textobj":
          return this.execOperatorTextObj({
            operator: c.operator,
            textobj: c.textobj,
            register: c.register,
          });
        case "command":
          return this.execCommand(c.id, {
            count: useCount,
            register: c.register,
            command: { id: c.id, args: c.args || {}, modes: ["normal"] },
          });
        case "insert": {
          // Repeat the whole positioning + insertion sequence useCount times so that
          // counts on '.' (e.g., '5.') multiply the effect, matching Vim semantics.
          const savedChange = this._lastChange;
          const savedPending = this._pendingInsertCmd;
          for (let r = 0; r < useCount; r++) {
            await this._replayInsertEntry(c.entryId, c.entryCount || 1);
            await this._applyInsertOps(this._expandedInsertOps(c));
          }
          this._lastChange = savedChange;
          this._pendingInsertCmd = savedPending;
          this.modeAPI.setMode("normal");
          return true;
        }
        case "replace": {
          // R-mode replay: overwrite chars under cursor according to ops. Repeat useCount times.
          const savedChange = this._lastChange;
          const savedPending = this._pendingInsertCmd;
          for (let r = 0; r < useCount; r++) {
            await this._applyReplaceOps(c.ops || []);
          }
          this._lastChange = savedChange;
          this._pendingInsertCmd = savedPending;
          this.modeAPI.setMode("normal");
          return true;
        }
        case "change": {
          // Re-execute the original deletion phase, then re-insert recorded ops. Repeat useCount times.
          const savedChange = this._lastChange;
          const savedPending = this._pendingInsertCmd;
          for (let r = 0; r < useCount; r++) {
            await this._replayChangeDeletion(c);
            await this._applyInsertOps(c.ops || []);
          }
          this._lastChange = savedChange;
          this._pendingInsertCmd = savedPending;
          this.modeAPI.setMode("normal");
          return true;
        }
        default:
          return false;
      }
    }

    // Re-execute the cursor positioning that the original insert-entry command performed,
    // without touching _lastChange / _pendingInsertCmd state.
    async _replayInsertEntry(entryId, entryCount) {
      const needsWait = entryId === "open_below" || entryId === "open_above";
      const placed = entryId !== "insert_before" && this.placeForInsert(entryId);
      switch (entryId) {
        case "insert_before":
          break;
        case "insert_start_line":
          if (!placed) Adapter.home({});
          break;
        case "append_after":
          if (!placed) Adapter.right({});
          break;
        case "append_end_line":
          if (!placed) Adapter.end({});
          break;
        case "open_below":
          if (!placed) Adapter.end({});
          repeat(entryCount || 1, () => sendKeyEvent("enter", {}));
          break;
        case "open_above": {
          const t = entryCount || 1;
          for (let i = 0; i < t; i++) {
            if (!placed || i) Adapter.home({});
            sendKeyEvent("enter", {});
            Adapter.up({});
          }
          break;
        }
        default:
          break;
      }
      if (needsWait) await this.settle();
    }

    // Apply ops in sequence: text inserts via insertReplacementText, bs sends backspace keystrokes.
    async _applyInsertOps(ops) {
      if (!Array.isArray(ops)) return;
      for (const op of ops) {
        if (op.type === "text" && op.value) {
          this.insertReplacementText(op.value);
          await this.settle();
        } else if (op.type === "bs" && op.count > 0) {
          for (let i = 0; i < op.count; i++) Adapter.backspace({});
          await this.settle();
        } else if (op.type === "delete_word") {
          this.deleteWordBackwardSync();
          await this.settle();
        } else if (op.type === "dedent") {
          sendKeyEvent("tab", { shift: true });
          await this.settle();
        }
      }
    }
    // Vim <C-W>: erase back to the start of the previous word (synchronous
    // selection step; callers wait for Docs afterwards).
    deleteWordBackwardSync() {
      const d = this.nav.prevStartDelta("word");
      if (d > 0) {
        this.nav.moveLeftBy(d, true);
        this.insertReplacementText("");
      } else {
        Adapter.backspace({});
      }
    }
    getRegisterText(name) {
      const key = (name && typeof name === "string") ? name : '"';
      const reg = this.registers[key] || this.registers['"'];
      if (typeof reg === "string") return reg;
      return (reg && reg.text) || "";
    }

    // R-mode replay: each text char overwrites the char under cursor (extend right + replace),
    // each bs moves cursor left without deleting (vim R-mode BS semantics, simplified).
    async _applyReplaceOps(ops) {
      if (!Array.isArray(ops)) return;
      for (const op of ops) {
        if (op.type === "text" && op.value) {
          for (const ch of op.value) {
            Adapter.right({ shift: true });
            await this.settle();
            this.insertReplacementText(ch);
            await this.settle();
          }
        } else if (op.type === "bs" && op.count > 0) {
          for (let i = 0; i < op.count; i++) {
            Adapter.left({});
            await this.settle();
          }
        }
      }
    }

    // Re-execute the deletion phase of a change-family command (c/s/S/C and operator change).
    async _replayChangeDeletion(c) {
      const reg = c.register;
      switch (c.entryId) {
        case "substitute_char": {
          const n = c.entryCount || 1;
          repeat(n, () => Adapter.right({ shift: true }));
          await this.settle();
          this.insertReplacementText("");
          await this.settle();
          return;
        }
        case "substitute_line": {
          const again = { operator: "change", count: c.entryCount || 1 };
          if (this.selectForOperator(again) === null) this.selectWholeLines(again.count);
          await this.settle();
          this.insertReplacementText("");
          await this.settle();
          return;
        }
        case "change_to_eol": {
          this.selectToEol("change", c.entryCount || 1);
          this._lastSelType = "char";
          await this.settle();
          this.applyOperator("change", reg);
          await this.settle();
          return;
        }
        case "change_operator_motion": {
          this._lastSelType = "char";
          const again = { operator: "change", motion: c.motion, count: c.entryCount || 1 };
          if (this.selectForOperator(again) === null) {
            this.selectByMotion(c.motion, c.entryCount || 1);
          }
          await this.settle();
          this.applyOperator("change", reg);
          await this.settle();
          return;
        }
        case "change_operator_self": {
          const again = { operator: "change", count: c.entryCount || 1 };
          if (this.selectForOperator(again) === null) this.selectWholeLines(again.count);
          this._lastSelType = "line";
          await this.settle();
          this.applyOperator("change", reg);
          await this.settle();
          return;
        }
        case "change_operator_textobj": {
          if (!c.textobj) return;
          const ok = this.selectForOperator({ operator: "change", textobj: c.textobj }) ??
            this.selectTextObject(c.textobj);
          if (!ok) return;
          this._lastSelType =
            (c.textobj.type === "paragraph_inner" || c.textobj.type === "paragraph_around")
              ? "line"
              : "char";
          await this.settle();
          this.applyOperator("change", reg);
          await this.settle();
          return;
        }
        default:
          return;
      }
    }

    _recordJumpBeforeMove() {
      const index = this.position();
      if (index < 0) return;
      this._prevPos = { index };
      const pos = { index };
      const last = this._jumpList[this._jumpList.length - 1];
      if (!last || last.index !== pos.index) this._jumpList.push(pos);
      this._jumpIdx = this._jumpList.length - 1;
    }

    moveToCaretIndex(targetIndex) {
      const ci = this.nav.caretIndex();
      if (!ci || ci.index < 0) return;
      const target = Math.max(ci.min, Math.min(targetIndex, ci.max));
      // Fast path: set selection directly
      const ok = this.nav.setCaretIndex(target, false);
      if (ok) return;
      // Fallback: arrow-walk (rare)
      const delta = target - ci.index;
      if (delta > 0) this.nav.moveRightBy(delta, false);
      else if (delta < 0) this.nav.moveLeftBy(-delta, false);
    }

    jumpToPosition(pos) {
      if (pos) this.moveToCaretIndex(pos.index);
    }

    pushChangePosition() {
      const index = this.position();
      if (index < 0) return;
      const pos = { index };
      const last = this._changeList[this._changeList.length - 1];
      if (!last || last.index !== pos.index) {
        this._changeList.push(pos);
        this._changeIdx = this._changeList.length - 1;
      }
    }

    // (helpers are provided by this.nav)

    execMotion(id, count, withShift, args = {}, has = false) {
      // Arrow keys do up and down, which then follow the lines on screen, and scrolling and
      // paragraph jumps are Docs' own. Everything else depends only on the text.
      const line = this.modeAPI.getMode() === "visualLine";
      if (
        !/^(display|screen|page|half_page|scroll|search|paragraph)/.test(id) &&
        (line || !/^(up|down)$/.test(id))
      ) {
        // "``", "'.": places that are remembered without setting a mark.
        const special = { "`": "prev_pos", "'": "prev_pos", ".": "last_change", "^": "last_exit" };
        const place = /^mark_/.test(id) && !withShift && special[args?.char];
        if (place) {
          return this.execCommand("jump_" + place, {}).then(() => {
            if (id === "mark_line") this.coreMotion("first_non_blank", 1, false, {});
          });
        }
        const jump = /^(first_line|last_line|match_pair|mark_)/.test(id);
        if (jump) this._recordJumpBeforeMove();
        if (this.coreMotion(id, count, this.modeAPI.isVisual(), args, has) !== null) return;
      }
      if (this.modeAPI.getMode() === "visual" && /^(display_)?(up|down)$/.test(id)) {
        return this.visualRows(/up$/.test(id) ? -count : count);
      }
      const S = withShift ? { shift: true } : {};
      const nav = this.nav;
      const curMode = this.modeAPI.getMode();
      // In visualLine, ignore motions that are horizontal or charwise-only to avoid breaking linewise selection
      if (curMode === "visualLine") {
        const disallow = id === "left" || id === "right" ||
          id === "line_start" || id === "line_end" || id === "first_non_blank" ||
          id === "last_non_blank" ||
          id === "match_pair" ||
          id.startsWith("word_") || id.startsWith("WORD_") ||
          id.startsWith("find_") || id.startsWith("till_") ||
          id === "repeat_ft" || id === "repeat_ft_back";
        if (disallow) return;
      }
      switch (id) {
        case "left":
          if (curMode === "visualLine") /* no-op in visual-line */ break;
          repeat(count, () => Adapter.left(S));
          break;
        case "right":
          if (curMode === "visualLine") /* no-op in visual-line */ break;
          repeat(count, () => Adapter.right(S));
          break;
        case "up":
          if (curMode === "visualLine") {
            this.visualLineUp(count);
            break;
          }
          repeat(count, () => Adapter.up(S));
          break;
        case "down":
          if (curMode === "visualLine") {
            this.visualLineDown(count);
            break;
          }
          repeat(count, () => Adapter.down(S));
          break;
        case "display_up":
          if (curMode === "visualLine") {
            this.visualLineUp(count);
            break;
          }
          repeat(count, () => Adapter.up(S));
          break;
        case "display_down":
          if (curMode === "visualLine") {
            this.visualLineDown(count);
            break;
          }
          repeat(count, () => Adapter.down(S));
          break;
        case "line_start":
          Adapter.home(S);
          break;
        case "first_non_blank": {
          // Move to start of current visual line (respects wrapping)
          Adapter.home({ shift: withShift });
          // Then skip over whitespace to first non-blank
          const d = nav.firstNonBlankForwardDelta();
          if (d > 0) nav.moveRightBy(d, withShift);
          break;
        }
        case "first_non_blank_down": {
          // In Vim, _ with count n moves down n-1 lines then to first non-blank
          if (count > 1) repeat(count - 1, () => Adapter.down(S));
          // Move to start of current visual line (respects wrapping)
          Adapter.home({ shift: withShift });
          // Then skip over whitespace to first non-blank
          const d = nav.firstNonBlankForwardDelta();
          if (d > 0) nav.moveRightBy(d, withShift);
          break;
        }
        case "line_end":
          Adapter.end(S);
          break;
        case "last_non_blank": {
          Adapter.end(S);
          let d = 0;
          while (true) {
            const ch = nav.peekLeftCharN(d + 1);
            if (ch == null) break;
            if (!nav.isWhitespace(ch)) break;
            d++;
            if (d > nav.MAX_SCAN) break;
          }
          if (d > 0) nav.moveLeftBy(d, withShift);
          break;
        }
        // All 'word' motions use scanning; 'WORD' motions use non-whitespace scanning
        case "word_start_fwd":
          for (let i = 0; i < count; i++) {
            const d = nav.nextStartDelta("word");
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        case "WORD_start_fwd":
          for (let i = 0; i < count; i++) {
            const d = nav.nextStartDelta("WORD");
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        case "word_end_fwd":
          for (let i = 0; i < count; i++) {
            const d = nav.nextEndDelta("word");
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        case "WORD_end_fwd":
          for (let i = 0; i < count; i++) {
            const d = nav.nextEndDelta("WORD");
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        case "word_start_back":
          for (let i = 0; i < count; i++) {
            const d = nav.prevStartDelta("word");
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        case "WORD_start_back":
          for (let i = 0; i < count; i++) {
            const d = nav.prevStartDelta("WORD");
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        case "word_end_back":
          for (let i = 0; i < count; i++) {
            const d = nav.prevEndDelta("word");
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        case "WORD_end_back":
          for (let i = 0; i < count; i++) {
            const d = nav.prevEndDelta("WORD");
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        case "first_line":
          if (count > 1) this.gotoLine(count, withShift);
          else Adapter.ctrlHome(S);
          break;
        case "last_line":
          if (count > 1) this.gotoLine(count, withShift);
          else Adapter.ctrlEnd(S);
          break;
        case "screen_top":
          Adapter.pageUp(S);
          break;
        case "screen_middle":
          scrollSelectionIntoView("center");
          break;
        case "screen_bottom":
          Adapter.pageDown(S);
          break;
        case "scroll_down":
          Adapter.down({ ...S });
          break;
        case "scroll_up":
          Adapter.up({ ...S });
          break;
        case "page_up":
          Adapter.pageUp(S);
          break;
        case "page_down":
          Adapter.pageDown(S);
          break;
        case "half_page_down":
          Adapter.pageDown(S);
          break;
        case "half_page_up":
          Adapter.pageUp(S);
          break;
        case "match_pair":
          nav.matchPairMove(withShift) || this.stub("match_pair");
          break;
        case "find_next": {
          const ch = args.char;
          if (!ch) break;
          this.lastFind = { dir: "right", target: ch, till: false };
          for (let i = 0; i < count; i++) {
            const d = nav.findRightDelta(ch, false);
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        }
        case "till_next": {
          const ch = args.char;
          if (!ch) break;
          this.lastFind = { dir: "right", target: ch, till: true };
          for (let i = 0; i < count; i++) {
            const d = nav.findRightDelta(ch, true);
            if (d > 0) nav.moveRightBy(d, withShift);
          }
          break;
        }
        case "find_prev": {
          const ch = args.char;
          if (!ch) break;
          this.lastFind = { dir: "left", target: ch, till: false };
          for (let i = 0; i < count; i++) {
            const d = nav.findLeftDelta(ch, false);
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        }
        case "till_prev": {
          const ch = args.char;
          if (!ch) break;
          this.lastFind = { dir: "left", target: ch, till: true };
          for (let i = 0; i < count; i++) {
            const d = nav.findLeftDelta(ch, true);
            if (d > 0) nav.moveLeftBy(d, withShift);
          }
          break;
        }
        case "paragraph_fwd":
          repeat(count, () => Adapter.ctrlDown(S));
          break;
        case "paragraph_back":
          repeat(count, () => Adapter.ctrlUp(S));
          break;
        case "scroll_top":
          scrollSelectionIntoView("top");
          break;
        case "scroll_center":
          scrollSelectionIntoView("center");
          break;
        case "scroll_bottom":
          scrollSelectionIntoView("bottom");
          break;
        case "repeat_ft": {
          const lf = this.lastFind;
          if (!lf) break;
          const times = count;
          if (lf.dir === "right") {
            for (let i = 0; i < times; i++) {
              const d = nav.findRightDelta(lf.target, lf.till);
              if (d > 0) nav.moveRightBy(d, withShift);
            }
          } else {for (let i = 0; i < times; i++) {
              const d = nav.findLeftDelta(lf.target, lf.till);
              if (d > 0) nav.moveLeftBy(d, withShift);
            }}
          break;
        }
        case "repeat_ft_back": {
          const lf = this.lastFind;
          if (!lf) break;
          const times = count;
          if (lf.dir === "right") {
            for (let i = 0; i < times; i++) {
              const d = nav.findLeftDelta(lf.target, lf.till);
              if (d > 0) nav.moveLeftBy(d, withShift);
            }
          } else {for (let i = 0; i < times; i++) {
              const d = nav.findRightDelta(lf.target, lf.till);
              if (d > 0) nav.moveRightBy(d, withShift);
            }}
          break;
        }
        default:
          return this.coreMotion(id, count, withShift, args);
      }
    }

    // The engine that ordinary fields use, on a copy of the document's text. It works out where
    // things are, and Docs does the editing. Null when the text can't be read.
    core(visual = false) {
      this.noteText();
      const text = this.nav.extractDocumentText().replace(/\n$/, "");
      const at = this.nav.caretIndex();
      if (!text || !at || at.index < 0 || !this.nav.getFocusPathAndOffset()) return null;
      const marks = {};
      for (const [name, m] of Object.entries(this.marks)) marks[name] = m.index - this.base;
      const core = Object.assign(Object.create(VimCore.prototype), {
        T: new VimText(text),
        p: Math.min(at.index, text.length),
        st: { marks },
        s: {},
        host: {},
        lastFind: this.coreFind,
        isVisual: () => visual,
        mode: () => this.modeAPI.getMode(),
      });
      core.st.anchor = core.p;
      if (visual) {
        // A forward selection ends after the character the cursor is on.
        const line = core.mode() === "visualLine";
        core.p = at.focus > at.anchor && !line ? core.T.prev(at.focus) : at.focus;
        core.st.anchor = at.focus < at.anchor && !line ? core.T.prev(at.anchor) : at.anchor;
      }
      return core;
    }

    // Moves the selection's end to `p`, keeping the characters (or lines) at both ends inside.
    selectTo(core, p) {
      const { T } = core, { anchor } = core.st;
      if (core.mode() === "visualLine") {
        const down = T.lineNo(p) >= T.lineNo(anchor);
        this.nav.setCaretIndex(down ? T.ls(anchor) : T.le(anchor), false);
        this.nav.setCaretIndex(down ? T.le(p) : T.ls(p), true);
      } else {
        this.nav.setCaretIndex(p >= anchor ? anchor : T.next(anchor), false);
        this.nav.setCaretIndex(p >= anchor ? T.next(p) : p, true);
      }
    }

    // Moves the selection's end up or down rows on the screen. Docs goes to what is right above or
    // below its cursor, so the arrow keys have to start in front of the character Vim's cursor is on,
    // and a selection ends behind it.
    async visualRows(count) {
      const core = this.core(true);
      if (!core) return;
      const { T, p, st: { anchor } } = core, at = this.base + p;
      const ends = [this.base + anchor, this.base + T.next(anchor)];
      // Going on from where the first of several of these started keeps the column past short rows.
      const was = this.rows?.at === at ? this.rows : { from: at, n: 0 };
      const { from } = was, n = was.n + count;
      await this.select(from, from);
      await this.settle();
      let before = from;
      for (let i = 0; i < Math.abs(n); i++) {
        before = this.position();
        n < 0 ? Adapter.up() : Adapter.down();
      }
      await docsCaughtUp(); // Until then Docs would ignore the new selection.
      const now = this.position(), { T: t } = this.core() || {};
      if (!t) return;
      const to = t.clamp(now - this.base), head = this.base + to, next = this.base + t.next(to);
      // In the first or last row, the key goes to the end of it instead.
      const edge = (now === 0 || now - this.base >= t.n) &&
        t.lineNo(to) === t.lineNo(t.clamp(before - this.base));
      this.rows = edge ? null : { from, n, at: head };
      if (head >= ends[0]) await this.select(ends[0], next);
      else await this.select(ends[1], head);
    }

    // Runs one of the engine's commands on the copy and makes the same change in Docs, touching
    // only the characters that differ. Returns null if the text can't be read.
    async viaCore(run) {
      const core = this.core();
      if (!core) return null;
      let edit = null, caret = core.p;
      core.edit = (a, b, str) => {
        const old = core.T.t.slice(a, b);
        core.T = new VimText(core.T.t.slice(0, a) + str + core.T.t.slice(b));
        let head = 0, tail = 0;
        const max = Math.min(old.length, str.length);
        while (head < max && old[head] === str[head]) head++;
        while (tail < max - head && old.at(-1 - tail) === str.at(-1 - tail)) tail++;
        edit = { a: a + head, b: b - tail, str: str.slice(head, str.length - tail) };
      };
      core.commit = (q) => {
        if (q != null) caret = core.T.clamp(q);
      };
      core.record = () => {};
      run(core);
      if (edit) {
        this.pushChangePosition();
        caret += this.base;
        if (!(await this.applyEdits([edit]))) return false;
        await this.goTo(caret);
      } else this.nav.setCaretIndex(caret, false);
      return !!edit;
    }

    // For D, C and Y. Falls back to the End key, which stops at the end of the line on screen.
    selectToEol(operator, count) {
      const found = this.selectForOperator({ operator, motion: { id: "line_end" }, count });
      if (found !== null) return found;
      Adapter.end({ shift: true });
      if (count > 1) {
        repeat(count - 1, () => {
          Adapter.right({ shift: true });
          Adapter.end({ shift: true });
        });
      }
      this._lastSelType = "char";
      return null;
    }

    // Puts the caret where typing should start. False if the text can't be read.
    placeForInsert(id) {
      const core = this.core();
      if (!core) return false;
      const { T, p } = core;
      const to = id === "append_after"
        ? (T.eol(p) ? p : T.next(p))
        : id === "insert_start_line"
        ? T.firstNonBlank(p)
        : id === "open_above"
        ? T.ls(p)
        : T.le(p);
      this.nav.setCaretIndex(to, false);
      return true;
    }

    // Moves like the engine would. Null if the text can't be read.
    coreMotion(id, count, visual, args, has = true) {
      const core = this.core(visual);
      if (!core) return null;
      const m = core.motion(id, count, has, args || {}, null);
      this.coreFind = core.lastFind;
      if (!m || m.p === core.p) return false;
      if (visual) this.selectTo(core, m.p);
      else this.nav.setCaretIndex(core.T.clamp(m.p), false);
      return true;
    }

    // In visual line mode, widens the selection to whole lines, for `op`.
    async selectVisualLines(op) {
      if (this.modeAPI.getMode() !== "visualLine") return;
      const core = this.core();
      const at = this.nav.caretIndex();
      if (!core || at.start == null) return;
      this.selectLines(core.T, Math.min(at.start, core.T.n), Math.min(at.index, core.T.n), op);
      await this.settle();
    }

    selectedLines() {
      const core = this.core(), at = this.nav.caretIndex();
      if (!core) return null;
      return [core.T.lineNo(at.start), core.T.lineNo(Math.max(at.start, at.index - 1))];
    }

    selectLines(T, a, b, op) {
      a = T.ls(a);
      b = T.le(b);
      this._lastSelText = T.t.slice(a, b) + "\n";
      if (op === "delete") {
        if (b < T.n) b++;
        else if (a > 0) a--;
      }
      this.nav.setCaretIndex(a, false);
      if (b > a) this.nav.setCaretIndex(b, true);
    }

    selectForOperator(result) {
      const id = result.motion?.id || "";
      if (/^(display|screen|page|half_page|scroll|search|paragraph)/.test(id)) return null;
      const core = this.core();
      if (!core) return null;
      let range = null;
      core.operate = (op, a, b, line, _reg, opts) => {
        if (line) a = core.T.ls(a);
        range = { a, b, line };
        this._operated = { op, a: this.base + a, line, at: this.base + (opts?.at ?? a) };
        return core.p;
      };
      core.commit = core.commitOp = () => {};
      const r = { ...result, count: result.count || 1 };
      if (r.motion) core.operatorMotion(r);
      else if (r.textobj) core.operatorObject(r);
      else core.operatorSelf(r);
      this.coreFind = core.lastFind;
      if (!range) return false;
      const { a, b, line } = range;
      this._lastSelType = line ? "line" : "char";
      if (line) {
        this.selectLines(core.T, a, b, r.operator);
        return true;
      }
      this.nav.setCaretIndex(a, false);
      if (b > a) this.nav.setCaretIndex(b, true);
      return true;
    }

    selectByMotion(motion, count) {
      this.execMotion(motion.id, count, true, motion.args || {});
    }

    applyOperator(op, register) {
      focusEditor();
      const selected = getSelectedText();
      const exact = this._lastSelText;
      this.noteText();
      const start = this.base + this.nav.caretIndex().start;
      this._operated ||= { op, a: start, at: start, line: this._lastSelType === "line" };
      this._lastSelText = null;
      const setReg = (name, text, type) => {
        const r = (name && typeof name === "string") ? name : '"';
        const obj = { text: text || "", type: type || "char" };
        this.registers[r] = obj;
        this.registers['"'] = obj;
      };
      switch (op) {
        case "delete":
          if (selected && selected.length) {
            let toYank = exact || selected;
            let toType = this._lastSelType || "char";
            if (toType === "line" && !toYank.endsWith("\n")) toYank += "\n";
            setReg(register, toYank, toType);
            this.insertReplacementText("");
          } else {
            Adapter.delete({});
          }
          return;
        case "yank": {
          let clipboardText = "";
          if (selected && selected.length) {
            let toYank = exact || selected;
            let toType = this._lastSelType || "char";
            if (toType === "line" && !toYank.endsWith("\n")) toYank += "\n";
            setReg(register, toYank, toType);
            clipboardText = toYank;
          } else {
            // No selection (e.g. count consumed elsewhere): nothing to copy.
          }
          copyToSystemClipboard(clipboardText || selected || "");
          return; // placeCursor() drops the selection.
        }
        case "change":
          if (selected && selected.length) {
            setReg(register, exact || selected, this._lastSelType || "char");
            this.insertReplacementText("");
          }
          this.modeAPI.setMode("insert");
          return;
        case "indent": {
          // Indent current selection (or current line) once using Tab
          if (!selected || !selected.length) this.selectWholeLines(1);
          sendKeyEvent("tab", {});
          return;
        }
        case "dedent": {
          // Dedent current selection (or current line) once using Shift+Tab
          if (!selected || !selected.length) this.selectWholeLines(1);
          sendKeyEvent("tab", { shift: true });
          return;
        }
        case "reindent": {
          // Reindent selection by replacing leading whitespace of each line with base indent of current line
          if (!selected || !selected.length) this.selectWholeLines(1);
          const selText = getSelectedText();
          if (!selText || !selText.length) return;
          const baseIndent = this.computeCurrentLineIndent();
          const out = this.indentBlock(selText, baseIndent || "");
          this.insertReplacementText(out);
          return;
        }
        case "reflow": {
          if (selected && selected.length) {
            const out = this.reflowString(selected);
            this.insertReplacementText(out);
          }
          return;
        }
        case "toggle_case": {
          if (selected && selected.length) {
            const out = Array.from(selected).map((ch) => {
              const lc = ch.toLowerCase();
              const uc = ch.toUpperCase();
              if (ch === lc && ch !== uc) return uc;
              if (ch === uc && ch !== lc) return lc;
              return ch;
            }).join("");
            this.insertReplacementText(out);
          }
          return;
        }
        case "lowercase": {
          if (selected && selected.length) this.insertReplacementText(selected.toLowerCase());
          return;
        }
        case "uppercase": {
          if (selected && selected.length) this.insertReplacementText(selected.toUpperCase());
          return;
        }
        default:
          return this.stub("operator:" + op);
      }
    }

    async execOperatorMotion(result) {
      const { operator, count = 1, opCount } = result;
      let motion = result.motion;
      const times = Math.min(10000, count * (opCount || 1));
      this._lastSelType = "char";
      // Vim quirk: 'cw' and 'cW' behave like 'ce' and 'cE' so trailing whitespace
      // is preserved (lets you change a word without losing the space after it).
      if (operator === "change") {
        if (motion && motion.id === "word_start_fwd") {
          motion = { id: "word_end_fwd", args: motion.args || {} };
        } else if (motion && motion.id === "WORD_start_fwd") {
          motion = { id: "WORD_end_fwd", args: motion.args || {} };
        }
      }
      if (operator === "change") {
        // 'c'+motion enters insert mode; track typed text so '.' can replay the full change.
        this.startInsert({
          id: "change_operator_motion",
          count: times,
          kind: "change",
          operator: "change",
          motion: { id: result.motion.id, args: motion.args || {} },
          register: result.register,
        });
      } else {
        this.setLastChange({
          type: "operator_motion",
          operator,
          motion: { id: motion.id, args: motion.args || {} },
          count: times,
          register: result.register,
        });
      }
      const found = this.selectForOperator(result);
      if (found === false) {
        this._pendingInsertCmd = null;
        return;
      }
      if (found === null) this.selectByMotion(motion, times);
      // Wait for Docs to apply the selection (selectionchange + mutation observers).
      await this.settle();
      this.applyOperator(operator, result.register);
      await this.settle();
    }

    async execOperatorSelf(result) {
      const { operator, count = 1 } = result;
      if (this.selectForOperator(result) === null) this.selectWholeLines(count);
      this._lastSelType = "line";
      if (operator === "change") {
        // 'cc' enters insert mode; track typed text for '.' replay.
        this.startInsert({
          id: "change_operator_self",
          count,
          kind: "change",
          operator: "change",
          register: result.register,
        });
      } else {
        this.setLastChange({ type: "operator_self", operator, count, register: result.register });
      }
      await this.settle();
      this.applyOperator(operator, result.register);
      await this.settle();
    }

    async execOperatorTextObj(result) {
      const { operator, textobj } = result;
      if (!textobj || !textobj.type) {
        this.stub("operator_textobj");
        return;
      }
      const ok = this.selectForOperator(result) ?? this.selectTextObject(textobj);
      if (!ok) {
        this.stub("operator_textobj:" + textobj.type);
        return;
      }
      if (!this._lastSelText) {
        this._lastSelType = /^paragraph_/.test(textobj.type) ? "line" : "char";
      }
      if (operator === "change") {
        // 'ci"', 'caw', etc. enter insert mode; track typed text for '.' replay.
        this.startInsert({
          id: "change_operator_textobj",
          count: 1,
          kind: "change",
          operator: "change",
          textobj,
          register: result.register,
        });
      } else {
        this.setLastChange({
          type: "operator_textobj",
          operator,
          textobj,
          register: result.register,
        });
      }
      // Wait for selection extension to settle before applying.
      await this.settle();
      this.applyOperator(operator, result.register);
      await this.settle();
    }

    selectTextObject(textobj) {
      const t = textobj.type;
      const del = textobj.delims || [];
      switch (t) {
        // words
        case "word":
          return this.selectWordLike("word", false);
        case "word_around":
          return this.selectWordLike("word", true);
        case "WORD":
          return this.selectWordLike("WORD", false);
        case "WORD_around":
          return this.selectWordLike("WORD", true);
        // parentheses / braces via delims
        case "paren_inner": {
          const open = del[0] || "(";
          const close = del[1] || ")";
          return this.selectDelims(open, close, false);
        }
        case "paren_around": {
          const open = del[0] || "(";
          const close = del[1] || ")";
          return this.selectDelims(open, close, true);
        }
        // quotes
        case "quote_inner":
          return (del[0] ? this.selectQuote(del[0], false) : false);
        case "quote_around":
          return (del[0] ? this.selectQuote(del[0], true) : false);
        // paragraphs / sentences
        case "paragraph_inner":
          return this.selectParagraph(false);
        case "paragraph_around":
          return this.selectParagraph(true);
        case "sentence_inner":
          return this.selectSentence(false);
        case "sentence_around":
          return this.selectSentence(true);
        // tags
        case "tag_inner":
          return this.selectTag(false);
        case "tag_around":
          return this.selectTag(true);
        default:
          return false;
      }
    }

    selectWordLike(kind, around) {
      const nav = this.nav;
      // Check if we're already at the start of a word
      const charUnderCursor = nav.peekRightCharN(1);
      const charBefore = nav.peekLeftCharN(1);
      const isAtWordStart = charUnderCursor && nav.classify(charUnderCursor, kind) !== "ws" &&
        (!charBefore || nav.classify(charBefore, kind) === "ws" ||
          nav.classify(charBefore, kind) !== nav.classify(charUnderCursor, kind));

      // Only move left if we're not already at a word start
      if (!isAtWordStart) {
        const leftToStart = nav.prevStartDelta(kind);
        if (leftToStart > 0) nav.moveLeftBy(leftToStart, false);
      }

      let rightToEnd = nav.nextEndDelta(kind);
      if (rightToEnd <= 0) return false;
      nav.moveRightBy(rightToEnd, true);
      if (around) {
        let extra = 0;
        let guard = 0;
        while (true) {
          const ch = nav.peekRightCharN(extra + 1);
          if (ch == null) break;
          if (!nav.isWhitespace(ch)) break;
          extra++;
          if (++guard > nav.MAX_SCAN) break;
        }
        if (extra > 0) nav.moveRightBy(extra, true);
      }
      return true;
    }

    selectDelims(open, close, includeDelims) {
      const leftDist = this.findEnclosingOpenDelta(open, close);
      if (leftDist != null) {
        this.nav.moveLeftBy(leftDist, false);
        if (!includeDelims) this.nav.moveRightBy(1, false);
        const rightDist = this.findMatchingCloseFromHere(open, close, includeDelims);
        if (rightDist == null) return false;
        this.nav.moveRightBy(rightDist, true);
        return true;
      }
      // Fallback: cursor is not currently inside a pair. Search forward for
      // the next opening delimiter and operate on that pair (Vim-like
      // behaviour for i)/i}/etc when the cursor sits before the pair).
      const fwd = this.findCharForwardDelta(open);
      if (fwd == null) return false;
      // Position cursor at the open delim (includeDelims) or just past it.
      this.nav.moveRightBy(includeDelims ? fwd : fwd + 1, false);
      const rightDist = this.findMatchingCloseFromHere(open, close, includeDelims);
      if (rightDist == null) return false;
      this.nav.moveRightBy(rightDist, true);
      return true;
    }

    // Returns the number of characters between the cursor and the next
    // occurrence of `target` (so `target` is the (delta+1)-th char to the
    // right). Returns null if not found within MAX_SCAN.
    findCharForwardDelta(target) {
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return null;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = 0;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        if (ch === target) {
          sel.removeAllRanges();
          sel.addRange(range);
          return n;
        }
        n++;
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return null;
    }

    // Match the user-typed quote char OR its Docs-smart curly counterparts.
    // Google Docs auto-converts " -> U+201C/U+201D and ' -> U+2018/U+2019,
    // so a literal === comparison would never find a quote in real documents.
    quoteMatcher(q) {
      if (q === '"') {
        return (ch) =>
          ch === '"' || ch === "\u201C" || ch === "\u201D" || ch === "\u201E" || ch === "\u201F";
      }
      if (q === "'") {
        return (ch) =>
          ch === "'" || ch === "\u2018" || ch === "\u2019" || ch === "\u201A" || ch === "\u201B";
      }
      return (ch) => ch === q;
    }

    // Like findCharForwardDelta but accepts a predicate so we can match any
    // of several characters (used for smart-quote variants).
    findPredForwardDelta(pred) {
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return null;
      sel.removeAllRanges();
      sel.addRange(range);
      let n = 0;
      let prevLen = 0;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        if (pred(ch)) {
          sel.removeAllRanges();
          sel.addRange(range);
          return n;
        }
        n++;
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return null;
    }

    selectQuote(q, includeDelim) {
      const isQ = this.quoteMatcher(q);
      // left quote
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return false;
      sel.removeAllRanges();
      sel.addRange(range);
      let left = 0;
      let prevLen = 0;
      let foundL = false;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(0);
        if (isQ(ch)) {
          foundL = true;
          break;
        }
        left++;
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      if (!foundL) {
        // Fallback: no opening quote behind the cursor. Look forward for
        // the next quoted region and operate on it (matches Vim behaviour
        // when the cursor sits before a quoted string on the line).
        const fwd = this.findPredForwardDelta(isQ);
        if (fwd == null) return false;
        // Move past the opening quote so we're inside the quoted region.
        this.nav.moveRightBy(fwd + 1, false);
        const sr0 = this.nav.getSelAndRange();
        if (!sr0.sel || !sr0.range) return false;
        sr0.sel.removeAllRanges();
        sr0.sel.addRange(sr0.range);
        let right2 = 0;
        let pl = 0;
        let foundR2 = false;
        for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
          sr0.sel.modify("extend", "forward", "character");
          const s = sr0.sel.toString();
          const curLen = s.length || 0;
          if (curLen <= pl) break;
          const ch = s.charAt(s.length - 1);
          if (isQ(ch)) {
            foundR2 = true;
            break;
          }
          right2++;
          pl = curLen;
        }
        sr0.sel.removeAllRanges();
        sr0.sel.addRange(sr0.range);
        if (!foundR2) return false;
        if (includeDelim) {
          // Step back over opening quote and extend through closing quote.
          this.nav.moveLeftBy(1, false);
          this.nav.moveRightBy(right2 + 2, true);
        } else {
          // Cursor already sits just past opening quote; extend to before close.
          this.nav.moveRightBy(right2, true);
        }
        return true;
      }

      this.nav.moveLeftBy(left, false);
      // right quote
      const sr2 = this.nav.getSelAndRange();
      if (!sr2.sel || !sr2.range) return false;
      sr2.sel.removeAllRanges();
      sr2.sel.addRange(sr2.range);
      let right = 0;
      prevLen = 0;
      let foundR = false;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sr2.sel.modify("extend", "forward", "character");
        const s = sr2.sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        if (isQ(ch)) {
          foundR = true;
          break;
        }
        right++;
        prevLen = curLen;
      }
      sr2.sel.removeAllRanges();
      sr2.sel.addRange(sr2.range);
      if (!foundR) return false;
      if (includeDelim) {
        // Step back over the opening quote, then extend forward through
        // open + content + close (right + 2 chars).
        this.nav.moveLeftBy(1, false);
        this.nav.moveRightBy(right + 2, true);
      } else {
        // Cursor is already just past the opening quote; extend by `right`
        // characters of inner content (stops just before the closing quote).
        this.nav.moveRightBy(right, true);
      }
      return true;
    }

    selectParagraph(around) {
      // Find blank line boundaries (\n\n) or start/end of document
      const nav = this.nav;
      const { sel, range } = nav.getSelAndRange();
      if (!sel || !range) return false;

      // Move to first non-blank of current line as anchor
      const toLineStart = nav.prevLineBoundaryDelta();
      if (toLineStart > 0) {
        for (let i = 0; i < toLineStart; i++) sel.modify("move", "backward", "character");
      }

      // Scan left to blank line, extending selection backwards
      sel.collapseToStart();
      let prevLen = 0;
      let prevNL = false;
      for (let guard = 0; guard < nav.MAX_SCAN; guard++) {
        sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(0);
        if (ch === "\n") {
          if (prevNL) {
            // Hit double newline - back up one and stop
            sel.modify("extend", "forward", "character");
            break;
          }
          prevNL = true;
        } else {
          prevNL = false;
        }
        prevLen = curLen;
      }

      // Now selection extends from paragraph start to current position
      // Collapse to start (paragraph beginning)
      sel.collapseToStart();

      // inner: skip any leading blank lines
      if (!around) {
        prevLen = 0;
        for (let guard = 0; guard < nav.MAX_SCAN; guard++) {
          sel.modify("extend", "forward", "character");
          const s = sel.toString();
          const curLen = s.length || 0;
          if (curLen <= prevLen) break;
          const ch = s.charAt(s.length - 1);
          if (ch !== "\n") {
            // Hit non-newline, back up and stop
            sel.modify("extend", "backward", "character");
            break;
          }
          prevLen = curLen;
        }
        sel.collapseToEnd();
      }

      // Scan right to blank line, extending selection forwards
      prevLen = 0;
      prevNL = false;
      for (let guard = 0; guard < nav.MAX_SCAN; guard++) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        if (ch === "\n") {
          if (prevNL) {
            if (!around) {
              // For inner, exclude the blank line
              sel.modify("extend", "backward", "character");
            }
            break;
          }
          prevNL = true;
        } else {
          prevNL = false;
        }
        prevLen = curLen;
      }

      return true;
    }

    selectSentence(around) {
      const isEnd = (ch) => ch === "." || ch === "!" || ch === "?";
      const nav = this.nav;
      // Scan left to previous sentence end
      const { sel, range } = nav.getSelAndRange();
      if (!sel || !range) return false;
      sel.removeAllRanges();
      sel.addRange(range);
      let left = 0;
      let prevLen = 0;
      for (let guard = 0; guard < nav.MAX_SCAN; guard++) {
        sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(0);
        if (isEnd(ch)) break;
        left++;
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      if (left > 0) nav.moveLeftBy(left, false);
      if (!around && nav.peekLeftCharN(1) && isEnd(nav.peekLeftCharN(1))) nav.moveRightBy(1, false);
      // Scan right to next sentence end
      const sr2 = nav.getSelAndRange();
      if (!sr2.sel || !sr2.range) return false;
      sr2.sel.removeAllRanges();
      sr2.sel.addRange(sr2.range);
      let right = 0;
      prevLen = 0;
      for (let guard = 0; guard < nav.MAX_SCAN; guard++) {
        sr2.sel.modify("extend", "forward", "character");
        const s = sr2.sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        right++;
        prevLen = curLen;
        const ch = s.charAt(s.length - 1);
        if (isEnd(ch)) break;
      }
      sr2.sel.removeAllRanges();
      sr2.sel.addRange(sr2.range);
      if (around) this.nav.moveRightBy(right + 1, true);
      else this.nav.moveRightBy(right, true);
      return true;
    }

    selectTag(around) {
      const nav = this.nav;
      // Find preceding '<'
      let left = 0;
      let guard = 0;
      let foundL = false;
      while (true) {
        const ch = nav.peekLeftCharN(left + 1);
        if (ch == null) break;
        if (ch === "<") {
          foundL = true;
          break;
        }
        left++;
        if (++guard > nav.MAX_SCAN) break;
      }
      if (!foundL) return false;
      // Get tag name to the right of this '<'
      let i = 0;
      let name = "";
      while (true) {
        const ch = nav.peekRightCharN(i + 1);
        if (ch == null) break;
        if (/\s|>|\//.test(ch)) break;
        name += ch;
        i++;
        if (i > nav.MAX_SCAN) break;
      }
      if (!name) return false;
      // Move caret to the '<'
      if (left > 0) nav.moveLeftBy(left, false);
      if (!around) nav.moveRightBy(1, false); // inside '<'
      // Now find matching closing tag
      let depth = 0;
      let r = 0;
      guard = 0;
      const openPat = `<${name}`;
      const closePat = `</${name}`;
      while (true) {
        const ch = nav.peekRightCharN(r + 1);
        if (ch == null) break;
        r++;
        // naive pattern checks
        const w = this.windowRight(r + 8);
        if (w.startsWith(openPat)) depth++;
        if (w.startsWith(closePat)) {
          if (depth === 0) break;
          else depth--;
        }
        if (++guard > nav.MAX_SCAN) break;
      }
      this.nav.moveRightBy(around ? r + 1 : r, true);
      return true;
    }

    windowRight(n) {
      // returns last n chars of selection.toString() when extended right by n
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return "";
      for (let i = 0; i < n; i++) sel.modify("extend", "forward", "character");
      const s = sel.toString();
      sel.removeAllRanges();
      sel.addRange(range);
      return s.slice(-n);
    }

    findEnclosingOpenDelta(open, close) {
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return null;
      sel.removeAllRanges();
      sel.addRange(range);
      let depth = 0;
      let i = 0;
      let prevLen = 0;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sel.modify("extend", "backward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(0);
        i++;
        if (ch === close) depth++;
        else if (ch === open) {
          if (depth === 0) {
            sel.removeAllRanges();
            sel.addRange(range);
            return i;
          }
          depth--;
        }
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return null;
    }

    findMatchingCloseFromHere(open, close, includeDelims) {
      const { sel, range } = this.nav.getSelAndRange();
      if (!sel || !range) return null;
      sel.removeAllRanges();
      sel.addRange(range);
      let depth = 0;
      let i = 0;
      let prevLen = 0;
      for (let guard = 0; guard < this.nav.MAX_SCAN; guard++) {
        sel.modify("extend", "forward", "character");
        const s = sel.toString();
        const curLen = s.length || 0;
        if (curLen <= prevLen) break;
        const ch = s.charAt(s.length - 1);
        i++;
        if (ch === open) depth++;
        else if (ch === close) {
          if (depth === 0) {
            sel.removeAllRanges();
            sel.addRange(range);
            return includeDelims ? i : (i - 1);
          }
          depth--;
        }
        prevLen = curLen;
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return null;
    }

    // Jump to the start of 1-based document line n (clamped), extending the
    // selection when withShift (operators, visual mode).
    gotoLine(n, withShift = false) {
      try {
        const text = this.nav.extractDocumentText();
        if (text == null) return false;
        const lines = text.split("\n");
        const target = Math.max(1, Math.min(n || 1, Math.max(1, lines.length)));
        let idx = 0;
        for (let i = 1; i < target; i++) idx += lines[i - 1].length + 1;
        if (this.nav.setCaretIndex(idx, withShift)) return true;
      } catch (_) {}
      try {
        if (withShift) Adapter.ctrlEnd({ shift: true });
        else Adapter.ctrlHome({});
      } catch (_) {}
      return false;
    }

    selectWholeLines(count) {
      // Vim-accurate linewise selection: use document text + index so we
      // reliably grab whole lines (including the trailing newline). Falls
      // back to the legacy Ctrl+Up/Ctrl+Down trick if the mirror is missing.
      try {
        const text = this.nav.extractDocumentText();
        const ci = this.nav.caretIndex();
        if (text != null && ci && typeof ci.index === "number" && ci.index >= 0) {
          const lines = text.split("\n");
          const offsets = [0];
          for (let i = 0; i < lines.length - 1; i++) offsets.push(offsets[i] + lines[i].length + 1);
          // Find the line containing ci.index: [offsets[i], offsets[i+1])
          let curLine = 0;
          for (let i = 0; i < lines.length; i++) {
            const next = (i + 1 < offsets.length) ? offsets[i + 1] : text.length + 1;
            if (ci.index < next) {
              curLine = i;
              break;
            }
            if (i === lines.length - 1) curLine = i;
          }
          if (curLine < 0) curLine = 0;
          if (curLine >= lines.length) curLine = Math.max(0, lines.length - 1);
          const startIdx = offsets[curLine] ?? 0;
          let endIdx;
          if (curLine + count >= lines.length) {
            endIdx = text.length;
          } else {
            endIdx = offsets[curLine + count];
          }
          // Don't select the synthetic trailing empty line after the final newline
          if (
            lines.length && lines[lines.length - 1] === "" && endIdx === text.length &&
            startIdx < text.length
          ) {
            // endIdx already at text.length which is correct (includes final newline)
          }
          this.nav.setCaretIndex(startIdx, false);
          this.nav.setCaretIndex(endIdx, true);
          // Verify we actually got a range; fall through to key trick if not
          const selText = getSelectedText();
          if (selText && selText.length) {
            this._lastSelType = "line";
            return;
          }
          // If selection came back empty (e.g. mirror race), try fallback
        }
      } catch (_) {}
      // Fallback: legacy paragraph selection
      Adapter.ctrlUp({});
      Adapter.ctrlDown({ shift: true });
      if (count > 1) {
        repeat(count - 1, () => {
          Adapter.ctrlDown({ shift: true });
        });
      }
      this._lastSelType = "line";
    }

    _persistLastExit(pos) {
      try {
        const key = "vim_last_exit:" + (location && location.pathname ? location.pathname : "");
        if (window.localStorage) window.localStorage.setItem(key, JSON.stringify(pos || {}));
      } catch (_) {}
    }

    _recordLastExit() {
      try {
        const index = this.position();
        if (index < 0) return;
        const pos = { index };
        this._lastExitPos = pos;
        this._persistLastExit(pos);
      } catch (_) {}
    }

    _escapeRegExp(s) {
      return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    // The offset of the match, or -1. Case matters only if the pattern has a capital letter.
    searchFrom(core, source, dir, times = 1) {
      const ignore = this._searchIgnoreCaseOverride ?? (this._searchIgnoreCase || undefined);
      const re = core.compile(source, ignore);
      let at = core.p;
      for (let i = 0; i < Math.max(1, times) && at >= 0; i++) {
        at = core.findPattern(re, at, dir === "forward");
      }
      if (at < 0) this._vimMsg("Pattern not found: " + source, true);
      else {
        this._lastSearch = { pattern: source, dir };
        this._searchHlCleared = false;
        const forward = dir === "forward";
        const wrapped = forward ? at <= core.p : at >= core.p;
        this._vimMsg(
          wrapped
            ? `Search wrapped to the ${forward ? "top" : "bottom"}`
            : (forward ? "/" : "?") + source,
          false,
        );
      }
      return at;
    }

    _searchFindAndMove(pattern, dir, times = 1) {
      const visual = this.modeAPI.isVisual();
      const core = pattern && this.core(visual);
      if (!core) return;
      const at = this.searchFrom(core, pattern, dir, times);
      if (at < 0) return;
      this._recordJumpBeforeMove();
      if (visual) this.selectTo(core, at);
      else this.nav.setCaretIndex(at, false);
    }

    async execCommand(id, result) {
      const count = result.count || 1;
      switch (id) {
        // Insert family
        case "insert_text": {
          if (result.command && result.command.args && result.command.args.text) {
            this.insertReplacementText(result.command.args.text);
          }
          return;
        }
        case "insert_before":
          this.startInsert("insert_before", count);
          this.modeAPI.setMode("insert");
          return;
        case "insert_start_line":
          this.startInsert("insert_start_line", count);
          if (!this.placeForInsert(id)) Adapter.home({});
          this.modeAPI.setMode("insert");
          return;
        case "append_after":
          this.startInsert("append_after", count);
          if (!this.placeForInsert(id)) Adapter.right({});
          this.modeAPI.setMode("insert");
          return;
        case "append_end_line":
          this.startInsert("append_end_line", count);
          if (!this.placeForInsert(id)) Adapter.end({});
          this.modeAPI.setMode("insert");
          return;
        case "open_below":
          this.startInsert("open_below", count);
          if (!this.placeForInsert(id)) Adapter.end({});
          await this.settle();
          repeat(count, () => sendKeyEvent("enter", {}));
          this.modeAPI.setMode("insert");
          return;
        case "open_above": {
          this.startInsert("open_above", count);
          const placed = this.placeForInsert(id);
          await this.settle();
          for (let i = 0; i < (count || 1); i++) {
            if (!placed || i) Adapter.home({});
            sendKeyEvent("enter", {});
            Adapter.up({});
          }
          this.modeAPI.setMode("insert");
          return;
        }
        case "insert_register": {
          const name = (result.command && result.command.args && result.command.args.char) || '"';
          const reg = this.registers[name] || this.registers['"'];
          const textVal = typeof reg === "string" ? reg : (reg?.text || "");
          if (!textVal) return;
          this.insertReplacementText(textVal);
          return;
        }
        // Insert-mode control commands (previously parsed but silently dropped).
        case "insert_delete_char_back":
          Adapter.backspace({});
          return;
        case "insert_delete_word": {
          this.deleteWordBackwardSync();
          await this.settle();
          return;
        }
        case "insert_line_break":
          sendKeyEvent("enter", {});
          return;
        case "insert_indent":
          sendKeyEvent("tab", {});
          return;
        case "insert_dedent":
          sendKeyEvent("tab", { shift: true });
          return;
        case "insert_autocomplete_next":
          Adapter.down({});
          return;
        case "insert_autocomplete_prev":
          Adapter.up({});
          return;
        case "insert_temp_normal":
          return;

        // Replace / join / substitute / to EOL
        // handled by the content script (<C-O>)
        case "replace_char": {
          const ch = result.command && result.command.args && result.command.args.char;
          if (!ch) return;
          const times = Math.max(1, result.count || 1);
          const core = this.core();
          if (core) {
            const { T, p } = core;
            let end = p;
            for (let i = 0; i < times; i++) {
              if (T.eol(end)) return;
              end = T.next(end);
            }
            const last = this.base + p + ch.length * (times - 1);
            await this.applyEdits([{ a: p, b: end, str: ch.repeat(times) }]);
            await this.goTo(last);
          } else {
            repeat(times, () => Adapter.right({ shift: true }));
            this.insertReplacementText(ch.repeat(times));
          }
          this.setLastChange({
            type: "command",
            id: "replace_char",
            count: times,
            args: { char: ch },
          });
          return;
        }
        case "replace_mode": {
          if (this.modeAPI && typeof this.modeAPI.setReplaceMode === "function") {
            this.modeAPI.setReplaceMode(true);
          }
          // Track the whole R session for '.' repeat; finishInsert on ESC will record ops.
          this.startInsert({ id: "replace_mode", count, kind: "replace" });
          this.modeAPI.setMode("insert");
          return;
        }
        case "join_lines":
        case "join_lines_no_space": {
          const space = id === "join_lines";
          this.setLastChange({ type: "command", id, count });
          for (let i = 0; i < Math.max(1, count - 1); i++) {
            const done = await this.viaCore((core) => core.join(2, space));
            if (done === false) return;
            if (done === null) this.joinOnce(space);
          }
          return;
        }
        case "substitute_char": {
          this.startInsert({ id: "substitute_char", count, kind: "change" });
          const r = { operator: "change", motion: { id: "right" }, count };
          const found = this.selectForOperator(r);
          if (found === null) repeat(count, () => Adapter.right({ shift: true }));
          await this.settle();
          if (found === null) this.insertReplacementText("");
          else this.applyOperator("change", result.register);
          this.modeAPI.setMode("insert");
          return;
        }
        case "insert_replace_char": {
          // Overwrite next character with provided char; if no char to the right or newline, insert instead.
          // Does NOT set _lastChange here; the entire R session is recorded at ESC via finishInsert.
          const ch = result.command && result.command.args && result.command.args.char;
          if (!ch || typeof ch !== "string") return;
          const next = this.nav.peekRightCharN(1);
          if (next != null && !this.nav.isNewline(next)) {
            // Delete the next character (under caret), then insert our char. This advances the caret correctly.
            Adapter.delete({});
          }
          this.insertReplacementText(ch);
          // remain in insert mode; replaceMode stays true until ESC handled by content script
          return;
        }
        case "substitute_line": {
          this.startInsert({ id: "substitute_line", count, kind: "change" });
          if (this.selectForOperator({ operator: "change", count }) === null) {
            this.selectWholeLines(count);
          }
          await this.settle();
          this.applyOperator("change", result.register);
          return;
        }
        case "change_to_eol": {
          this.startInsert({
            id: "change_to_eol",
            count,
            kind: "change",
            register: result.register,
          });
          if (this.selectToEol("change", count) === false) return;
          await this.settle();
          this.applyOperator("change", result.register);
          return;
        }
        case "delete_to_eol": {
          if (this.selectToEol("delete", count) === false) return;
          await this.settle();
          this.applyOperator("delete", result.register);
          this.setLastChange({ type: "command", id: "delete_to_eol", count });
          return;
        }
        case "yank_to_eol": {
          if (this.selectToEol("yank", count) === false) return;
          await this.settle();
          this.applyOperator("yank", result.register);
          return;
        }
        case "delete_char":
        case "delete_char_back": {
          this.setLastChange({ type: "command", id, count });
          const motion = { id: id === "delete_char" ? "right" : "left" };
          const found = this.selectForOperator({ operator: "delete", motion, count });
          if (found === false) return;
          this.pushChangePosition();
          if (found === null) {
            repeat(count, () => id === "delete_char" ? Adapter.delete({}) : Adapter.backspace({}));
            return;
          }
          await this.settle();
          this.applyOperator("delete", result.register);
          return;
        }
        case "toggle_case_char": {
          this.pushChangePosition();
          this._lastSelType = "char";
          this.setLastChange({ type: "command", id: "toggle_case_char", count });
          const found = this.selectForOperator({
            operator: "toggle_case",
            motion: { id: "right" },
            count,
          });
          if (found === false) return;
          if (found) {
            const end = this.position();
            await this.settle();
            this.applyOperator("toggle_case", result.register);
            await this.settle();
            this.noteText();
            this.nav.setCaretIndex(this.core().T.clamp(end - this.base), false);
            this._operated = null;
            return;
          }
          repeat(count, () => Adapter.right({ shift: true }));
          // Wait for selection extension to settle before toggling case.
          await this.settle();
          this.applyOperator("toggle_case", result.register);
          // Wait for the case change to apply, then return caret.
          await this.settle();
          Adapter.left({});
          return;
        }

        // Paste (uses internal registers; Docs-friendly insertion)
        case "paste_after": {
          this.setLastChange({
            type: "command",
            id: "paste_after",
            count,
            register: result.register,
          });
          await this.pasteFromRegister(result.register, { before: false, times: count });
          return;
        }
        case "paste_before": {
          this.setLastChange({
            type: "command",
            id: "paste_before",
            count,
            register: result.register,
          });
          await this.pasteFromRegister(result.register, { before: true, times: count });
          return;
        }
        case "paste_after_cursor_stay": {
          this.setLastChange({
            type: "command",
            id: "paste_after_cursor_stay",
            count,
            register: result.register,
          });
          await this.pasteFromRegister(result.register, {
            before: false,
            cursorStay: true,
            times: count,
          });
          return;
        }
        case "paste_before_cursor_stay": {
          this.setLastChange({
            type: "command",
            id: "paste_before_cursor_stay",
            count,
            register: result.register,
          });
          await this.pasteFromRegister(result.register, {
            before: true,
            cursorStay: true,
            times: count,
          });
          return;
        }
        case "paste_adjust_indent": {
          this.setLastChange({
            type: "command",
            id: "paste_adjust_indent",
            count,
            register: result.register,
          });
          await this.pasteFromRegister(result.register, {
            before: false,
            adjustIndent: true,
            times: count,
          });
          return;
        }

        // Number increment/decrement
        case "increment": {
          await this.incDecNumber(count);
          this.setLastChange({ type: "command", id: "increment", count });
          return;
        }
        case "decrement": {
          await this.incDecNumber(-count);
          this.setLastChange({ type: "command", id: "decrement", count });
          return;
        }

        // Undo/redo/repeat
        case "undo": {
          for (let i = 0; i < count; i++) {
            clickMenu(MENU_ITEMS.undo);
          }
          // Wait for the Docs undo to apply, then deselect any restored selection.
          await waitForDocsMenu();
          this.dropSelection();
          return;
        }
        case "undo_line": {
          clickMenu(MENU_ITEMS.undo);
          await waitForDocsMenu();
          this.dropSelection();
          return;
        }
        case "redo": {
          for (let i = 0; i < count; i++) {
            clickMenu(MENU_ITEMS.redo);
          }
          await waitForDocsMenu();
          this.dropSelection();
          return;
        }
        case "repeat": {
          const override = result.count || 1;
          await this.replayLastChange(override);
          return;
        }

        // Marks and jumps
        case "set_mark": {
          const ch = result.command && result.command.args && result.command.args.char;
          const index = this.position();
          if (ch && index >= 0) this.marks[ch] = { index };
          return;
        }
        case "jump_mark": {
          const ch = result.command && result.command.args && result.command.args.char;
          const m = ch && this.marks[ch];
          if (!m) return;
          this._recordJumpBeforeMove();
          this.moveToCaretIndex(m.index);
          return;
        }
        case "jump_prev_pos": {
          if (!this._prevPos || this._prevPos.index == null) return;
          const cur = this.nav.caretIndex();
          const dest = this._prevPos.index;
          if (cur && cur.index === dest) return;
          this._recordJumpBeforeMove(); // update prev to current before move
          this.moveToCaretIndex(dest);
          return;
        }
        case "jump_older": {
          if (!this._jumpList || this._jumpList.length === 0) return;
          if (this._jumpIdx <= 0) return;
          this._jumpIdx--;
          const dest = this._jumpList[this._jumpIdx];
          this.jumpToPosition(dest);
          return;
        }
        case "jump_newer": {
          if (!this._jumpList || this._jumpList.length === 0) return;
          if (this._jumpIdx >= this._jumpList.length - 1) return;
          this._jumpIdx++;
          const dest = this._jumpList[this._jumpIdx];
          this.jumpToPosition(dest);
          return;
        }
        case "change_prev": {
          if (!this._changeList || this._changeList.length === 0) return;
          if (this._changeIdx <= 0) return;
          this._recordJumpBeforeMove();
          this._changeIdx--;
          const dest = this._changeList[this._changeIdx];
          this.jumpToPosition(dest);
          return;
        }
        case "change_next": {
          if (!this._changeList || this._changeList.length === 0) return;
          if (this._changeIdx >= this._changeList.length - 1) return;
          this._recordJumpBeforeMove();
          this._changeIdx++;
          const dest = this._changeList[this._changeIdx];
          this.jumpToPosition(dest);
          return;
        }
        case "jump_last_change": {
          if (!this._changeList || this._changeList.length === 0) return;
          this._recordJumpBeforeMove();
          const dest = this._changeList[this._changeList.length - 1];
          this.jumpToPosition(dest);
          return;
        }
        case "jump_last_edit_pos": {
          if (!this._changeList || this._changeList.length === 0) return;
          this._recordJumpBeforeMove();
          const dest = this._changeList[this._changeList.length - 1];
          this.jumpToPosition(dest);
          return;
        }
        case "jump_last_exit": {
          // Try in-memory mark first, then restore from storage
          if (!this._lastExitPos) {
            try {
              const key = "vim_last_exit:" +
                (location && location.pathname ? location.pathname : "");
              const raw = window.localStorage ? window.localStorage.getItem(key) : null;
              if (raw) this._lastExitPos = JSON.parse(raw);
            } catch (_) {}
          }
          if (!this._lastExitPos || typeof this._lastExitPos.index !== "number") return;
          this._recordJumpBeforeMove();
          this.jumpToPosition(this._lastExitPos);
          return;
        }

        case "record_last_exit": {
          this._recordLastExit();
          return;
        }

        // Search
        case "search_forward": {
          // Search is handled by the bottom command-line ("/" in content.js).
          // Keep this as a fallback if triggered programmatically.
          return;
        }
        case "search_backward": {
          return;
        }
        case "search_next": {
          const times = count || 1;
          const ls = this._lastSearch;
          if (!ls || !ls.pattern) return;
          this._searchFindAndMove(ls.pattern, ls.dir || "forward", times, false);
          return;
        }
        case "search_prev": {
          const times = count || 1;
          const ls = this._lastSearch;
          if (!ls || !ls.pattern) return;
          const rev = (ls.dir === "forward") ? "backward" : "forward";
          this._searchFindAndMove(ls.pattern, rev, times, false);
          return;
        }
        case "search_word_forward":
        case "search_word_backward": {
          const forward = id === "search_word_forward";
          const visual = this.modeAPI.isVisual();
          const core = this.core(visual);
          const at = core?.searchWord(forward, count);
          if (at == null || at < 0) return;
          const { pattern } = core.search;
          this._lastSearch = {
            pattern: /^\w+$/.test(pattern) ? `\\<${pattern}\\>` : pattern,
            dir: forward ? "forward" : "backward",
          };
          this._recordJumpBeforeMove();
          if (visual) this.selectTo(core, at);
          else this.nav.setCaretIndex(at, false);
          return;
        }

        // Visual modes and actions
        case "visual_mode": {
          const cm = this.modeAPI.getMode();
          if (cm === "visual") {
            this.leaveVisual();
          } else {
            const core = this.core();
            this.modeAPI.setMode("visual");
            if (core) {
              core.st.anchor = core.p;
              this.selectTo(core, core.p);
            }
          }
          return;
        }
        case "visual_line_mode": {
          const cm = this.modeAPI.getMode();
          if (cm === "visualLine") {
            this.leaveVisual();
          } else {
            this.modeAPI.setMode("visualLine");
            const core = this.core();
            if (core) {
              core.st.anchor = core.p;
              this.selectTo(core, core.p);
            } else {
              // Select current line
              Adapter.home({});
              Adapter.end({ shift: true });
            }
            this.vlDisp = 0;
          }
          return;
        }
        case "visual_other_end": {
          const { sel } = this.nav.getSelAndRange();
          if (sel && sel.rangeCount) {
            try {
              const aN = sel.anchorNode,
                aO = sel.anchorOffset,
                fN = sel.focusNode,
                fO = sel.focusOffset;
              if (aN && fN && typeof sel.setBaseAndExtent === "function") {
                sel.setBaseAndExtent(fN, fO, aN, aO);
              }
            } catch (_) {}
          }
          return;
        }
        case "visual_yank": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          await this.selectVisualLines("yank");
          this.applyOperator("yank", result.register);
          this.modeAPI.setMode("normal");
          return;
        }
        case "visual_delete":
        case "visual_delete_char": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          await this.selectVisualLines("delete");
          this.applyOperator("delete", result.register);
          this.modeAPI.setMode("normal");
          return;
        }
        case "visual_change":
        case "visual_substitute": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          await this.selectVisualLines("change");
          this.applyOperator("change", result.register); /* applyOperator sets insert */
          return;
        }
        case "visual_indent": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          this.applyOperator("indent", result.register);
          this.modeAPI.setMode("normal");
          this.setLastChange({ type: "command", id: "visual_indent", count: 1 });
          return;
        }
        case "visual_dedent": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          this.applyOperator("dedent", result.register);
          this.modeAPI.setMode("normal");
          this.setLastChange({ type: "command", id: "visual_dedent", count: 1 });
          return;
        }
        case "visual_toggle_case": {
          const currentMode = this.modeAPI.getMode();
          this._lastSelType = (currentMode === "visualLine") ? "line" : "char";
          this.applyOperator("toggle_case", result.register);
          this.modeAPI.setMode("normal");
          this.setLastChange({ type: "command", id: "visual_toggle_case", count: 1 });
          return;
        }
        case "visual_lowercase": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          this.applyOperator("lowercase", result.register);
          this.modeAPI.setMode("normal");
          this.setLastChange({ type: "command", id: "visual_lowercase", count: 1 });
          return;
        }
        case "visual_uppercase": {
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          this.applyOperator("uppercase", result.register);
          this.modeAPI.setMode("normal");
          this.setLastChange({ type: "command", id: "visual_uppercase", count: 1 });
          return;
        }
        case "visual_paste":
        case "visual_paste_before": {
          // Vim v_p: replace the selection with the register text. Plain 'p'
          // puts the replaced text into the unnamed register; 'P' preserves it.
          const keepRegister = id === "visual_paste_before";
          const name = (result.register && typeof result.register === "string")
            ? result.register
            : '"';
          const reg = this.registers[name] || this.registers['"'];
          const textVal = typeof reg === "string" ? reg : (reg?.text || "");
          const selected = getSelectedText();
          if (selected && !keepRegister) {
            this.registers['"'] = { text: selected, type: this._lastSelType || "char" };
          }
          const times = Math.max(1, count || 1);
          if (textVal) this.insertReplacementText(textVal.repeat(times));
          this._lastSelType = (this.modeAPI.getMode() === "visualLine") ? "line" : "char";
          this.setLastChange({ type: "command", id, count: times, register: result.register });
          this.modeAPI.setMode("normal");
          return;
        }

        // Exit modes
        case "exit_mode":
        case "exit_visual":
        case "exit_visual_ctrl_c":
        case "exit_insert":
        case "exit_insert_ctrl_c": {
          if (this.modeAPI.isVisual()) {
            this.leaveVisual();
            return;
          }
          const { sel } = this.nav.getSelAndRange();
          if (sel && sel.collapseToEnd) sel.collapseToEnd();
          this.modeAPI.setMode("normal");
          this.vlDisp = null;
          this._recordLastExit();
          return;
        }

        case "goto_mark_line": {
          this._recordJumpBeforeMove();
          this.coreMotion("mark_line", 1, this.modeAPI.isVisual(), result.command.args);
          return;
        }
        case "start_macro_recording":
        case "play_macro":
          this._vimMsg("Macros don't work in Google Docs. They do in every other field", true);
          return;
        case "goto_prev_context":
          return this.execCommand("jump_prev_pos", result);
        case "open_command_line":
          this.modeAPI.openPrompt(":");
          if (this.modeAPI.isVisual()) await this.execCommand("exit_visual", result);
          return;
        case "visual_join":
        case "visual_join_no_space": {
          const gap = id === "visual_join" ? " " : "";
          return this.replaceVisual((text) =>
            text.replace(/\n+$/, "").split("\n").map((l, i) => i && gap ? l.trimStart() : l)
              .filter((l, i) => l || !i).join(gap) + (/\n$/.test(text) ? "\n" : "")
          );
        }
        case "visual_replace_char": {
          const ch = result.command.args?.char;
          if (!ch || /^<.+>$/.test(ch)) return;
          return this.replaceVisual((text) => text.replace(/[^\n]/gu, ch));
        }
        case "visual_format":
          return this.replaceVisual((text) => this.reflowString(text));
        case "visual_reindent":
          return this.replaceVisual((text) =>
            this.indentBlock(text, this.computeCurrentLineIndent() || "")
          );
        case "visual_reselect": {
          const last = this._lastVisual;
          if (!last) return;
          this.nav.setCaretIndex(last.start, false);
          this.nav.setCaretIndex(last.end, true);
          this.modeAPI.setMode(last.mode);
          return;
        }

        // Searches / marks / jumps / inc-dec (stubs)
        default:
          if (id.startsWith("search_")) return this.stub("search");
          if (
            id.startsWith("set_mark") || id.startsWith("jump_") || id === "change_next" ||
            id === "change_prev"
          ) return this.stub("marks_jumps");
          if (id === "increment" || id === "decrement") return this.stub("inc_dec");
          // Fallback: treat any 'exit_*' as exit mode
          if (id && id.startsWith && id.startsWith("exit_")) {
            const { sel } = this.nav.getSelAndRange();
            if (sel && sel.collapseToEnd) sel.collapseToEnd();
            this.modeAPI.setMode("normal");
            this.vlDisp = null;
            return;
          }
          return this.stub("command:" + id);
      }
    }

    // Ends visual mode with the cursor on the character it was on.
    leaveVisual() {
      const core = this.core(true);
      if (core) this.nav.setCaretIndex(core.T.clamp(core.p), false);
      this.modeAPI.setMode("normal");
      this.vlDisp = null;
    }

    // Puts the cursor where the selection starts.
    dropSelection() {
      const core = this.core(), at = this.nav.caretIndex();
      if (core) this.nav.setCaretIndex(core.T.clamp(Math.min(at.start, core.T.n)), false);
    }

    // Rewrites the selected text and goes back to normal mode.
    replaceVisual(change) {
      const text = getSelectedText();
      if (text) {
        const out = change(text);
        if (out !== text) this.insertReplacementText(out);
      }
      this.modeAPI.setMode("normal");
      this.vlDisp = null;
    }

    // Kept for "gv".
    rememberVisual(mode) {
      const length = getSelectedText().length;
      const at = this.nav.caretIndex();
      if (!length || at.index < 0) return;
      // caretIndex() reports the end of a selection, whichever way it was made.
      const end = at.index;
      this.noteText();
      const start = this.base + Math.max(0, end - length);
      this._lastVisual = { start, end: this.base + end, mode };
    }

    visualLineDown(count) {
      for (let i = 0; i < count; i++) {
        if (this.vlDisp === 0) {
          Adapter.home({});
          Adapter.down({ shift: true });
          Adapter.end({ shift: true });
        } else {
          Adapter.down({ shift: true });
        }
        this.vlDisp = (this.vlDisp || 0) + 1;
      }
    }

    visualLineUp(count) {
      for (let i = 0; i < count; i++) {
        if (this.vlDisp === 0) {
          Adapter.end({});
          Adapter.up({ shift: true });
          Adapter.home({ shift: true });
        } else {
          Adapter.up({ shift: true });
          if (this.vlDisp === 1) {
            // when returning to original line from below, ensure full line selection
            Adapter.end({ shift: true });
          }
        }
        this.vlDisp = (this.vlDisp || 0) - 1;
      }
    }

    shortcut(mods, keyCode, times = 1) {
      const editorIframe = document.querySelector(".docs-texteventtarget-iframe");
      const targetDoc = editorIframe?.contentDocument || document;
      repeat(times, () => {
        mods.forEach((m) =>
          targetDoc.dispatchEvent(new KeyboardEvent("keydown", { key: m, code: m, bubbles: true }))
        );
        targetDoc.dispatchEvent(
          new KeyboardEvent("keydown", { key: keyCode, code: keyCode, bubbles: true }),
        );
        targetDoc.dispatchEvent(
          new KeyboardEvent("keyup", { key: keyCode, code: keyCode, bubbles: true }),
        );
        mods.slice().reverse().forEach((m) =>
          targetDoc.dispatchEvent(new KeyboardEvent("keyup", { key: m, code: m, bubbles: true }))
        );
      });
    }

    async pasteFromRegister(register, opts = {}) {
      const name = (register && typeof register === "string") ? register : '"';
      const reg = this.registers[name] || this.registers['"'];
      const textVal = typeof reg === "string" ? reg : (reg?.text || "");
      const kind = (reg && typeof reg === "object" && reg.type) ? reg.type : "char";
      if (!textVal) {
        this.stub("paste_empty_register");
        return;
      }

      const nav = this.nav;
      const before = !!opts.before;
      const cursorStay = !!opts.cursorStay;
      const adjustIndent = !!opts.adjustIndent;
      const times = Math.max(1, opts.times || 1);

      if (kind === "char") {
        const { sel, range } = nav.getSelAndRange();
        if (sel && range && !sel.isCollapsed) {
          range.collapse(before);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (!before) {
          // p inserts after cursor — don't cross a line break
          const peek = nav.peekRightCharN(1);
          if (peek != null && !nav.isNewline(peek)) nav.moveRightBy(1, false);
          // if peek is newline or at doc end, staying put inserts after the
          // last character on the line (Vim's EOL behavior)
        }
        const payload = times > 1 ? textVal.repeat(times) : textVal;
        await this.settle();
        this.insertReplacementText(payload);
        if (cursorStay) {
          await this.settle();
          const len = payload.length;
          if (len > 0) nav.moveLeftBy(len, false);
        }
        return;
      }

      // linewise — always insert at a clean line boundary so we never split a line
      let unit = textVal;
      if (!unit.endsWith("\n")) unit = unit + "\n";
      if (adjustIndent) {
        const baseIndent = this.computeCurrentLineIndent();
        unit = this.indentBlock(unit, baseIndent);
      }
      const repeated = times > 1 ? unit.repeat(times) : unit;
      try {
        const text = nav.extractDocumentText().replace(/\n$/, "");
        const ci = nav.caretIndex();
        if (text != null && ci && typeof ci.index === "number" && ci.index >= 0) {
          const lines = text.split("\n");
          const offsets = [0];
          for (let i = 0; i < lines.length - 1; i++) offsets.push(offsets[i] + lines[i].length + 1);
          let curLine = 0;
          for (let i = 0; i < lines.length; i++) {
            const nxt = (i + 1 < offsets.length) ? offsets[i + 1] : text.length + 1;
            if (ci.index < nxt) {
              curLine = i;
              break;
            }
            if (i === lines.length - 1) curLine = i;
          }
          let insIdx;
          if (before) {
            insIdx = offsets[curLine] ?? 0;
          } else {
            insIdx = (curLine + 1 < offsets.length) ? offsets[curLine + 1] : text.length;
          }
          // When pasting below the very last line that has no trailing newline,
          // we need to ensure a separator newline so the paste starts on its own line.
          if (!before && text.length > 0 && !text.endsWith("\n") && curLine === lines.length - 1) {
            // insIdx == text.length, payload currently starts without leading newline
            // insert a leading newline before the repeated block
            nav.setCaretIndex(insIdx, false);
            this.noteText();
            insIdx += this.base + 1;
            await this.settle();
            this.insertReplacementText("\n" + repeated.slice(0, -1));
          } else {
            nav.setCaretIndex(insIdx, false);
            this.noteText();
            insIdx += this.base;
            await this.settle();
            this.insertReplacementText(repeated);
          }
          if (cursorStay) {
            await this.settle();
            try {
              await this.goTo(insIdx);
            } catch (_) {}
          } else {
            // Vim: after linewise p/P cursor lands on first non-blank of the first pasted line.
            await this.settle();
            try {
              await this.goTo(insIdx);
              const d = nav.firstNonBlankForwardDelta();
              if (d > 0) nav.moveRightBy(d, false);
            } catch (_) {}
          }
          return;
        }
      } catch (_) {}
      // Fallback to viewport-based logic if mirror is unavailable
      if (before) {
        const toStart = nav.prevLineBoundaryDelta();
        if (toStart > 0) nav.moveLeftBy(toStart, false);
        this.insertReplacementText(repeated);
      } else {
        Adapter.end({});
        const payload = repeated.startsWith("\n") ? repeated : ("\n" + repeated);
        this.insertReplacementText(payload);
      }
      if (cursorStay) {
        await this.settle();
        const lines = repeated.split("\n").length - 1;
        if (lines > 0) { for (let i = 0; i < lines; i++) Adapter.up({}); }
      }
    }

    incDecNumber(delta) {
      const nav = this.nav;
      const core = this.core();
      if (core) {
        let edit = null;
        core.edit = (a, b, str) => (edit = { a, b, str });
        core.commit = () => {};
        if (!core.increment(delta)) return;
        const last = this.base + edit.a + edit.str.length - 1;
        return this.applyEdits([edit]).then(() => this.goTo(last));
      }
      const { sel, range } = nav.getSelAndRange();
      if (!sel || !range) return;
      // Count consecutive digits around caret
      let leftDigits = 0;
      while (true) {
        const ch = nav.peekLeftCharN(leftDigits + 1);
        if (ch == null || !/\d/.test(ch)) break;
        leftDigits++;
        if (leftDigits > nav.MAX_SCAN) break;
      }
      let rightDigits = 0;
      while (true) {
        const ch = nav.peekRightCharN(rightDigits + 1);
        if (ch == null || !/\d/.test(ch)) break;
        rightDigits++;
        if (rightDigits > nav.MAX_SCAN) break;
      }
      if (leftDigits + rightDigits === 0) return; // no number near caret
      // Optional minus immediately before the digit cluster
      const prevCh = nav.peekLeftCharN(leftDigits + 1);
      const hasMinus = prevCh === "-";
      const moveLeft = leftDigits + (hasMinus ? 1 : 0);
      if (moveLeft > 0) nav.moveLeftBy(moveLeft, false);
      nav.moveRightBy(leftDigits + rightDigits + (hasMinus ? 1 : 0), true);
      const text = getSelectedText();
      if (!text || !/^\-?\d+$/.test(text)) {
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      const neg = text.startsWith("-");
      const digits = neg ? text.slice(1) : text;
      const width = digits.length;
      const curVal = parseInt(text, 10);
      if (Number.isNaN(curVal)) {
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      const nextVal = curVal + delta;
      const absStr = Math.abs(nextVal).toString().padStart(width, "0");
      const out = (nextVal < 0 ? "-" : "") + absStr;
      this.insertReplacementText(out);
    }

    insertReplacementText(replacement) {
      wanted = null;
      this.noteText();
      const { text } = this.known || {}, { start, index } = this.nav.caretIndex();
      if (text && index >= 0) {
        // What the document will be. noteText() needs it where the same line comes twice.
        const a = this.base + start, str = replacement || "";
        this.edited = {
          text: text.slice(0, a) + str + text.slice(this.base + index),
          caret: a + str.length,
        };
        const b = this.base + index;
        this.unsure = { a, b, str, old: text, map: readMirror(), tries: 0 };
      }
      focusEditor();
      const iframe = document.querySelector("iframe.docs-texteventtarget-iframe");
      const doc = iframe?.contentDocument;
      const target = doc && (doc.querySelector('[contenteditable="true"]') || doc.body);
      if (!target || !doc) {
        this.stub("paste_target_missing");
        return;
      }
      try {
        target.focus();
        tellDocs();
        this.pushChangePosition();
        insertIntoDocs(replacement, target);
      } catch (_) {
        try {
          doc.execCommand("insertText", false, replacement);
        } catch (_e) {}
      }
    }

    _vimMsg(text, isError) {
      try {
        if (typeof window !== "undefined" && window.__VIM_SHOWMSG__) {
          window.__VIM_SHOWMSG__(text, !!isError);
        } else if (
          typeof window !== "undefined" && window.__VIM_UI__ && window.__VIM_UI__.setMessage
        ) window.__VIM_UI__.setMessage(text, !!isError);
      } catch (_) {}
    }

    clearSearchHighlight() {
      // No highlight to clear in Docs; just drop last search state for :noh display.
      // Keep _lastSearch for n/N but mark as cleared for hl state.
      this._searchHlCleared = true;
    }

    // ---- Ex helpers ----
    exGotoLine(n) {
      try {
        const text = this.nav.extractDocumentText();
        if (!text) return;
        if (n < 1) n = 1;
        let line = 1;
        let idx = 0;
        while (line < n && idx < text.length) {
          if (text[idx] === "\n") line++;
          idx++;
        }
        // idx now points at start of line n (or end)
        this._recordJumpBeforeMove();
        this.moveToCaretIndex(idx);
        this._vimMsg(String(n), false);
      } catch (_) {}
    }

    _regFlagsToJS(vimFlags) {
      const f = String(vimFlags || "");
      let out = "";
      if (f.indexOf("i") !== -1 || this._searchIgnoreCase) out += "i";
      return out;
    }

    vimPatToRegExp(pat, flagsStr) {
      return VimCore.compile(pat, /i/.test(flagsStr || ""));
    }

    // Makes several edits, last one first so that earlier offsets stay right. Each replaces only its
    // own characters: rewriting more would strip formatting, links and images. Stops as soon as the
    // document isn't what it should be.
    async applyEdits(edits) {
      this.noteText();
      const from = this.base;
      const text = () => this.nav.extractDocumentText().replace(/\n$/, "");
      // One of them is all there is of the other: the mirror may end sooner than it did.
      const same = (x, y, side) => x[side](y) || y[side](x);
      this.lost = false; // Set when an edit went to the wrong place and couldn't be taken back.
      for (const { a, b, str } of [...edits].sort((x, y) => y.a - x.a)) {
        this.noteText();
        const end = this.base + text().length;
        if (from + a - 1 < this.base || from + b > end) await this.loadWhole();
        await this.select(from + a, from + b);
        await this.settle();
        if (!this.isSelected(from + a, from + b)) {
          this._vimMsg("Stopped: Google Docs moved the cursor. Undo with u", true);
          return false;
        }
        const at = this.nav.caretIndex(), old = text(), map = readMirror();
        const head = old.slice(Math.max(0, at.start - 80), at.start) + str;
        const tail = old.slice(at.index, at.index + 80);
        const done = () => {
          const now = text(), { index } = this.nav.caretIndex();
          return readMirror() !== map && same(now.slice(0, index), head, "endsWith") &&
            same(now.slice(index), tail, "startsWith");
        };
        this.insertReplacementText(str);
        await this.settle();
        this.noteText();
        if (this.lost || (!done() && old.slice(at.start, at.index) !== str)) {
          this._vimMsg("Stopped: Google Docs didn't apply the change. Undo with u", true);
          return false;
        }
      }
      return true;
    }

    // For commands that would otherwise work on a part of the document and look finished.
    async cannotReadAll() {
      await this.loadWhole();
      if (!readMirror() || readMirror().whole) return false;
      this._vimMsg("Google Docs is busy. Nothing was changed, try again", true);
      return true;
    }

    async exSubstitute({ pat, rep, range, global, flags }) {
      if (await this.cannotReadAll()) return;
      const core = this.core();
      if (!core) return this._vimMsg("Turn on Braille support in Docs to use :s", true);
      const edits = core.substituteEdits({
        pat,
        rep,
        range,
        global,
        ignorecase: /i/.test(flags || ""),
      });
      if (!edits.length) return this._vimMsg("Pattern not found: " + pat, true);
      this.pushChangePosition();
      this._recordJumpBeforeMove();
      // The cursor goes to the last line that was changed.
      let line = this.base + core.T.ls(Math.max(...edits.map((e) => e.a)));
      const above = edits.filter((e) => this.base + e.b < line);
      line += above.reduce((n, e) => n + e.str.length - (e.b - e.a), 0);
      if (await this.applyEdits(edits)) {
        await this.goTo(line);
        this.coreMotion("first_non_blank", 1, false, {});
        this._vimMsg(`${edits.length} substitution${edits.length === 1 ? "" : "s"}`, false);
      }
    }

    lineToIndex(lineNum) {
      try {
        const text = this.nav.extractDocumentText();
        if (!text) return 0;
        let line = 1;
        for (let i = 0; i < text.length; i++) {
          if (line === lineNum) return i;
          if (text[i] === "\n") line++;
        }
        return text.length;
      } catch (_) {
        return 0;
      }
    }

    async exGlobalDelete(pat) {
      if (await this.cannotReadAll()) return;
      const core = this.core();
      if (!core) return this._vimMsg("Turn on Braille support in Docs to use :g", true);
      const edits = core.globalDeleteEdits(pat);
      if (!edits.length) return this._vimMsg("Pattern not found: " + pat, true);
      this.pushChangePosition();
      const lines = () => this.known.text.replace(/\n$/, "").split("\n").length;
      const count = lines();
      if (await this.applyEdits(edits)) {
        const d = count - lines();
        this._vimMsg(`${d} fewer line${d === 1 ? "" : "s"}`, false);
      }
    }

    exSetOption(key, val, bang, amp) {
      try {
        // Persist a few options; echo what changed like Vim
        const boolOpts = {
          number: false,
          relativenumber: false,
          hlsearch: true,
          ignorecase: false,
          wrap: true,
          expandtab: false,
        };
        if (key in boolOpts) {
          if (amp) val = boolOpts[key];
          if (bang) val = !val; // set opt! toggles
          this._vimOpts = this._vimOpts || {};
          this._vimOpts[key] = !!val;
          if (key === "ignorecase") this._searchIgnoreCase = !!val;
          if (key === "hlsearch") { /* no visual hl in Docs; keep flag only */ }
          const disp = (val ? "" : "no") + key;
          this._vimMsg(disp, false);
          return;
        }
        this._vimMsg("E518: Unknown option: " + key, true);
      } catch (_) {}
    }

    exShowRegisters() {
      try {
        const keys = Object.keys(this.registers || {});
        let msg = "Registers: ";
        for (let i = 0; i < keys.length && i < 8; i++) {
          const k = keys[i];
          const v = this.registers[k];
          const s = typeof v === "string" ? v : (v && v.text) || "";
          const preview = s.length > 20 ? s.slice(0, 20) + "…" : s;
          msg += '"' + k + " " + JSON.stringify(preview) + "  ";
        }
        this._vimMsg(msg.trim() || "No registers", false);
      } catch (_) {}
    }

    exShowMarks() {
      try {
        const ms = this.marks || {};
        const keys = Object.keys(ms).filter((k) => ms[k] != null);
        if (!keys.length) {
          this._vimMsg("No marks set", false);
          return;
        }
        let msg = "Marks: ";
        for (let i = 0; i < keys.length; i++) msg += keys[i] + " ";
        this._vimMsg(msg, false);
      } catch (_) {}
    }

    exShowJumps() {
      try {
        const n = (this._jumpList || []).length;
        this._vimMsg("jumplist: " + n + " entries", false);
      } catch (_) {}
    }

    async exSort(args) {
      if (await this.cannotReadAll()) return;
      const core = this.core();
      if (!core) return this._vimMsg("Turn on Braille support in Docs to use :sort", true);
      const edits = core.sortEdits(String(args || ""));
      this.pushChangePosition();
      if (await this.applyEdits(edits)) this._vimMsg("sorted", false);
    }

    // Search as operator motion: delete/change/yank to match (d/pat, c/pat, y/pat)
    async searchOperatorPending(operator, pat, dir, count, register, forceIgnore) {
      const core = this.core();
      if (!core) return;
      this._searchIgnoreCaseOverride = forceIgnore ?? undefined;
      const at = this.searchFrom(core, pat, dir, count || 1);
      this._searchIgnoreCaseOverride = undefined;
      if (at < 0 || at === core.p) return;
      this.nav.setCaretIndex(Math.min(core.p, at), false);
      this.nav.setCaretIndex(Math.max(core.p, at), true);
      this._lastSelType = "char";
      await this.settle();
      this.applyOperator(operator, register);
      await this.settle();
    }

    stub(_name) {}

    // Expose utilities
    getSelectionInfo() {
      return getIframeSelection();
    }
    getSelectedText() {
      return getSelectedText();
    }

    // Whether the document can be read: "text", "empty" or "missing". Docs only puts its text on
    // the page with Braille support on, and a second or so after the page has loaded. Without it
    // there are two zero-width characters, or a lone space after a click. An empty document has
    // nothing at all.
    textState() {
      const doc = getExecIframe()?.contentDocument;
      if (doc?.querySelector("p, li, table, h1, h2, h3, h4, h5, h6, .kix-page")) return "text";
      const box = doc?.querySelector("[role='textbox'], [contenteditable='true']");
      return box && !box.textContent && !box.firstElementChild ? "empty" : "missing";
    }

    // Until the cursor has moved, a document we can't read looks empty too. Moving it there and
    // back changes that, and does nothing in one that is really empty.
    nudgeCursor() {
      Adapter.right({});
      Adapter.left({});
    }

    joinOnce(withSpace) {
      Adapter.end({});
      const d = this.nav.whitespaceForwardDelta();
      if (d <= 0) return;
      // Peek surrounding context BEFORE we mutate anything.
      const left = this.nav.peekLeftCharN(1);
      // Char immediately after the run of whitespace (first non-ws on next line)
      const right = this.nav.peekRightCharN(d + 1);
      this.pushChangePosition();
      // Delete the line break + leading whitespace by pressing Delete d times.
      // document.execCommand('delete') does not reach the Google Docs iframe,
      // and `insertReplacementText` does not reliably collapse a selection
      // that crosses a paragraph boundary in Docs, but Delete keys are
      // handled directly by the editor.
      for (let i = 0; i < d; i++) Adapter.delete({});
      if (
        withSpace && left && !this.nav.isWhitespace(left) && right && !this.nav.isWhitespace(right)
      ) {
        // Insert 2 spaces after sentence-ending punctuation (.!?)
        const isSentenceEnd = left === "." || left === "!" || left === "?";
        sendKeyEvent("space", {});
        if (isSentenceEnd) sendKeyEvent("space", {});
      }
    }

    computeCurrentLineIndent() {
      // Returns indentation (spaces/tabs) of current line
      const nav = this.nav;
      const { sel, range } = nav.getSelAndRange();
      if (!sel || !range) return "";
      const origRange = range.cloneRange();
      // Move to start of line
      const toStart = nav.prevLineBoundaryDelta();
      if (toStart > 0) nav.moveLeftBy(toStart, false);
      // Scan for leading whitespace
      let s = "";
      let i = 0;
      let guard = 0;
      while (true) {
        const ch = nav.peekRightCharN(i + 1);
        if (ch == null) break;
        if (!(ch === " " || ch === "\t")) break;
        s += ch;
        i++;
        if (++guard > nav.MAX_SCAN) break;
      }
      // Restore original position
      sel.removeAllRanges();
      sel.addRange(origRange);
      return s;
    }

    reflowString(text) {
      if (!text) return "";
      // Preserve paragraph breaks (>=2 newlines) and collapse intra-paragraph whitespace to single spaces
      const paras = text.split(/\n{2,}/);
      const out = paras.map((p) => p.replace(/[\t \r\n]+/g, " ").trim()).join("\n\n");
      return out;
    }

    indentBlock(text, indent) {
      if (!indent) return text;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i]) continue;
        const trimmed = lines[i].replace(/^[\t ]+/, "");
        lines[i] = indent + trimmed;
      }
      return lines.join("\n");
    }
  }

  function createExecutor(modeAPI, settingsAPI) {
    return new MotionExecutor(modeAPI, settingsAPI);
  }

  window.createVimDocsExecutor = createExecutor;
})();
