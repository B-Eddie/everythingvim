// Shared helpers for the real-browser tests. The extension is copied to a temp directory without
// tests or node_modules, so what is loaded matches what ships.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "../..");
// However a run ends, take its browsers and temp files with it. Leftovers slow down the next run.
const browsers = new Set(), tempDirs = new Set();
export function tempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.add(dir);
  return dir;
}
function track(browser) {
  browsers.add(browser);
  browser.once("disconnected", () => browsers.delete(browser));
  return browser;
}
process.on("exit", () => {
  for (const b of browsers) b.process()?.kill("SIGKILL");
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));

const shipped = ["background_scripts", "content_scripts", "icons", "lib", "pages", "resources"];

export function buildExtension() {
  const dir = tempDir("vim-ext-");
  for (const d of shipped) cpSync(path.join(root, d), path.join(dir, d), { recursive: true });
  writeFileSync(path.join(dir, "manifest.json"), readFileSync(path.join(root, "manifest.json")));
  return dir;
}

export async function launch(options = {}) {
  if (process.env.BROWSER === "firefox") return launchFirefox();
  const ext = buildExtension();
  const browser = await puppeteer.launch({
    headless: true,
    pipe: true,
    enableExtensions: [ext],
    defaultViewport: { width: 1280, height: 800 },
    ...options,
  });
  return track(browser);
}

// Firefox loads the built package: run `./make.js package` first.
export async function launchFirefox() {
  const browser = track(await puppeteer.launch({ browser: "firefox", headless: true }));
  await browser.installExtension(path.join(root, "dist/firefox"));
  // The welcome tab takes the focus when it opens, so let it do that first.
  await new Promise((r) => setTimeout(r, 1200));
  return browser;
}

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
};
export function serve(pages, dir = here) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (pages[p] != null) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(pages[p]);
      }
      try {
        const file = path.join(dir, path.normalize(p));
        const body = readFileSync(file);
        res.writeHead(200, {
          "content-type": types[path.extname(file)] || "application/octet-stream",
        });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end();
      }
    }).listen(0, "127.0.0.1", () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
    });
  });
}

export async function openPage(browser, url) {
  const page = await browser.newPage();
  await page.emulateFocusedPage?.(true).catch(() => {});
  await page.goto(url);
  await page.waitForFunction(
    () => document.documentElement.dataset.everythingvimEditReady === "true",
    { timeout: 15000 },
  );
  return page;
}

// "ciwfoo<Esc>" -> ["c","i","w","f","o","o","<Esc>"]
export const tokens = (keys) => keys.match(/<(?:Esc|CR|BS|Tab|Del|C-.|[A-Z][a-z]+)>|[^]/gu) || [];

const named = { Esc: "Escape", CR: "Enter", BS: "Backspace", Tab: "Tab", Space: " " };
export async function type(page, keys, delay = 0) {
  for (const t of tokens(keys)) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const m = /^<(.+)>$/s.exec(t);
    if (!m) {
      await page.keyboard.press(t === "\n" ? "Enter" : t);
      continue;
    }
    const chord = /^C-(.)$/.exec(m[1]);
    if (chord) {
      await page.keyboard.down("Control");
      await page.keyboard.press(chord[1]);
      await page.keyboard.up("Control");
    } else await page.keyboard.press(named[m[1]] || m[1]);
  }
}
