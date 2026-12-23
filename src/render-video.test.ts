/* Drives a real browser with a stand-in page, so these skip on a machine
   without Chrome, Edge or Chromium. The studio's page itself is checked by
   frontend/scripts/scribe-mcp-render/compare-studio.mjs. */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installedBrowsers, NO_BROWSER_MESSAGE } from "./browser.ts";
import type { RenderRequest } from "./render-protocol.ts";
import { renderPageFiles, renderVideo, type RenderOptions } from "./render-video.ts";

const browsers = await installedBrowsers();
const skip = browsers.length === 0 && "no Chrome, Edge or Chromium here";
const request: RenderRequest = { payload: "abc", format: "mp4", quota: null, endCard: false, view: "3d" };

/** A page whose render() runs `body`; read() serves window.file, a Uint8Array. */
function page(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "scribe-page-"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><script type="module" src="./page.js"></script>');
  writeFileSync(
    join(dir, "page.js"),
    `window.scribeRender = {
      progress: { done: 0, total: 0 },
      async render(request) { ${body} },
      async read(offset, length) {
        let text = "";
        for (const byte of window.file.subarray(offset, offset + length)) text += String.fromCharCode(byte);
        return btoa(text);
      },
    };`,
  );
  return dir;
}

const options = (renderDir: string, more: Partial<RenderOptions> = {}): RenderOptions => ({
  browsers,
  renderDir,
  onProgress: () => undefined,
  signal: new AbortController().signal,
  ...more,
});

test("takes a file larger than one piece out of the page byte for byte, and reports frames", { skip }, async () => {
  const size = 7_000_001;
  const dir = page(`
    window.file = new Uint8Array(${size}).map((_, i) => (i * 31) % 251);
    window.scribeRender.progress = { done: 3, total: 9 };
    await new Promise((resolve) => setTimeout(resolve, 900));
    return { ok: true, result: { bytes: ${size}, fileName: request.payload } };`);
  const frames: number[][] = [];
  const { bytes, result } = await renderVideo(request, options(dir, { onProgress: (...f) => frames.push(f) }));
  assert.equal(result.fileName, "abc");
  assert.equal(bytes.length, size);
  assert.ok(bytes.every((byte, i) => byte === (i * 31) % 251));
  assert.deepEqual(frames, [[3, 9]]);
});

test("the page reaches nothing but itself", { skip }, async () => {
  let hits = 0;
  const server = createServer((_, response) => (hits++, response.end("x"))).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const dir = page(`
    const out = [];
    for (const target of ["${url}", "https://todrawn.com/", "./missing.js"]) {
      out.push(await fetch(target, { mode: "no-cors" }).then(() => "reached", () => "refused"));
    }
    new Image().src = "${url}pixel";
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { ok: false, message: isSecureContext + " " + out.join(" ") };`);
  await assert.rejects(renderVideo(request, options(dir)), { message: "true refused refused refused" });
  server.close();
  assert.equal(hits, 0);
});

test("a render that stops moving, throws or is cancelled ends with a readable reason", { skip }, async () => {
  const stuck = page("window.scribeRender.progress = { done: 7, total: 9 }; await new Promise(() => {});");
  await assert.rejects(renderVideo(request, options(stuck, { stallMs: 1200 })), /stopped at frame 7 .*No export was counted/);
  await assert.rejects(renderVideo(request, options(page('throw new Error("WebGL lost");'))), /The render failed: .*WebGL lost.*view "2d"/);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 1500);
  await assert.rejects(renderVideo(request, options(stuck, { signal: controller.signal })), /was cancelled/);
});

test("without a browser or a render page nothing starts", async () => {
  await assert.rejects(renderVideo(request, options(page("return null;"), { browsers: [] })), { message: NO_BROWSER_MESSAGE });
  const empty = mkdtempSync(join(tmpdir(), "scribe-empty-"));
  assert.equal(renderPageFiles(empty), null);
  await assert.rejects(renderVideo(request, options(empty)), /has no render page/);
  await assert.rejects(renderVideo(request, options(page("return null;"), { browsers: [{ name: "Broken", path: "/usr/bin/false" }] })), /No browser on this machine could be started.*\n.*Broken/);
});

test("the server exits on SIGTERM and when the client goes away, and refuses an unknown command", { skip: process.platform === "win32" }, async () => {
  const run = (...args: string[]) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "index.ts"), ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    return { child, output: () => output, exit: new Promise<number | null>((resolve) => child.once("exit", resolve)) };
  };
  const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
  for (const leave of ["SIGTERM", "stdin"]) {
    const { child, exit } = run();
    child.stdin.write(`${JSON.stringify(initialize)}\n`);
    await new Promise((resolve) => child.stdout.once("data", resolve));
    if (leave === "stdin") child.stdin.end();
    else child.kill("SIGTERM");
    assert.equal(await exit, 0, leave);
  }
  const unknown = run("instal-browser");
  assert.equal(await unknown.exit, 1);
  assert.match(unknown.output(), /Unknown command "instal-browser"/);
});
