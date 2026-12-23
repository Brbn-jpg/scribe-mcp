import assert from "node:assert/strict";
import { test } from "node:test";
import { findBrowsers, NO_BROWSER_MESSAGE } from "./browser.ts";

const on = (platform: string, present: string[], env: Record<string, string> = {}, downloaded?: string) =>
  findBrowsers({ platform, env, home: "/home/a", downloaded, exists: (path) => present.includes(path) }).map((b) => `${b.name}: ${b.path}`);

test("finds Chrome before Edge, the downloaded browser and Chromium", () => {
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const edge = "/home/a/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
  assert.deepEqual(on("darwin", [chrome, edge, "/dl/chrome"], {}, "/dl/chrome"), [`Google Chrome: ${chrome}`, `Microsoft Edge: ${edge}`, "Chrome for Testing: /dl/chrome"]);
  assert.deepEqual(on("linux", ["/usr/bin/chromium-browser", "/opt/bin/google-chrome-stable"], { PATH: "/usr/bin:/opt/bin" }), [
    "Google Chrome: /opt/bin/google-chrome-stable",
    "Chromium: /usr/bin/chromium-browser",
  ]);
});

test("finds nothing on an empty machine, and says how to get a browser without downloading one", () => {
  assert.deepEqual(on("linux", [], { PATH: "/usr/bin" }, "/dl/chrome"), []);
  assert.match(NO_BROWSER_MESSAGE, /npx -y @todrawn\/scribe-mcp install-browser/);
  assert.match(NO_BROWSER_MESSAGE, /200 MB/);
  assert.match(NO_BROWSER_MESSAGE, /TODRAWN_BROWSER_PATH/);
});

test("TODRAWN_BROWSER_PATH wins and must exist", () => {
  assert.deepEqual(on("linux", ["/x/chrome", "/usr/bin/google-chrome"], { PATH: "/usr/bin", TODRAWN_BROWSER_PATH: "/x/chrome" }), ["The browser in TODRAWN_BROWSER_PATH: /x/chrome"]);
  assert.throws(() => on("linux", [], { TODRAWN_BROWSER_PATH: "/x/chrome" }), /does not exist/);
  assert.throws(() => on("linux", ["chrome"], { TODRAWN_BROWSER_PATH: "chrome" }), /does not exist/);
});
