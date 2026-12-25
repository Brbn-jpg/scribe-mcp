import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { inflateRawSync } from "node:zlib";
import { STYLE_NAMES, STYLES } from "./constants.ts";
import { createScribeServer } from "./server.ts";

async function connect() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createScribeServer({ baseUrl: "https://example.test" });
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const [first] = result.content as { type: string; text: string }[];
  return first?.text ?? "";
}

test("lists the tools", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "board_add",
    "board_connect",
    "board_create",
    "board_delete",
    "board_draw",
    "board_list",
    "board_read",
    "board_update",
    "scribe_create_drawing",
    "scribe_create_video",
    "scribe_export_status",
    "scribe_export_video",
    "scribe_install_browser",
    "scribe_limits",
    "scribe_paint_image",
    "todrawn_login",
    "todrawn_logout",
  ]);
});

test("scribe_create_video returns a studio link and the export rules", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_video",
    arguments: { text: "print('hi')", language: "python", aspect: "square", fps: 24 },
  });
  assert.notEqual(result.isError, true);
  assert.match(text(result), /https:\/\/example\.test\/scribe#r=/);
  assert.match(text(result), /5 exports per UTC day/);
});

test("scribe_create_video reports bad input as a tool error", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", language: "cobol" } });
  assert.equal(result.isError, true);
  assert.match(text(result), /Unknown language/);
});

test("scribe_limits describes the plans", async () => {
  const client = await connect();
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /Premium/);
});

test("scribe_create_drawing returns a studio link", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 C 10 20 30 20 40 0", color: "violet" }], background: "paper" },
  });
  assert.notEqual(result.isError, true);
  assert.match(text(result), /https:\/\/example\.test\/scribe#r=/);
  assert.match(text(result), /Artboard: landscape, 1 stroke/);
});

test("scribe_paint_image paints a local file and reports missing ones", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { PNG } = await import("pngjs");
  const png = new PNG({ width: 40, height: 30 });
  for (let i = 0; i < 40 * 30; i++) png.data.set([i % 40 < 20 ? 220 : 30, 90, 60, 255], i * 4);
  const file = join(mkdtempSync(join(tmpdir(), "scribe-srv-")), "two-tone.png");
  writeFileSync(file, PNG.sync.write(png));
  const client = await connect();
  const ok = await client.callTool({ name: "scribe_paint_image", arguments: { imagePath: file, detail: "low" } });
  assert.notEqual(ok.isError, true);
  assert.match(text(ok), /https:\/\/example\.test\/scribe#r=/);
  assert.match(text(ok), /nothing was uploaded/);
  const missing = await client.callTool({ name: "scribe_paint_image", arguments: { imagePath: "/no/such/file.png" } });
  assert.equal(missing.isError, true);
});

function decodeLink(reply: string): { text: string; settings?: Record<string, unknown>; segments?: { start: number; end: number }[] } {
  const url = reply.match(/https:\/\/example\.test\/scribe#r=[A-Za-z0-9_-]+/)![0];
  return JSON.parse(inflateRawSync(Buffer.from(new URL(url).hash.replace(/^#r=/, ""), "base64url")).toString("utf8"));
}

test("scribe_create_video carries segments and the board and camera settings", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_video",
    arguments: {
      text: "const a = 1;\nconst b = 2;",
      language: "ts",
      pattern: "grid",
      density: 48,
      cameraZoom: 150,
      segments: [{ match: "const b", speed: 0.5 }, { fromLine: 1, zoom: 2 }],
    },
  });
  assert.notEqual(result.isError, true);
  assert.match(text(result), /2 passages with their own settings/);
  const payload = decodeLink(text(result));
  assert.deepEqual(payload.settings, { penMotion: "living", pattern: "grid", density: 48, cameraZoom: 150 });
  assert.deepEqual(payload.segments, [
    { start: 13, end: 20, speed: 0.5 },
    { start: 0, end: 12, zoom: 2 },
  ]);
});

test("scribe_create_video carries the camera tilt and rotation", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_video",
    arguments: { text: "abc", cameraTilt: 65, cameraRotation: -20 },
  });
  assert.notEqual(result.isError, true);
  assert.deepEqual(decodeLink(text(result)).settings, { penMotion: "living", cameraTilt: 65, cameraRotation: -20 });
  const plain = await client.callTool({ name: "scribe_create_video", arguments: { text: "abc" } });
  assert.deepEqual(decodeLink(text(plain)).settings, { penMotion: "living" });
});

