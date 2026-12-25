#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-net --allow-run --allow-sys
// Usage: ./make.js command. Use -l to list commands.
// This is a set of tasks for building and testing Vim Everywhere in development.
import * as fs from "@std/fs";
import * as path from "@std/path";
import { abort, desc, run, task } from "drake";
import puppeteer from "puppeteer";
// We use a vendored version of shoulda, rather than jsr:@philc/shoulda, because shoulda.js is used
// in dom_tests.js which is loaded by Puppeteer, which doesn't have access to Deno's module system.
import * as shoulda from "./tests/vendor/shoulda.js";
import JSON5 from "json5";
import { DOMParser } from "@b-fuze/deno-dom";
import * as fileServer from "@std/http/file-server";

const projectPath = new URL(".", import.meta.url).pathname;

async function shell(procName, argsArray = []) {
  // NOTE(philc): Does drake's `sh` function work on Windows? If so, that can replace this function.
  if (Deno.build.os == "windows") {
    // if win32, prefix arguments with "/c {original command}"
    // e.g. "mkdir c:\git\everything-vim" becomes "cmd.exe /c mkdir c:\git\everything-vim"
    argsArray.unshift("/c", procName);
    procName = "cmd.exe";
  }
  const command = new Deno.Command(procName, {
    args: argsArray,
    stdout: "inherit",
    stderr: "inherit",
  });
  const status = await command.output();
  if (!status.success) {
    throw new Error(`${procName} ${argsArray} exited with status ${status.code}`);
  }
}

// Clones and augments the manifest.json that we use for Chrome with the keys needed for Firefox.
function createFirefoxManifest(manifest) {
  manifest = JSON.parse(JSON.stringify(manifest)); // Deep clone.
  // Firefox allows 45 characters. Chrome allows 75.
  manifest.name = "Vim Everywhere: Google Docs & Text Fields";

  manifest.permissions = manifest.permissions
    // The favicon permission is not yet supported by Firefox.
    .filter((p) => p != "favicon")
    // Firefox needs clipboardRead to paste from the clipboard. Chrome would show users a warning.
    .concat(["clipboardRead"]);

  // As of 2023-07-08 Firefox doesn't yet support background.service_worker.
  delete manifest.background["service_worker"];
  Object.assign(manifest.background, {
    "scripts": ["background_scripts/main.js"],
  });

  // This key is only supported by Firefox.
  Object.assign(manifest.action, {
    "default_area": "navbar",
  });

  Object.assign(manifest, {
    "browser_specific_settings": {
      "gecko": {
        // The ID of the listing on addons.mozilla.org. Changing it would orphan everyone who has
        // the add-on installed.
        "id": "everything-vim@b-eddie.github.io",
        "strict_min_version": "128.0",
        "data_collection_permissions": {
          "required": ["none"],
        },
      },
    },
  });

  // Firefox supports SVG icons.
  Object.assign(manifest, {
    "icons": {
      "16": "icons/icon.svg",
      "32": "icons/icon.svg",
      "48": "icons/icon.svg",
      "64": "icons/icon.svg",
      "96": "icons/icon.svg",
      "128": "icons/icon.svg",
    },
  });

  Object.assign(manifest.action, {
    "default_icon": "icons/action_disabled.svg",
  });

  return manifest;
}

async function parseManifestFile() {
  // Chrome's manifest.json supports JavaScript comment syntax. However, the Chrome Store rejects
  // manifests with JavaScript comments in them! So here we use the JSON5 library, rather than JSON
  // library, to parse our manifest.json and remove its comments.
  return JSON5.parse(await Deno.readTextFile("./manifest.json"));
}

async function checkForCommonBuildIssues() {
  // Ensure the version number is properly formed.
  const chromeManifest = await parseManifestFile();
  const version = chromeManifest["version"];
  const versionRegexp = /^\d\.\d+\.\d+$/;
  if (!versionRegexp.test(version)) {
    throw new Error(`The version string "${version}" is malformed.`);
  }

  // Ensure debug logging is turned off.
  const text = await Deno.readTextFile("./lib/utils.js");
  if (!text.includes("debug: false")) {
    throw new Error(
      "It looks like debug logging is turned on in lib/utils.js. " +
        "It should be off in builds for the store.",
    );
  }
}

// Verify all files referenced in the manifest are present in dist.
async function checkFilesFromManifestArePresent(manifest, dir) {
  const missing = [];

  for (const file of getPathsFromManifest(manifest)) {
    const exists = await fs.exists(path.join(dir, file));
    if (!exists) {
      missing.push(file);
    }
  }

  if (missing.length > 0) {
    const msg = "These files are referenced in manifest.json but missing from the build:\n" +
      missing.map((f) => `  ${f}`).join("\n");
    throw new Error(msg);
  }
}

