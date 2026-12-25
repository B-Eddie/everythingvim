// Runs the extension's own editing scripts on this page (copied to engine/ by `./make.js website`),
// unless the visitor already has the extension, which then handles the box itself.
(async () => {
  const box = document.querySelector("#demo");
  const note = document.querySelector("#demo-note");
  const scripts = ["vim_parser", "vim_core", "vim_executor", "vim_motions_inline", "mode_edit"];

  // An installed copy says it's ready once the page has been read, so look after that.
  if (document.readyState !== "complete") {
    await new Promise((resolve) => addEventListener("load", resolve, { once: true }));
  }
  if (document.documentElement.dataset.everythingvimEditReady) {
    note.textContent = "You already have Vim Everywhere, so this box is using your copy.";
  } else {
    // The few extension APIs the editor asks for.
    const api = globalThis.chrome ??= {};
    api.runtime ??= {};
    api.runtime.id ??= "website-demo";
    api.runtime.getURL ??= (path) => path;
    api.runtime.sendMessage = () => Promise.resolve({});
    for (const name of scripts) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = `/engine/${name}.js`;
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
  }

  const done = {
    quote: (text) => !text.includes('"rough draft"') && /^Subject: "[^"\n]+"/.test(text),
    line: (text) => !text.includes("Delete this line") && text.includes("budget"),
    typo: (text) => !/\bteh\b/.test(text) && text.includes("the plan, and the budget"),
  };
  const update = () => {
    for (const item of document.querySelectorAll("#tasks li")) {
      item.classList.toggle("done", done[item.dataset.task](box.value));
    }
    if (document.querySelectorAll("#tasks .done").length === 3) {
      note.textContent = "That's all three. It works like this in every text field once it's installed.";
    }
  };
  box.addEventListener("input", update);
  box.addEventListener("keyup", update);
})();
