import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AuthManager, TokenStore } from "./auth.ts";
import type { ExportToolsDeps } from "./export-tools.ts";
import type { RenderRequest, RenderResult } from "./render-protocol.ts";
import type { RenderVideo } from "./render-video.ts";
import { createScribeServer } from "./server.ts";
import { TodrawnApi } from "./todrawn-api.ts";

const config = { apiUrl: "https://api.example.test", appUrl: "https://app.example.test" };
const RESETS_AT = "2030-01-02T00:00:00Z";
const LIMIT = 5;

interface Reply {
  status: number;
  body?: unknown;
}

/** The API's Scribe rules in miniature: the integration tests in backend/ check the real ones. */
function fakeApi({ premium = false, used = 0 } = {}) {
  const state = {
    premium,
    used,
    revoked: false,
    /** Replies to give before the rules apply, for example a failing network. */
    next: [] as (Reply | "offline")[],
    generations: new Map<string, Record<string, unknown>>(),
    calls: [] as string[],
    tokens: [] as string[],
  };
  const respond = (method: string, path: string, headers: Record<string, string>, body: any): Reply => {
    if (path === "/api/auth/mcp/device") {
      return { status: 200, body: { deviceCode: "d", userCode: "BCDF-GHJK", verificationUri: `${config.appUrl}/connect`, verificationUriComplete: `${config.appUrl}/connect?code=BCDF-GHJK`, expiresIn: 600, interval: 5 } };
    }
    if (state.revoked) return { status: 401, body: {} };
    if (path === "/api/mcp/scribe/quota") {
      return {
        status: 200,
        body: state.premium
          ? { limit: null, used: state.used, remaining: null, resetsAt: null, unlimited: true }
          : { limit: LIMIT, used: state.used, remaining: LIMIT - state.used, resetsAt: RESETS_AT, unlimited: false },
      };
    }
    if (method === "POST" && path === "/api/mcp/scribe/generations") {
      const key = headers["Idempotency-Key"]!;
      assert.match(key, /^[0-9a-f-]{36}$/);
      const replay = state.generations.has(key);
      if (!replay) {
        if (!state.premium && (body.resolution === "2160p" || body.fps === 60 || body.format === "webm-alpha")) {
          return { status: 402, body: { message: "4K and 60 fps exports are part of Premium.", code: "SCRIBE_PREMIUM_QUALITY" } };
        }
        if (!state.premium && state.used >= LIMIT) return { status: 402, body: { message: "FREE tier allows at most 5 code-to-video exports per day." } };
        state.used++;
        state.generations.set(key, body);
      }
      return { status: replay ? 200 : 201, body: { remaining: state.premium ? null : LIMIT - state.used, resetsAt: state.premium ? null : RESETS_AT, generationId: 1 } };
    }
    return { status: 404, body: { message: "unhandled" } };
  };
  const api = new TodrawnApi(config, async (url, init) => {
    const path = new URL(url).pathname;
    const headers = init?.headers as Record<string, string>;
    state.calls.push(`${init?.method} ${path}`);
    if (headers.Authorization) state.tokens.push(headers.Authorization);
    const planned = path === "/api/mcp/scribe/generations" ? state.next.shift() : undefined;
    if (planned === "offline") throw new Error("network down");
    const reply = planned ?? respond(init?.method ?? "GET", path, headers, init?.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  });
  return { api, state };
}

const RESULT: RenderResult = {
  bytes: 5, fileName: "todrawn-scribe-hello-2030-01-01.mp4", width: 1920, height: 1080, fps: 30, frames: 288,
  view: "3d", endCard: true, quality: { resolution: "1080p", fps: 30 }, customBoard: false, boardLowered: false,
  premiumLook: false, lookLowered: false, clamped: false, fellBackTo2d: false,
};

async function setup(options: { premium?: boolean; used?: number; signedIn?: boolean; render?: RenderVideo; deps?: ExportToolsDeps } = {}) {
  const { api, state } = fakeApi(options);
  const dir = mkdtempSync(join(tmpdir(), "scribe-export-"));
  const store = new TokenStore(join(dir, "config", "mcp-token.json"));
  if (options.signedIn !== false) store.write({ apiUrl: config.apiUrl, accessToken: "tdmcp_secret", expiresAt: "2099-01-01T00:00:00Z" });
  const auth = new AuthManager({ api, store, env: {}, sleep: () => new Promise<void>(() => undefined) });
  const out = join(dir, "out");
  const renders: RenderRequest[] = [];
  const render: RenderVideo = async (request, renderOptions) => {
    renders.push(request);
    if (options.render) return options.render(request, renderOptions);
    const gif = request.format === "gif";
    return {
      bytes: Buffer.from("video"),
      result: {
        ...RESULT,
        fileName: gif ? RESULT.fileName.replace("mp4", "gif") : RESULT.fileName,
        quality: gif ? null : { resolution: request.resolution ?? "1080p", fps: request.fps ?? 30 },
        endCard: !gif && (!state.premium || request.endCard),
      },
    };
  };
  const server = createScribeServer({
    baseUrl: "https://example.test",
    board: { api, auth, clientName: () => "Test client" },
    export: { render, browsers: async () => [{ name: "Google Chrome", path: "/chrome" }], exportDir: () => out, sleep: async () => undefined, ...options.deps },
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { failed: result.isError === true, text: (result.content as { text: string }[])[0]?.text ?? "" };
  };
  const created = await call("scribe_create_video", { text: "hello" });
  const project = created.text.match(/Project id: ([0-9a-f]{10})/)![1]!;
  const link = created.text.match(/https:\S+#r=\S+/)![0];
  return { call, client, server, state, renders, out, dir, project, link };
}

test("exports a project to a new file, counted once with what was really rendered", async () => {
  const { call, state, renders, out, project } = await setup();
  const { failed, text } = await call("scribe_export_video", { project });
  assert.equal(failed, false, text);
  const path = join(out, RESULT.fileName);
  assert.ok(text.includes(path), text);
  assert.equal(readFileSync(path, "utf8"), "video");
  assert.match(text, /1920x1080, 30 fps, 9\.6 s/);
  assert.match(text, /ends with the "Made with Todrawn Scribe" card/);
  assert.match(text, /4 of 5 exports left today \(resets at 2030-01-02 00:00 UTC\)/);
  assert.deepEqual([...state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "1080p", fps: 30 }]);
  assert.deepEqual(state.calls, ["GET /api/mcp/scribe/quota", "POST /api/mcp/scribe/generations"]);
  assert.equal(renders[0]!.view, "3d");
  assert.deepEqual(renders[0]!.quota, { limit: 5, used: 0, remaining: 5, resetsAt: RESETS_AT, unlimited: false });
});

test("a studio link works like a project id, and nothing else does", async () => {
  const { call, renders, project, link } = await setup();
  assert.equal((await call("scribe_export_video", { link, format: "gif" })).failed, false);
  assert.ok(link.endsWith(renders[0]!.payload));
  for (const args of [{}, { project, link }, { project: "nope" }, { link: "https://todrawn.com/scribe" }, { link: "file:///etc/passwd" }]) {
    const { failed, text } = await call("scribe_export_video", args);
    assert.equal(failed, true, JSON.stringify(args));
    assert.match(text, /project|link/i);
  }
  assert.equal(renders.length, 1);
});

test("a GIF is counted without a resolution or a frame rate", async () => {
  const { call, state, project } = await setup();
  const { text } = await call("scribe_export_video", { project, format: "gif", resolution: "2160p", fps: 60 });
  assert.match(text, /\.gif/);
  assert.deepEqual([...state.generations.values()], [{ format: "gif", durationMs: 9600 }]);
});

test("without an account it returns the sign-in link and renders nothing", async () => {
  const { call, state, renders, project } = await setup({ signedIn: false });
  const first = await call("scribe_export_video", { project });
  assert.equal(first.failed, false);
  assert.match(first.text, /https:\/\/app\.example\.test\/connect\?code=BCDF-GHJK/);
  assert.match(first.text, /call scribe_export_video again with the same arguments/);
  const again = await call("scribe_export_video", { project });
  assert.match(again.text, /BCDF-GHJK/);
  assert.deepEqual(state.calls, ["POST /api/auth/mcp/device"], "a second call repeats the code instead of asking for another");
  assert.equal(renders.length, 0);
});

test("a revoked token leads to the sign-in link too", async () => {
  const { call, renders, project, state } = await setup();
  state.revoked = true;
  const { failed, text } = await call("scribe_export_video", { project });
  assert.equal(failed, false);
  assert.match(text, /connect\?code=/);
  assert.equal(renders.length, 0);
  assert.deepEqual(state.calls, ["GET /api/mcp/scribe/quota", "POST /api/auth/mcp/device"]);
});

test("the sixth free export is refused before rendering, with the reset time", async () => {
  const { call, state, renders, project } = await setup({ used: 5 });
  const { failed, text } = await call("scribe_export_video", { project });
  assert.equal(failed, true);
  assert.match(text, /used up; the next ones come at 2030-01-02 00:00 UTC/);
  assert.match(text, /https:\/\/app\.example\.test\/pricing/);
  assert.equal(renders.length, 0);
  assert.deepEqual(state.calls, ["GET /api/mcp/scribe/quota"]);
});

test("Premium values are refused for a free account before rendering, and pass for Premium", async () => {
  const free = await setup();
  for (const args of [{ resolution: "2160p" }, { fps: 60 }, { format: "webm-alpha" }]) {
    const { failed, text } = await free.call("scribe_export_video", { project: free.project, ...args });
    assert.equal(failed, true, JSON.stringify(args));
    assert.match(text, /part of Premium, and this account is on the Free plan/);
    assert.match(text, /resolution "1080p" and fps 30/);
  }
  assert.equal(free.renders.length, 0);
  const premium = await setup({ premium: true });
  const { failed, text } = await premium.call("scribe_export_video", { project: premium.project, resolution: "2160p", fps: 60, endCard: true });
  assert.equal(failed, false, text);
  assert.match(text, /Premium plan, exports are not limited/);
  assert.deepEqual([...premium.state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "2160p", fps: 60 }]);
});

test("a board of any color is metered as one, and a lowered board is explained", async () => {
  const drawn = (result: Partial<RenderResult>): RenderVideo => async () => ({ bytes: Buffer.from("video"), result: { ...RESULT, ...result } });
  const premium = await setup({ premium: true, render: drawn({ customBoard: true }) });
  assert.doesNotMatch((await premium.call("scribe_export_video", { project: premium.project })).text, /board color/);
  assert.deepEqual([...premium.state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "1080p", fps: 30, customBoard: true }]);
  const free = await setup({ render: drawn({ boardLowered: true }) });
  const { failed, text } = await free.call("scribe_export_video", { project: free.project });
  assert.equal(failed, false, text);
  assert.match(text, /own board color, which needs Premium, so it was exported on the free board with the same ink/);
  assert.deepEqual([...free.state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "1080p", fps: 30 }]);
});

