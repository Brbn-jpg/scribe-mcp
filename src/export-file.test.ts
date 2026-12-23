import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ExportError } from "./export-error.ts";
import { defaultExportDir, parseTarget, prepareTarget, writeNewFile } from "./export-file.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "scribe-file-"));

test("the default folder is where the system keeps videos, or TODRAWN_EXPORT_DIR", () => {
  assert.equal(defaultExportDir({}, "darwin", "/Users/a"), "/Users/a/Movies/Todrawn");
  assert.equal(defaultExportDir({}, "linux", "/home/a"), "/home/a/Videos/Todrawn");
  assert.equal(defaultExportDir({ TODRAWN_EXPORT_DIR: "/srv/videos/" }, "linux", "/home/a"), "/srv/videos/");
  assert.throws(() => defaultExportDir({ TODRAWN_EXPORT_DIR: "videos" }, "linux", "/home/a"), /absolute path/);
});

test("outputPath is a folder, or a new file with the format's extension", () => {
  const dir = scratch();
  assert.deepEqual(parseTarget(undefined, "mp4", "/default"), { dir: "/default", file: null });
  assert.deepEqual(parseTarget(dir, "mp4", "/default"), { dir, file: null });
  assert.deepEqual(parseTarget(join(dir, "clip.MP4"), "mp4", "/default"), { dir, file: "clip.MP4" });
  assert.deepEqual(parseTarget(join(dir, "clip.webm"), "webm-alpha", "/default"), { dir, file: "clip.webm" });
  assert.deepEqual(parseTarget("~/clip.gif", "gif", "/default", dir), { dir, file: "clip.gif" });
  assert.deepEqual(parseTarget(join(dir, "a", "..", "clip.gif"), "gif", "/default"), { dir, file: "clip.gif" });
});

test("a path that is relative, has another extension or hides a NUL is refused", () => {
  for (const path of ["clip.mp4", "./clip.mp4", "../clip.mp4", "/tmp/a\0.mp4"]) {
    assert.throws(() => parseTarget(path, "mp4", "/default"), ExportError, path);
  }
  // an agent talked into it still cannot write a shell profile or a script
  for (const path of ["/tmp/.zshrc", "/tmp/run.sh", "/tmp/clip.gif", "/tmp/no-such-folder"]) {
    assert.throws(() => parseTarget(path, "mp4", "/default"), /end in \.mp4/, path);
  }
});

test("a target is checked before rendering", () => {
  const dir = scratch();
  prepareTarget({ dir: join(dir, "new", "Todrawn"), file: null }, join(dir, "new", "Todrawn"));
  assert.ok(existsSync(join(dir, "new", "Todrawn")), "only the default folder is created");
  assert.throws(() => prepareTarget({ dir: join(dir, "missing"), file: "a.mp4" }, "/default"), /does not exist/);
  writeFileSync(join(dir, "a.mp4"), "old");
  assert.throws(() => prepareTarget({ dir, file: "a.mp4" }, "/default"), /already exists and is never replaced/);
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    assert.throws(() => prepareTarget({ dir: locked, file: null }, "/default"), /not writable/);
  }
});

test("an existing file is never replaced, not even through a link", () => {
  const dir = scratch();
  writeFileSync(join(dir, "clip.mp4"), "old");
  const elsewhere = join(dir, "elsewhere");
  symlinkSync(elsewhere, join(dir, "clip-2.mp4"));
  const path = writeNewFile({ dir, file: null }, "clip.mp4", Buffer.from("new"));
  assert.equal(path, join(dir, "clip-3.mp4"));
  assert.equal(readFileSync(path, "utf8"), "new");
  assert.equal(readFileSync(join(dir, "clip.mp4"), "utf8"), "old");
  assert.equal(existsSync(elsewhere), false);
  // a name taken between the check and the write moves on too
  assert.equal(writeNewFile({ dir, file: "clip.mp4" }, "ignored.mp4", Buffer.from("new")), join(dir, "clip-4.mp4"));
  assert.equal(writeNewFile({ dir, file: null }, "../../outside.mp4", Buffer.from("x")), join(dir, "outside.mp4"));
  assert.equal(readdirSync(dir).length, 5);
});