// Returns all file paths referenced in a parsed manifest object, excluding glob patterns.
function getPathsFromManifest(manifest) {
  let files = [];

  files = files.concat(Object.values(manifest.icons));

  if (manifest.background.service_worker) {
    files.push(manifest.background.service_worker);
  }

  if (manifest.background.scripts) {
    files = files.concat(manifest.background.scripts);
  }

  files.push(manifest.options_ui.page);
  files.push(manifest.action.default_popup);

  // The shape of the default_icon structure is different in Chrome vs. Firefox.
  const icon = manifest.action.default_icon;
  if (typeof icon === "string") {
    files.push(icon);
  } else {
    files = files.concat(Object.values(icon));
  }

  for (const script of manifest.content_scripts) {
    if (script.js) {
      files = files.concat(script.js);
    }
    if (script.css) {
      files = files.concat(script.css);
    }
  }

  for (const obj of manifest.web_accessible_resources) {
    for (const resource of (obj.resources)) {
      // Skip files with glob patterns.
      if (resource.includes("*")) {
        continue;
      }
      files.push(resource);
    }
  }

  if (files.some((f) => f == null)) {
    throw new Error("manifest.json is missing a path that was expected by getPathsFromManifest");
  }
  // Remove duplicates.
  return Array.from(new Set(files)).sort();
}

// Everything that ships. A new top-level file stays out of the packages until it's listed here.
const shippedPaths = [
  "background_scripts",
  "content_scripts",
  "icons",
  "lib",
  "pages",
  "resources",
  "CREDITS",
  "MIT-LICENSE.txt",
];

// Builds the packages for the Chrome and Firefox stores: dist/{chrome,firefox} and a zip of each.
async function buildStorePackage() {
  await checkForCommonBuildIssues();
  const chromeManifest = await parseManifestFile();
  const manifests = { chrome: chromeManifest, firefox: createFirefoxManifest(chromeManifest) };

  for (const [browser, manifest] of Object.entries(manifests)) {
    const dir = `dist/${browser}`;
    const zip = `vim-everywhere-${browser}-${manifest.version}.zip`;
    await shell("rm", ["-rf", dir, `dist/${zip}`]);
    await shell("mkdir", ["-p", dir]);
    await shell("rsync", ["-r", "--exclude", ".DS_Store", ...shippedPaths, dir]);
    await Deno.writeTextFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
    await checkFilesFromManifestArePresent(manifest, dir);
    await shell("bash", ["-c", `cd ${dir} && zip -qr ../${zip} .`]);
    console.log(`Built dist/${zip}`);
  }
}

async function runUnitTests() {
  // Import every test file.
  const dir = path.join(projectPath, "tests/unit_tests");
  const files = Array.from(Deno.readDirSync(dir)).map((f) => f.name).sort();
  for (const f of files) {
    if (f.endsWith("_test.js")) {
      await import(path.join(dir, f));
    }
  }

  return await shoulda.run();
}

function setupPuppeteerPageForTests(page) {
  // The "console" event emitted has arguments which are promises. To obtain the values to be
  // printed, we must resolve those promises. However, if many console messages are emitted at once,
  // resolving the promises often causes the console.log messages to be printed out of order. Here,
  // we use a queue to strictly enforce that the messages appear in the order in which they were
  // logged.
  const messageQueue = [];
  let processing = false;
  const processMessageQueue = async () => {
    while (messageQueue.length > 0) {
      const values = await Promise.all(messageQueue.shift());
      console.log(...values);
    }
    processing = false;
  };
  page.on("console", (msg) => {
    const values = msg.args().map((a) => a.jsonValue());
    messageQueue.push(values);
    if (!processing) {
      processing = true;
      processMessageQueue();
    }
  });

  page.on("error", (err) => {
    // NOTE(philc): As far as I can tell, this handler never gets executed.
    console.error(err);
  });
  // pageerror catches the same events that window.onerror would, like JavaScript parsing errors.
  page.on("pageerror", (error) => {
    // This is an arbitrary field we're writing to the page object.
    page.receivedErrorOutput = true;
    // Whatever type error is, it requires toString() to print the message.
    console.log(error.toString());
  });
  page.on("requestfailed", (request) => {
    console.log(`${request.failure().errorText} ${request.url()}`);
  });
}

// Navigates the Puppeteer `page` to `url` and invokes shoulda.run().
async function runPuppeteerTest(page, url) {
  page.goto(url);
  await page.waitForNavigation({ waitUntil: "load" });
  const success = await page.evaluate(async () => {
    return await shoulda.run();
  });
  return success;
}

desc("Download and parse list of top-level domains (TLDs)");
task("fetch-tlds", [], async () => {
  const suffixListUrl = "https://www.iana.org/domains/root/db";
  const response = await fetch(suffixListUrl);
  const text = await response.text();
  const doc = new DOMParser().parseFromString(text, "text/html");
  const els = doc.querySelectorAll("span.domain.tld");
  // Each span contains a TLD, e.g. ".com". Trim off the leading period.
  const domains = Array.from(els).map((el) => el.textContent.slice(1));
  const str = domains.join("\n");
  await Deno.writeTextFile("./resources/tlds.txt", str);
});