test("a premium 3D look is metered as one, and a lowered look is explained (#796)", async () => {
  const filmed = (result: Partial<RenderResult>): RenderVideo => async () => ({ bytes: Buffer.from("video"), result: { ...RESULT, ...result } });
  const premium = await setup({ premium: true, render: filmed({ premiumLook: true }) });
  assert.doesNotMatch((await premium.call("scribe_export_video", { project: premium.project })).text, /3D look/);
  assert.deepEqual([...premium.state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "1080p", fps: 30, premiumLook: true }]);
  const free = await setup({ render: filmed({ lookLowered: true }) });
  const { failed, text } = await free.call("scribe_export_video", { project: free.project });
  assert.equal(failed, false, text);
  assert.match(text, /3D look that needs Premium, so it was filmed with the one every plan has/);
  assert.deepEqual([...free.state.generations.values()], [{ format: "mp4", durationMs: 9600, resolution: "1080p", fps: 30 }]);
});

test("a refusal after the render hands no file over", async () => {
  // the plan ended, or another export took the last one, while this one rendered
  const quality = await setup({ premium: true, render: async (r) => ((quality.state.premium = false), { bytes: Buffer.from("video"), result: { ...RESULT, quality: { resolution: r.resolution!, fps: 60 } } }) });
  const first = await quality.call("scribe_export_video", { project: quality.project, resolution: "2160p", fps: 60 });
  assert.equal(first.failed, true);
  assert.match(first.text, /4K and 60 fps exports are part of Premium\./);
  assert.match(first.text, /not saved and no export was counted/);
  assert.deepEqual(readdirSync(quality.out), []);

  const limit = await setup({ used: 4, render: async () => ((limit.state.used = 5), { bytes: Buffer.from("video"), result: RESULT }) });
  const second = await limit.call("scribe_export_video", { project: limit.project });
  assert.equal(second.failed, true);
  assert.match(second.text, /at most 5 code-to-video exports per day/);
  assert.deepEqual(readdirSync(limit.out), []);
});

