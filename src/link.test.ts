import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { MAX_INPUT_BYTES, MAX_LINES, MAX_SEGMENTS, PREMIUM_FINISHES, PREMIUM_SCENES, PREMIUM_SHOTS, PREMIUM_STYLES, STYLE_NAMES, STYLES } from "./constants.ts";
import { buildRecipeLink, LinkError, type LinkSettings, resolveLanguage, withStyle } from "./link.ts";

function decode(url: string): unknown {
  const payload = new URL(url).hash.replace(/^#r=/, "");
  return JSON.parse(inflateRawSync(Buffer.from(payload, "base64url")).toString("utf8"));
}

test("builds a /scribe link carrying the project", () => {
  const link = buildRecipeLink({ text: "const a = 1;\r\nconst b = 2;", language: "typescript", aspect: "portrait", settings: { background: "paper" } });
  assert.match(link.url, /^https:\/\/todrawn\.com\/scribe#r=[A-Za-z0-9_-]+$/);
  assert.equal(link.language, "ts");
  assert.equal(link.lines, 2);
  assert.deepEqual(decode(link.url), {
    v: 1,
    text: "const a = 1;\nconst b = 2;",
    language: "ts",
    aspect: "portrait",
    settings: { penMotion: "living", background: "paper" },
  });
});

test("omits empty optional fields and honours locale and base URL", () => {
  const link = buildRecipeLink({ text: "hi", locale: "pt-BR", baseUrl: "http://localhost:3000/" });
  assert.ok(link.url.startsWith("http://localhost:3000/pt-br/scribe#r="));
  assert.deepEqual(decode(link.url), { v: 1, text: "hi", language: "plain", settings: { penMotion: "living" } });
});

test("maps language aliases and rejects unknown ones", () => {
  assert.equal(resolveLanguage("Python"), "py");
  assert.equal(resolveLanguage("c++"), "clike");
  assert.equal(resolveLanguage(undefined), "plain");
  assert.throws(() => resolveLanguage("cobol"), LinkError);
});

test("rejects empty, oversized and too-long input with readable errors", () => {
  assert.throws(() => buildRecipeLink({ text: "  \n " }), /empty/);
  assert.throws(() => buildRecipeLink({ text: "a".repeat(MAX_INPUT_BYTES + 1) }), /bytes/);
  assert.throws(() => buildRecipeLink({ text: "x\n".repeat(MAX_LINES) }), /lines/);
});

test("rejects text that does not fit in a link", () => {
  // random bytes do not compress, so this overflows the encoded cap long before 1 MiB
  const noise = randomBytes(330_000).toString("base64").replace(/.{200}/g, "$&\n");
  assert.throws(() => buildRecipeLink({ text: noise }), /too large for a link/);
});

test("rejects text whose JSON form exceeds the studio's inflate cap (#470)", () => {
  // every quote is escaped, so the JSON is ~2x the raw bytes: under the 1 MiB
  // text cap but over the decoder's MAX_INPUT_BYTES + 64 KiB
  const text = '"'.repeat(MAX_INPUT_BYTES - 10);
  assert.throws(() => buildRecipeLink({ text }), LinkError);
});

test("carries segments selected by match, with CRLF and an emoji before the passage", () => {
  // the CRLF is normalised to LF and the emoji is two UTF-16 units, so the
  // offsets must be computed on the normalised text, not the agent's input
  const text = "intro \u{1F600}\r\nconst a = 1;\r\nconst b = 2;\r\nconst a = 3;";
  const normalized = text.replace(/\r\n/g, "\n");
  const link = buildRecipeLink({
    text,
    segments: [
      { match: "const a", occurrence: 2, speed: 0.5, pen: "marker" },
      { match: "const b = 2;\r\nconst a", zoom: 1.5, pauseAfter: 1 },
    ],
  });
  assert.equal(link.segments, 2);
  const payload = decode(link.url) as { text: string; segments: { start: number; end: number }[] };
  assert.equal(payload.text, normalized);
  const second = normalized.lastIndexOf("const a");
  assert.deepEqual(payload.segments[0], { start: second, end: second + 7, speed: 0.5, pen: "marker" });
  const first = normalized.indexOf("const b");
  assert.deepEqual(payload.segments[1], { start: first, end: second + 7, pauseAfter: 1, zoom: 1.5 });
  assert.equal(payload.text.slice(first, second + 7), "const b = 2;\nconst a");
});

test("carries segments selected by line", () => {
  const link = buildRecipeLink({
    text: "one\r\ntwo\r\nthree\r\n",
    segments: [{ fromLine: 2, size: 1.5 }, { fromLine: 1, toLine: 3, speed: 2 }],
  });
  const payload = decode(link.url) as { segments: unknown[] };
  assert.deepEqual(payload.segments, [
    { start: 4, end: 7, size: 1.5 },
    { start: 0, end: 13, speed: 2 },
  ]);
});

test("carries the page and the clip limit, and refuses margins that leave no room", () => {
  const settings = { textScaleMultiplier: 0.5, marginTop: 40, marginLeft: 10, clipLimitSeconds: 600 } as const;
  assert.deepEqual((decode(buildRecipeLink({ text: "hi", settings }).url) as { settings: unknown }).settings, { penMotion: "living", ...settings });
  assert.throws(
    () => buildRecipeLink({ text: "hi", settings: { marginLeft: 40, marginRight: 36 } }),
    /marginLeft and marginRight add up to 76 percent; together they can take at most 75/,
  );
  assert.doesNotThrow(() => buildRecipeLink({ text: "hi", settings: { marginLeft: 40, marginRight: 35 } }));
});

test("carries text styles beside the segments, for the same passages", () => {
  const link = buildRecipeLink({
    text: "one two three",
    segments: [{ match: "two", bold: true, underline: true }, { match: "three", strike: true, size: 1.5, italic: false }, { fromLine: 1, italic: true }],
  });
  assert.equal(link.segments, 3);
  const payload = decode(link.url) as { segments: unknown[]; styles: unknown[] };
  assert.deepEqual(payload.segments, [{ start: 8, end: 13, size: 1.5 }]);
  assert.deepEqual(payload.styles, [
    { start: 4, end: 7, bold: true, underline: true },
    { start: 8, end: 13, strike: true },
    { start: 0, end: 13, italic: true },
  ]);
  // a style alone needs no segment, and a passage that turns everything off changes nothing
  assert.deepEqual(decode(buildRecipeLink({ text: "hi", segments: [{ match: "hi", bold: true }] }).url), {
    v: 1, text: "hi", language: "plain", styles: [{ start: 0, end: 2, bold: true }], settings: { penMotion: "living" },
  });
  assert.throws(() => buildRecipeLink({ text: "hi", segments: [{ match: "hi", bold: false }] }), /Segment 1: give at least one of .*bold, italic, underline, strike/);
});

test("omits segments when none are given or the list is empty", () => {
  assert.deepEqual(decode(buildRecipeLink({ text: "hi", segments: [] }).url), { v: 1, text: "hi", language: "plain", settings: { penMotion: "living" } });
});

test("rejects bad segments with the segment number and a hint", () => {
  const text = "alpha\n\nbeta alpha";
  const bad = (segment: object, pattern: RegExp) =>
    assert.throws(() => buildRecipeLink({ text, segments: [{ match: "alpha", speed: 1.5 }, segment] }), (error) => {
      assert.ok(error instanceof LinkError);
      assert.match(error.message, /^Segment 2: /);
      assert.match(error.message, pattern);
      return true;
    });
  bad({ speed: 1.5 }, /exactly one selector/);
  bad({ match: "alpha", fromLine: 1, speed: 1.5 }, /exactly one selector/);
  bad({ match: "", speed: 1.5 }, /empty/);
  bad({ match: "gamma", speed: 1.5 }, /not found/);
  bad({ match: "alpha", occurrence: 3, speed: 1.5 }, /only 2 times/);
  bad({ fromLine: 4, speed: 1.5 }, /3 lines/);
  bad({ fromLine: 0, speed: 1.5 }, /3 lines/);
  bad({ fromLine: 3, toLine: 1, speed: 1.5 }, /before.*3 lines/);
  bad({ fromLine: 2, speed: 1.5 }, /empty/);
  bad({ match: "alpha" }, /at least one/);
  bad({ match: "alpha", speed: 3 }, /"speed".*0\.5 to 2/);
  bad({ match: "alpha", size: 0.1 }, /"size"/);
  bad({ match: "alpha", pauseAfter: 4 }, /"pauseAfter"/);
  bad({ match: "alpha", zoom: 3 }, /"zoom"/);
  bad({ match: "alpha", pen: "quill" }, /unknown pen/);
  assert.throws(
    () => buildRecipeLink({ text, segments: Array.from({ length: MAX_SEGMENTS + 1 }, () => ({ match: "alpha", speed: 1.5 })) }),
    /Too many segments/,
  );
});

test("carries the fountain pen, for the whole video and for one passage", () => {
  const link = buildRecipeLink({
    text: "alpha\nbeta",
    settings: { pen: "fountain" },
    segments: [{ match: "beta", pen: "fountain" }],
  });
  const payload = decode(link.url) as { settings: { pen: string }; segments: { pen: string }[] };
  assert.equal(payload.settings.pen, "fountain");
  assert.equal(payload.segments[0]?.pen, "fountain");
});

test("carries the chalk pen, for the whole video and for one passage", () => {
  const link = buildRecipeLink({
    text: "alpha\nbeta",
    settings: { background: "dark", pen: "chalk" },
    segments: [{ match: "beta", pen: "chalk" }],
  });
  const payload = decode(link.url) as { settings: { pen: string }; segments: { pen: string }[] };
  assert.equal(payload.settings.pen, "chalk");
  assert.equal(payload.segments[0]?.pen, "chalk");
});

test("carries the handwriting setting (#521)", () => {
  const link = buildRecipeLink({ text: "x² + y² = r²", settings: { hand: "print" } });
  const payload = decode(link.url) as { settings: { hand: string } };
  assert.equal(payload.settings.hand, "print");
  const serif = buildRecipeLink({ text: "Serif", settings: { hand: "serif" } });
  assert.equal((decode(serif.url) as { settings: { hand: string } }).settings.hand, "serif");
});

test("splits a board colour into the colour and the ink that reads on it (#693)", () => {
  const settings = (background: string) =>
    (decode(buildRecipeLink({ text: "a", settings: { background } }).url) as { settings: Record<string, unknown> }).settings;
  assert.deepEqual(settings("#24483A"), { penMotion: "living", background: "dark", boardColor: "#24483a" });
  assert.deepEqual(settings("#ffd84d"), { penMotion: "living", background: "paper", boardColor: "#ffd84d" });
  assert.deepEqual(settings("paper"), { penMotion: "living", background: "paper" });
  assert.throws(() => settings("sepia"), (error: unknown) => error instanceof LinkError && /#rrggbb/.test(error.message));
});

test("a style fills in the look, and a setting that was given wins over it (#799)", () => {
  assert.deepEqual(withStyle(undefined, { pen: "chalk", scene: undefined }), { pen: "chalk" });
  assert.deepEqual(withStyle("morning", {}), STYLES.morning);
  assert.deepEqual(withStyle("lesson", { pen: "brush", light: "sunset", hand: "print", scene: undefined }), {
    ...STYLES.lesson,
    pen: "brush",
    light: "sunset",
    hand: "print",
  });
  assert.equal(withStyle("whiteboard", { background: "#24483a" }).background, "#24483a");
});

test("a colour that was asked for is written in ink, over a style in gold too (#799)", () => {
  const ink = (style: "invitation" | "lesson" | "morning", settings: LinkSettings) => {
    const { colorMode, solidColor, inkFinish } = withStyle(style, settings);
    return [colorMode, solidColor, inkFinish];
  };
  assert.deepEqual(ink("invitation", {}), [undefined, undefined, "gold"]);
  assert.deepEqual(ink("invitation", { solidColor: "#ff0066" }), ["solid", "#ff0066", "ink"]);
  assert.deepEqual(ink("invitation", { colorMode: "syntax" }), ["syntax", undefined, "ink"]);
  assert.deepEqual(ink("lesson", { solidColor: "#ffd84d" }), ["solid", "#ffd84d", "ink"]);
  assert.deepEqual(ink("morning", { colorMode: "syntax" }), ["syntax", undefined, "ink"]);
  assert.deepEqual(ink("morning", { colorMode: "solid" }), ["solid", "#1d3fbf", "ink"]);
  assert.deepEqual(ink("morning", { solidColor: "#ff0066", inkFinish: "gold" }), ["solid", "#ff0066", "gold"]);
});

test("a style leaves a drawing its colours, and a painted photo also its pen (#799)", () => {
  const { colorMode, solidColor, ...drawn } = STYLES.night;
  const { pen, inkFinish, ...place } = drawn;
  assert.deepEqual(withStyle("night", {}, "drawing"), drawn);
  assert.deepEqual(withStyle("night", {}, "photo"), place);
  assert.equal(withStyle("night", { pen: "marker" }, "photo").pen, "marker");
  assert.deepEqual([colorMode, solidColor, pen, inkFinish], ["solid", "#1b2440", "fountain", "ink"]);
});

test("names the styles whose look a plan without Premium does not export whole (#799)", () => {
  const has = (list: readonly string[], value: string) => list.includes(value);
  const premium = STYLE_NAMES.filter((name) => {
    const look = STYLES[name];
    return has(PREMIUM_SCENES, look.scene) || has(PREMIUM_SHOTS, look.cameraShot) || has(PREMIUM_FINISHES, look.inkFinish);
  });
  assert.deepEqual(premium, [...PREMIUM_STYLES]);
});