desc("Run unit tests");
task("test-unit", [], async () => {
  const success = await runUnitTests();
  if (!success) {
    abort("test-unit failed");
  }
});

function isPortAvailable(number) {
  try {
    const listener = Deno.listen({ port: number });
    listener.close();
    return true;
  } catch (_error) {
    return false;
  }
}

function getAvailablePort() {
  const min = 7000;
  const max = 65535;
  let count = 0;
  const getRandomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  let port = getRandomInt(min, max);
  while (!isPortAvailable(port) && count < max - min) {
    port++;
    if (port > max) {
      port = min;
    }
    if (isPortAvailable(port)) {
      return port;
    }
    count++;
    if (count >= max - min) {
      throw new Error(`No port is available in the range ${min} - ${max}`);
    }
  }
  return port;
}

async function testDom() {
  const port = getAvailablePort();
  let served404 = false;
  const httpServer = Deno.serve({ port }, async (req) => {
    const url = new URL(req.url);
    let path = decodeURIComponent(url.pathname);
    if (path.startsWith("/")) {
      path = "." + path;
    }
    if (!(await fs.exists(path))) {
      console.error("dom-tests: requested missing file (not found):", path);
      served404 = true;
      return new Response(null, { status: 404 });
    } else {
      return fileServer.serveFile(req, path);
    }
  });

  const files = ["dom_tests.html"];
  const browser = await puppeteer.launch();
  let success = true;
  for (const file of files) {
    const page = await browser.newPage();
    console.log("Running", file);
    setupPuppeteerPageForTests(page);
    const url = `http://localhost:${port}/tests/dom_tests/${file}?dom_tests=true`;
    const result = await runPuppeteerTest(page, url);
    success = success && result;
    if (served404) {
      console.log(`${file} failed: a background or content script requested a missing file.`);
    }
    if (page.receivedErrorOutput) {
      console.log(`${file} failed: there was a page level error.`);
      success = false;
    }
    // If we close the puppeteer page (tab) via page.close(), we can get innocuous but noisy output
    // like this:
    // net::ERR_ABORTED http://localhost:43524/pages/hud_page.html?dom_tests=true
    // There's probably a way to prevent that, but as a work around, we avoid closing the page.
    // browser.close() will close all of its owned pages.
  }
  // NOTE(philc): At one point in development, I noticed that the output from Deno would suddenly
  // pause, prior to the tests fully finishing, so closing the browser here may be racy. If it
  // occurs again, we may need to add "await delay(200)".
  await browser.close();
  await httpServer.shutdown();
  if (served404 || !success) {
    abort("test-dom failed.");
  }
}

desc("Run DOM tests");
task("test-dom", [], testDom);

desc("Run unit and DOM tests");
task("test", ["test-unit", "test-dom"]);

desc("Check code formatting and lint issues");
task("check", [], async () => {
  await shell("deno", ["fmt", "--check"]);
  await shell("deno", ["lint"]);
});

desc("Builds a zip file for submission to the Chrome and Firefox stores. The output is in dist/");
task("package", ["write-command-listing"], async () => {
  await buildStorePackage();
});

desc("Build a static version of command_listing.html, for the website");
task("write-command-listing", [], async () => {
  // Run this script in a separate shell so it doesn't pollute our JS environment.
  await shell("./build_scripts/write_command_listing_page.js", []);
});

desc("Copy the editing scripts and command listing that the website uses into website/");
task("website", ["write-command-listing"], async () => {
  const editing = "content_scripts/vim_edit";
  await shell("rm", ["-rf", "website/engine", "website/commands"]);
  await shell("mkdir", ["-p", "website/engine"]);
  await shell("cp", [
    `${editing}/vim_parser.js`,
    `${editing}/vim_core.js`,
    `${editing}/vim_executor.js`,
    `${editing}/vim_motions_inline.js`,
    "content_scripts/mode_edit.js",
    "website/engine/",
  ]);
  await shell("cp", ["-R", "dist/command_listing_page", "website/commands"]);
  // The page is served at /commands, without a slash, so its stylesheets need a base.
  const page = "website/commands/index.html";
  const html = await Deno.readTextFile(page);
  await Deno.writeTextFile(page, html.replace("<head>", '<head><base href="/commands/">'));
});

desc("Replaces manifest.json with a Firefox-compatible version, for development");
task("write-firefox-manifest", [], async () => {
  const firefoxManifest = createFirefoxManifest(await parseManifestFile());
  await Deno.writeTextFile("./manifest.json", JSON.stringify(firefoxManifest, null, 2));
});

run();