test("a passing failure to count is retried with the same key, then kept for the next call", async () => {
  const { call, state, renders, out, project } = await setup();
  state.next = ["offline", { status: 503 }];
  assert.equal((await call("scribe_export_video", { project })).failed, false);
  assert.equal(state.generations.size, 1);

  state.next = ["offline", { status: 503 }, { status: 503 }];
  const kept = await call("scribe_export_video", { project, format: "gif" });
  assert.equal(kept.failed, true);
  assert.match(kept.text, /could not be counted, so it is not saved yet/);
  assert.equal(readdirSync(out).length, 1, "no file before it is counted");
  const saved = await call("scribe_export_video", { project, format: "gif" });
  assert.equal(saved.failed, false, saved.text);
  assert.equal(renders.length, 2, "the kept render is not made again");
  assert.equal(state.generations.size, 2);
  assert.equal(readdirSync(out).length, 2);
});

test("the same export again returns the file; after it is deleted it is made again under the same key", async () => {
  const { call, state, renders, out, dir, project } = await setup();
  await call("scribe_export_video", { project });
  const again = await call("scribe_export_video", { project });
  assert.match(again.text, /already made, and no new one was counted/);
  const copy = await call("scribe_export_video", { project, outputPath: join(dir, "copy.mp4") });
  assert.ok(copy.text.includes(join(dir, "copy.mp4")));
  assert.equal(readFileSync(join(dir, "copy.mp4"), "utf8"), "video");
  assert.equal(renders.length, 1);
  rmSync(join(out, RESULT.fileName));
  assert.equal((await call("scribe_export_video", { project })).failed, false);
  assert.equal(renders.length, 2);
  assert.equal(state.used, 1);
  // after an upgrade the same call is a different clip: no card
  state.premium = true;
  const upgraded = await call("scribe_export_video", { project });
  assert.doesNotMatch(upgraded.text, /ends with/);
  assert.equal(renders.length, 3);
});