test("camera tilt and rotation are validated against the allowed lists", async () => {
  const client = await connect();
  for (const args of [{ cameraTilt: 42 }, { cameraTilt: 95 }, { cameraRotation: 50 }, { cameraRotation: 7 }]) {
    let failed = false;
    try {
      const result = await client.callTool({ name: "scribe_create_video", arguments: { text: "abc", ...args } });
      failed = result.isError === true;
    } catch {
      failed = true;
    }
    assert.equal(failed, true, JSON.stringify(args));
  }
});

test("scribe_create_video reports an invalid segment as a tool error", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_video",
    arguments: { text: "abc", segments: [{ match: "zzz", speed: 1.5 }] },
  });
  assert.equal(result.isError, true);
  assert.match(text(result), /Segment 1: .*not found/);
});

test("scribe_create_drawing passes the board and camera settings through", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 L40 20" }], pattern: "dots", density: 20, cameraZoom: 75, cameraTilt: 20, cameraRotation: 45 },
  });
  assert.notEqual(result.isError, true);
  assert.deepEqual((decodeLink(text(result)) as { settings?: unknown }).settings, {
    penMotion: "living",
    pattern: "dots",
    density: 20,
    cameraZoom: 75,
    cameraTilt: 20,
    cameraRotation: 45,
  });
});

test("every Scribe tool takes a scene and its light, and refuses others (#796)", async () => {
  const client = await connect();
  const video = await client.callTool({ name: "scribe_create_video", arguments: { text: "abc", scene: "notebook", light: "sunset" } });
  assert.deepEqual(decodeLink(text(video)).settings, { penMotion: "living", scene: "notebook", light: "sunset" });
  const drawing = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 L40 20" }], scene: "classroom", light: "lamp" },
  });
  assert.deepEqual(decodeLink(text(drawing)).settings, { penMotion: "living", scene: "classroom", light: "lamp" });
  for (const bad of [{ scene: "beach" }, { light: "neon" }]) {
    const result = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", ...bad } });
    assert.equal(result.isError, true, JSON.stringify(bad));
  }
  const { tools } = await client.listTools();
  for (const name of ["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"]) {
    const properties = Object.keys(tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {});
    for (const key of ["cameraZoom", "cameraTilt", "cameraRotation", "cameraShot", "scene", "light"]) assert.ok(properties.includes(key), `${name} ${key}`);
  }
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /notebook needs a Premium plan to export; on other plans the studio films on the desk/);
});

test("every Scribe tool takes a camera shot, and refuses others (#798)", async () => {
  const client = await connect();
  const video = await client.callTool({ name: "scribe_create_video", arguments: { text: "abc", cameraShot: "orbit", cameraTilt: 60 } });
  assert.deepEqual(decodeLink(text(video)).settings, { penMotion: "living", cameraShot: "orbit", cameraTilt: 60 });
  const drawing = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 L40 20" }], scene: "desk", cameraShot: "crane" },
  });
  assert.deepEqual(decodeLink(text(drawing)).settings, { penMotion: "living", scene: "desk", cameraShot: "crane" });
  const wrong = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", cameraShot: "drone" } });
  assert.equal(wrong.isError, true);
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /closeup and crane need a Premium plan to export; on other plans the studio films with the standard camera/);
});

test("texts and drawings can be written in gold, and a photo keeps its colours (#803)", async () => {
  const client = await connect();
  const video = await client.callTool({ name: "scribe_create_video", arguments: { text: "abc", inkFinish: "gold" } });
  assert.deepEqual(decodeLink(text(video)).settings, { penMotion: "living", inkFinish: "gold" });
  const drawing = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 L40 20", color: "red" }], inkFinish: "gold" },
  });
  assert.deepEqual(decodeLink(text(drawing)).settings, { penMotion: "living", inkFinish: "gold" });
  for (const inkFinish of ["silver", "goldtone"]) {
    const wrong = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", inkFinish } });
    assert.equal(wrong.isError, true, inkFinish);
  }
  const { tools } = await client.listTools();
  const takes = (name: string) => "inkFinish" in (tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {});
  assert.deepEqual(["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"].map(takes), [true, true, false]);
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /gold leaf in place of their colours[^\n]*needs a Premium plan/);
});

