// Mounts one real editor, chosen by location.hash, containing `lines`. Bundled by esbuild.
const kind = location.hash.slice(1);
const lines = ["one two three", "", "four five six", "seven"];
const host = document.getElementById("host");
const done = (el, getText) => {
  window.editorText = getText;
  window.editorEl = el;
  document.body.dataset.ready = kind;
};
const blocks = lines.map((l) => `<p>${l}</p>`).join("");
const start = {
  async tiptap() {
    const { Editor } = await import("@tiptap/core");
    const { default: StarterKit } = await import("@tiptap/starter-kit");
    const e = new Editor({ element: host, extensions: [StarterKit], content: blocks });
    done(e.view.dom, () => e.getText({ blockSeparator: "\n" }));
  },
  async quill() {
    const { default: Quill } = await import("quill");
    const q = new Quill(host, {});
    q.setText(lines.join("\n") + "\n");
    done(q.root, () => q.getText().replace(/\n$/, ""));
  },
  async lexical() {
    const L = await import("lexical");
    const { registerRichText } = await import("@lexical/rich-text");
    const { registerHistory, createEmptyHistoryState } = await import("@lexical/history");
    host.contentEditable = "true";
    const e = L.createEditor({ namespace: "t", onError: (x) => console.error(x) });
    e.setRootElement(host);
    registerRichText(e);
    registerHistory(e, createEmptyHistoryState(), 300);
    e.update(() => {
      const r = L.$getRoot().clear();
      for (const l of lines) {
        const p = L.$createParagraphNode();
        if (l) p.append(L.$createTextNode(l));
        r.append(p);
      }
    }, { discrete: true });
    done(
      host,
      () =>
        e.getEditorState().read(() =>
          L.$getRoot().getChildren().map((c) => c.getTextContent()).join("\n")
        ),
    );
  },
  async slate() {
    const React = (await import("react")).default;
    const { createRoot } = (await import("react-dom/client")).default;
    const { createEditor, Node } = await import("slate");
    const { Slate, Editable, withReact } = await import("slate-react");
    const { withHistory } = await import("slate-history");
    const e = withHistory(withReact(createEditor()));
    const value = lines.map((text) => ({ type: "paragraph", children: [{ text }] }));
    createRoot(host).render(
      React.createElement(Slate, { editor: e, initialValue: value }, React.createElement(Editable)),
    );
    await new Promise((r) => setTimeout(r, 100));
    done(
      host.querySelector("[data-slate-editor]"),
      () => e.children.map((n) => Node.string(n)).join("\n"),
    );
  },
  async draft() {
    const React = (await import("react")).default;
    const { createRoot } = (await import("react-dom/client")).default;
    const { Editor, EditorState, ContentState } = (await import("draft-js")).default;
    let current;
    const App = () => {
      const [s, set] = React.useState(() =>
        EditorState.createWithContent(ContentState.createFromText(lines.join("\n")))
      );
      current = s;
      return React.createElement(Editor, { editorState: s, onChange: set });
    };
    createRoot(host).render(React.createElement(App));
    await new Promise((r) => setTimeout(r, 100));
    done(
      host.querySelector(".public-DraftEditor-content"),
      () => current.getCurrentContent().getPlainText("\n"),
    );
  },
  async ckeditor() {
    const { default: Classic } = await import("@ckeditor/ckeditor5-build-classic");
    host.innerHTML = blocks;
    const e = await Classic.create(host);
    done(e.editing.view.getDomRoot(), () =>
      [...e.model.document.getRoot().getChildren()]
        .map((b) => [...b.getChildren()].map((t) => t.data || "").join("")).join("\n"));
  },
  async codemirror6() {
    const { EditorView, basicSetup } = await import("codemirror");
    const v = new EditorView({ doc: lines.join("\n"), extensions: [basicSetup], parent: host });
    done(v.contentDOM, () => v.state.doc.toString());
  },
  async codemirror5() {
    const { default: CM } = await import("codemirror5");
    const c = CM(host, { value: lines.join("\n") });
    done(c.getInputField(), () => c.getValue());
  },
  async ace() {
    const { default: ace } = await import("ace-builds");
    const e = ace.edit(host, { value: lines.join("\n") });
    done(host.querySelector("textarea"), () => e.getValue());
  },
  async monaco() {
    const monaco = await import("monaco-editor/editor/editor.api.js");
    self.MonacoEnvironment = { getWorker: () => new Worker(URL.createObjectURL(new Blob([""]))) };
    host.style.height = "200px";
    const e = monaco.editor.create(host, { value: lines.join("\n") });
    await new Promise((r) => setTimeout(r, 200));
    done(host.querySelector("textarea, .native-edit-context"), () => e.getValue());
  },
  async react() {
    const React = (await import("react")).default;
    const { createRoot } = (await import("react-dom/client")).default;
    let v;
    const App = () => {
      const [s, set] = React.useState(lines.join("\n"));
      v = s;
      return React.createElement("textarea", {
        value: s,
        onChange: (e) => set(e.target.value),
        rows: 9,
      });
    };
    createRoot(host).render(React.createElement(App));
    await new Promise((r) => setTimeout(r, 100));
    done(host.querySelector("textarea"), () => v);
  },
  async vue() {
    const { createApp, h, ref } = await import("vue");
    const v = ref(lines.join("\n"));
    createApp({
      render: () =>
        h("textarea", { value: v.value, rows: 9, onInput: (e) => v.value = e.target.value }),
    }).mount(host);
    done(host.querySelector("textarea"), () => v.value);
  },
};
start[kind]().catch((e) => document.body.dataset.error = e.stack);