test("a long render answers with its progress and the next call picks it up", async () => {
  let finish = () => {};
  const render: RenderVideo = async (_request, { onProgress }) => {
    onProgress(144, 288);
    await new Promise<void>((resolve) => (finish = resolve));
    return { bytes: Buffer.from("video"), result: RESULT };
  };
  const { call, renders, state, project } = await setup({ render, deps: { waitMs: 30 } });
  const running = await call("scribe_export_video", { project });
  assert.equal(running.failed, false);
  assert.match(running.text, /Still rendering \(50% done\)/);
  assert.match((await call("scribe_export_status")).text, /rendering now, 50% done/);
  const other = await call("scribe_export_video", { project, format: "gif" });
  assert.equal(other.failed, true);
  assert.match(other.text, /Another export is still rendering \(50%\)/);
  finish();
  const done = await call("scribe_export_video", { project });
  assert.match(done.text, /todrawn-scribe-hello/);
  assert.equal(renders.length, 1);
  assert.equal(state.used, 1);
});

test("a failure nobody waited for is reported by the next call", async () => {
  let fail = () => {};
  const render: RenderVideo = () => new Promise((_, reject) => (fail = () => reject(new Error("boom"))));
  const { call, project, renders } = await setup({ render, deps: { waitMs: 10 } });
  assert.match((await call("scribe_export_video", { project })).text, /Still rendering/);
  fail();
  await new Promise((resolve) => setImmediate(resolve));
  const { failed, text } = await call("scribe_export_video", { project });
  assert.equal(failed, true);
  assert.match(text, /boom/);
  assert.equal(renders.length, 1);
});