test("texts and drawings can stand up at the end, which a photo has too much on it for (#801)", async () => {
  const client = await connect();
  const video = await client.callTool({ name: "scribe_create_video", arguments: { text: "Hello", style: "morning", ending: "letters" } });
  // a style says nothing about the ending
  assert.deepEqual(decodeLink(text(video)).settings, { penMotion: "living", ...STYLES.morning, ending: "letters" });
  const drawing = await client.callTool({ name: "scribe_create_drawing", arguments: { paths: [{ d: "M0 0 L40 20" }], ending: "letters" } });
  assert.deepEqual(decodeLink(text(drawing)).settings, { penMotion: "living", ending: "letters" });
  const wrong = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", ending: "fireworks" } });
  assert.equal(wrong.isError, true);
  const { tools } = await client.listTools();
  const endings = (name: string) =>
    (tools.find((tool) => tool.name === name)?.inputSchema.properties?.ending as { enum: string[] } | undefined)?.enum;
  assert.deepEqual(["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"].map(endings), [
    ["none", "letters", "plane"],
    ["none", "letters", "plane"],
    ["none", "plane"],
  ]);
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /at most 24 characters[^\n]*needs a Premium plan/);
});

test("every film can end as a paper plane, with a line of text on its wing (#800)", async () => {
  const client = await connect();
  const settings = async (name: string, args: object) => decodeLink(text(await client.callTool({ name, arguments: { ...args } }))).settings;
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", ending: "plane" }), { penMotion: "living", ending: "plane" });
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", ending: "plane", wingText: "Do zobaczenia!" }), {
    penMotion: "living", ending: "plane", wingText: "Do zobaczenia!",
  });
  // an empty text is a plain wing, not a missing setting
  assert.deepEqual(await settings("scribe_create_drawing", { paths: [{ d: "M0 0 L40 20" }], ending: "plane", wingText: "" }), {
    penMotion: "living", ending: "plane", wingText: "",
  });
  for (const wingText of ["a line that is too long for it", "two\nlines", "a\ttab"]) {
    const wrong = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", ending: "plane", wingText } });
    assert.equal(wrong.isError, true, wingText);
  }
  const letters = await client.callTool({ name: "scribe_paint_image", arguments: { imagePath: "photo.png", ending: "letters" } });
  assert.equal(letters.isError, true);
  assert.match(text(letters), /ending/);
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /carries todrawn\.com\/scribe on its wing[^\n]*24 characters[^\n]*Premium plan/);
});

test("every film can be written with a pen of the person's own (#802)", async () => {
  const client = await connect();
  const settings = async (name: string, args: object) => decodeLink(text(await client.callTool({ name, arguments: { ...args } }))).settings;
  const mine = { penName: "Müller & Söhne", penColor: "#1c2b4f" };
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", ...mine }), { penMotion: "living", ...mine });
  assert.deepEqual(await settings("scribe_create_drawing", { paths: [{ d: "M0 0 L40 20" }], ...mine }), { penMotion: "living", ...mine });
  // a style says nothing about whose pen it is
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", style: "night", penName: "Zofia" }), {
    penMotion: "living", ...STYLES.night, penName: "Zofia",
  });
  for (const wrong of [{ penName: "a name that is too long" }, { penName: "two\nlines" }, { penColor: "navy" }, { penColor: "#fff" }]) {
    const answer = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", ...wrong } });
    assert.equal(answer.isError, true, JSON.stringify(wrong));
  }
  const { tools } = await client.listTools();
  for (const name of ["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"]) {
    const takes = Object.keys(tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {});
    assert.deepEqual(["penName", "penColor"].filter((key) => !takes.includes(key)), [], name);
  }
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /name of at most 20 characters on the pen[^\n]*chalk has no room[^\n]*Premium plan/);
});

test("every film can be written with the clear ballpoint (#804)", async () => {
  const client = await connect();
  const settings = async (name: string, args: object) => decodeLink(text(await client.callTool({ name, arguments: { ...args } }))).settings;
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", penBody: "clear" }), { penMotion: "living", penBody: "clear" });
  assert.deepEqual(await settings("scribe_create_drawing", { paths: [{ d: "M0 0 L40 20" }], penBody: "clear" }), { penMotion: "living", penBody: "clear" });
  // a style says nothing about the barrel
  assert.deepEqual(await settings("scribe_create_video", { text: "Hello", style: "night", penBody: "clear" }), {
    penMotion: "living", ...STYLES.night, penBody: "clear",
  });
  assert.equal((await client.callTool({ name: "scribe_create_video", arguments: { text: "x", penBody: "wood" } })).isError, true);
  const { tools } = await client.listTools();
  for (const name of ["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"]) {
    assert.ok("penBody" in (tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {}), name);
  }
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /barrel of the ballpoint clear plastic[^\n]*Premium plan/);
});

