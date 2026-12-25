// Cases that don't fit the other suites: TinyMCE in its frame, IME input, turning a site off, and
// the pop-up box for editors that refuse changes. Usage: node extras.mjs
import path from "node:path";
import { here, launch, openPage, serve, type } from "./harness.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const eq = (name, got, want) => {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) bad++;
  console.log(
    `${pass ? "ok  " : "FAIL"} ${name}${
      pass ? "" : `: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`
    }`,
  );
};
const server = await serve({
  "/tiny":
    `<!doctype html><title>t</title><textarea id=t>&lt;p&gt;one &lt;b&gt;two&lt;/b&gt; three&lt;/p&gt;&lt;p&gt;four&lt;/p&gt;</textarea>
    <script src=/node_modules/tinymce/tinymce.min.js></script><script>tinymce.init({selector:"#t",license_key:"gpl"})</script>`,
  "/plain": `<!doctype html><title>p</title><textarea id=t>abc</textarea>`,
  "/stubborn":
    `<!doctype html><title>s</title><div id=t class=ProseMirror contenteditable><p>alpha beta</p></div><script>
    let text = "alpha beta";
    const show = () => { t.innerHTML = "<p></p>"; t.firstChild.textContent = text; };
    t.addEventListener("beforeinput", (e) => { e.preventDefault(); });
    t.addEventListener("paste", (e) => { e.preventDefault(); const s = e.clipboardData.getData("text/plain");
      if (String(getSelection()) === text) { text = s; } show(); });
    new MutationObserver(() => { if (t.textContent !== text) show(); }).observe(t, {childList:true,subtree:true,characterData:true});
  </script>`,
}, here);
const browser = await launch();
await wait(1200);

{
  const page = await openPage(browser, `${server.url}/tiny`);
  await page.bringToFront();
  await page.waitForFunction(() => globalThis.tinymce?.activeEditor?.initialized);
  const html = () => page.evaluate(() => tinymce.activeEditor.getContent().replace(/\n/g, ""));
  const frame = page.frames().find((f) => f !== page.mainFrame());
  const run = async (keys, start) => {
    await wait(80);
    await page.evaluate((s) => tinymce.activeEditor.setContent(s), start);
    await frame.focus("body");
    await frame.evaluate(() =>
      getSelection().setPosition(document.querySelector("p").firstChild, 0)
    );
    await wait(80);
    await type(page, keys, 25);
    await wait(150);
    return await html();
  };
  const doc = "<p>one <b>two</b> three</p><p>four</p>";
  eq("tinymce dw", await run("<Esc>dw", doc), "<p><strong>two</strong> three</p><p>four</p>");
  await type(page, "<Esc>");
  eq(
    "tinymce ciw",
    (await run("<Esc>wciwbig<Esc>", doc)).replace("&nbsp;", " "),
    "<p>one <strong>big</strong> three</p><p>four</p>",
  );
  await type(page, "<Esc>");
  eq("tinymce dd", await run("<Esc>dd", doc), "<p>four</p>");
  await type(page, "<Esc>");
  eq(
    "tinymce o",
    await run("<Esc>onew<Esc>", doc),
    "<p>one <strong>two</strong> three</p><p>new</p><p>four</p>",
  );
  await page.close();
}
{
  const page = await openPage(browser, `${server.url}/plain`);
  await page.bringToFront();
  await page.focus("#t");
  const cdp = await page.createCDPSession();
  await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "日本" });
  await wait(50);
  await type(page, "<Esc>x", 30);
  eq("typing with an IME, then editing", await page.$eval("#t", (e) => e.value), "日abc");
  await page.close();
}
{
  const page = await openPage(browser, `${server.url}/stubborn`);
  await page.bringToFront();
  await page.focus("#t");
  await page.evaluate(() => getSelection().setPosition(t.firstChild.firstChild, 0));
  await type(page, "<Esc>dw", 40);
  await wait(1500);
  await type(page, "<Esc>"); // As the message says.
  await wait(400);
  const box = async () => !!(await page.$("[data-everythingvim-overlay]"));
  eq("an editor that refuses changes opens the pop-up", await box(), true);
  await type(page, "dw", 40);
  await wait(100);
  await type(page, "<Esc>", 40);
  await wait(900);
  eq("the pop-up writes back", await page.$eval("#t", (e) => e.textContent), "beta");
  await page.close();
}
{
  const options = (await browser.pages()).find((p) => p.url().includes("welcome.html"));
  const rule = [{ pattern: `${server.url}/*`, passKeys: "" }];
  await options.evaluate((r) => chrome.storage.sync.set({ exclusionRules: r }), rule);
  await wait(500);
  const page = await browser.newPage();
  await page.goto(`${server.url}/plain`);
  await wait(400);
  await page.focus("#t");
  await type(page, "<Esc>dd", 30);
  eq("an excluded site is left alone", await page.$eval("#t", (e) => e.value), "ddabc");
  await page.close();
}
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