test("two identical calls at once share one render, and a cancelled call stops it uncounted", async () => {
  const shared = await setup();
  await Promise.all([shared.call("scribe_export_video", { project: shared.project }), shared.call("scribe_export_video", { project: shared.project })]);
  assert.equal(shared.renders.length, 1);
  assert.equal(shared.state.used, 1);

  let aborted = false;
  const render: RenderVideo = (_request, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => ((aborted = true), reject(new Error("cancelled")))));
  const cancelled = await setup({ render });
  const controller = new AbortController();
  const pending = cancelled.client.callTool({ name: "scribe_export_video", arguments: { project: cancelled.project } }, undefined, { signal: controller.signal });
  while (cancelled.renders.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  await assert.rejects(pending);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(aborted, true);
  assert.equal(cancelled.state.used, 0);
  await cancelled.server.close();
});

test("progress goes to a client that asks for it", async () => {
  const render: RenderVideo = async (_request, { onProgress }) => {
    onProgress(72, 288);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    return { bytes: Buffer.from("video"), result: RESULT };
  };
  const { client, project } = await setup({ render });
  const seen: unknown[] = [];
  await client.callTool({ name: "scribe_export_video", arguments: { project } }, undefined, { onprogress: (p) => seen.push(p) });
  assert.deepEqual(seen, [{ progress: 72, total: 288 }]);
});

test("a missing browser is named before anything is rendered, and is never downloaded unasked", async () => {
  let installs = 0;
  const install = async () => (installs++, { name: "Chrome for Testing", path: "/dl/chrome" });
  const { call, renders, project, state } = await setup({ deps: { browsers: async () => [], install } });
  const { failed, text } = await call("scribe_export_video", { project });
  assert.equal(failed, true);
  assert.match(text, /npx -y @todrawn\/scribe-mcp install-browser/);
  assert.match((await call("scribe_export_status")).text, /Browser: none found/);
  assert.equal(installs, 0);
  assert.equal(renders.length, 0);
  assert.equal(state.used, 0);
  assert.match((await call("scribe_install_browser")).text, /Chrome for Testing is installed/);
  assert.equal(installs, 1);
});

test("a bad outputPath is refused before the account or the browser is asked", async () => {
  const { call, dir, project, state, renders } = await setup();
  const taken = join(dir, "taken.mp4");
  writeFileSync(taken, "old");
  assert.match((await call("scribe_export_video", { project, outputPath: "clip.mp4" })).text, /absolute path/);
  assert.equal(state.calls.length, 0);
  assert.match((await call("scribe_export_video", { project, outputPath: taken })).text, /never replaced/);
  assert.equal(readFileSync(taken, "utf8"), "old");
  assert.equal(renders.length, 0);
});

test("scribe_export_status says what is left without spending anything", async () => {
  const { call, state } = await setup({ used: 2 });
  const { text } = await call("scribe_export_status");
  assert.match(text, /Account: Free plan, 3 of 5 exports left today/);
  assert.match(text, /Browser: Google Chrome/);
  assert.match(text, /Folder: .*out/);
  assert.equal(state.used, 2);
  const out = await setup({ signedIn: false });
  assert.match((await out.call("scribe_export_status")).text, /Account: not connected/);
  assert.deepEqual(out.state.calls, []);
});

test("no answer ever carries the token", async () => {
  const { call, project, state, out } = await setup();
  state.next = [{ status: 500, body: { message: "server trouble" } }, { status: 500 }, { status: 500 }];
  const answers = [await call("scribe_export_video", { project }), await call("scribe_export_status"), await call("scribe_export_video", { project })];
  assert.ok(state.tokens.every((t) => t === "Bearer tdmcp_secret"));
  for (const { text } of answers) assert.doesNotMatch(text, /tdmcp_/);
  assert.ok(existsSync(out));
});