test("every Scribe tool takes a whole look by name, and refuses others (#799)", async () => {
  const client = await connect();
  const settings = async (name: string, args: object) => decodeLink(text(await client.callTool({ name, arguments: { ...args } }))).settings;
  assert.deepEqual(await settings("scribe_create_video", { text: "abc", style: "lesson" }), { penMotion: "living", ...STYLES.lesson });
  // what is given next to it wins
  assert.deepEqual(await settings("scribe_create_video", { text: "abc", style: "invitation", light: "sunset", solidColor: "#ff0066", fps: 24 }), {
    ...STYLES.invitation, penMotion: "living", light: "sunset", colorMode: "solid", solidColor: "#ff0066", inkFinish: "ink", fps: 24,
  });
  // a drawing keeps the colours of its paths
  const { colorMode, solidColor, ...drawn } = STYLES.morning;
  assert.deepEqual([colorMode, solidColor], ["solid", "#1d3fbf"]);
  assert.deepEqual(
    await settings("scribe_create_drawing", { paths: [{ d: "M0 0 L40 20", color: "red" }], style: "morning", pattern: "grid" }),
    { penMotion: "living", ...drawn, pattern: "grid" },
  );
  const wrong = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", style: "neon" } });
  assert.equal(wrong.isError, true);
  const { tools } = await client.listTools();
  for (const name of ["scribe_create_video", "scribe_create_drawing", "scribe_paint_image"]) {
    const style = tools.find((tool) => tool.name === name)?.inputSchema.properties?.style as { enum?: string[] } | undefined;
    assert.deepEqual(style?.enum, STYLE_NAMES, name);
  }
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /night, invitation, notebook have a part that needs a Premium plan/);
});

test("scribe_limits mentions segments, patterns, camera and the link size", async () => {
  const client = await connect();
  const limits = text(await client.callTool({ name: "scribe_limits", arguments: {} }));
  assert.match(limits, /Passages:/);
  assert.match(limits, /Board: pattern dots/);
  assert.match(limits, /cameraZoom/);
  assert.match(limits, /cameraTilt/);
  assert.match(limits, /cameraRotation/);
  assert.match(limits, /400000 encoded characters/);
});

test("scribe_create_video carries 2160p and 60 fps in the link and says they need Premium", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "scribe_create_video",
    arguments: { text: "hi", resolution: "2160p", fps: 60 },
  });
  assert.notEqual(result.isError, true);
  const url = text(result).match(/https:\/\/example\.test\/scribe#r=[A-Za-z0-9_-]+/)?.[0] ?? "";
  const payload = JSON.parse(inflateRawSync(Buffer.from(new URL(url).hash.replace(/^#r=/, ""), "base64url")).toString("utf8"));
  assert.equal(payload.settings.resolution, "2160p");
  assert.equal(payload.settings.fps, 60);
  assert.match(text(result), /Premium/);
  assert.match(text(result), /2160p \(4K\) and 60 fps/);
});

test("scribe_create_video rejects a resolution or frame rate the studio does not have", async () => {
  const client = await connect();
  for (const bad of [{ resolution: "4k" }, { fps: 50 }]) {
    const result = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", ...bad } });
    assert.equal(result.isError, true);
  }
});

test("scribe_limits and the tool schema state which output needs Premium", async () => {
  const client = await connect();
  const limits = text(await client.callTool({ name: "scribe_limits", arguments: {} }));
  assert.match(limits, /720p or 1080p, 24 or 30 fps/);
  assert.match(limits, /2160p and 60 fps need a Premium plan; on other plans the studio exports at 1080p and 30 fps instead/);
  const { tools } = await client.listTools();
  const schema = JSON.stringify(tools.find((t) => t.name === "scribe_create_video")?.inputSchema);
  assert.match(schema, /2160p/);
  assert.match(schema, /needs a Premium plan/);
});

test("every Scribe tool takes a board colour and refuses anything else (#693)", async () => {
  const client = await connect();
  const video = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", background: "#24483a" } });
  assert.deepEqual(decodeLink(text(video)).settings, { penMotion: "living", background: "dark", boardColor: "#24483a" });
  const drawing = await client.callTool({
    name: "scribe_create_drawing",
    arguments: { paths: [{ d: "M0 0 L 10 10" }], background: "#ffd84d" },
  });
  assert.deepEqual(decodeLink(text(drawing)).settings, { penMotion: "living", background: "paper", boardColor: "#ffd84d" });
  const bad = await client.callTool({ name: "scribe_create_video", arguments: { text: "x", background: "sepia" } });
  assert.equal(bad.isError, true);
  assert.match(text(await client.callTool({ name: "scribe_limits", arguments: {} })), /Any other colour .* needs a Premium plan/);
});
