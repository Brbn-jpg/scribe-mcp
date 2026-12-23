/* Where an exported video goes. The path can come from an agent, so it is
   checked before anything is rendered, and no file is ever replaced. */
import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, normalize } from "node:path";
import { ExportError } from "./export-error.ts";
import type { RenderFormat } from "./render-protocol.ts";

export interface ExportTarget {
  dir: string;
  /** The exact name asked for, or null to use the studio's download name. */
  file: string | null;
}

export const extensionFor = (format: RenderFormat): string => (format === "webm-alpha" ? "webm" : format);

/** TODRAWN_EXPORT_DIR, or a Todrawn folder where the system keeps videos. */
export function defaultExportDir(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  home: string = homedir(),
): string {
  const set = env.TODRAWN_EXPORT_DIR?.trim();
  if (set) {
    if (!isAbsolute(set)) throw new ExportError(`TODRAWN_EXPORT_DIR must be an absolute path, got "${set}".`);
    return normalize(set);
  }
  return join(home, platform === "darwin" ? "Movies" : "Videos", "Todrawn");
}

const isDirectory = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** Reads `outputPath`: nothing, an existing folder, or a full file name with the format's extension. */
export function parseTarget(outputPath: string | undefined, format: RenderFormat, defaultDir: string, home: string = homedir()): ExportTarget {
  if (outputPath === undefined) return { dir: defaultDir, file: null };
  const expanded = outputPath === "~" || /^~[\\/]/.test(outputPath) ? join(home, outputPath.slice(1)) : outputPath;
  if (expanded.includes("\0") || !isAbsolute(expanded)) {
    throw new ExportError(`outputPath must be an absolute path to a folder or a file, got "${outputPath}".`);
  }
  const path = normalize(expanded);
  if (isDirectory(path)) return { dir: path, file: null };
  const extension = `.${extensionFor(format)}`;
  if (extname(path).toLowerCase() !== extension) {
    throw new ExportError(`outputPath must be an existing folder or end in ${extension} for format "${format}", got "${outputPath}".`);
  }
  return { dir: dirname(path), file: basename(path) };
}

/** Fails now, not after minutes of rendering, when the file could not be written there. */
export function prepareTarget(target: ExportTarget, defaultDir: string): void {
  if (target.dir === defaultDir) {
    try {
      mkdirSync(target.dir, { recursive: true });
    } catch (error) {
      throw new ExportError(`Could not create the folder ${target.dir}: ${(error as Error).message}. Pass outputPath.`);
    }
  }
  if (!isDirectory(target.dir)) throw new ExportError(`The folder ${target.dir} does not exist. Create it or pass another outputPath.`);
  try {
    accessSync(target.dir, constants.W_OK);
  } catch {
    throw new ExportError(`The folder ${target.dir} is not writable. Pass another outputPath.`);
  }
  if (target.file && existsSync(join(target.dir, target.file))) {
    throw new ExportError(`${join(target.dir, target.file)} already exists and is never replaced. Pass another name.`);
  }
}

/** Writes a new file and returns its path; a taken name gets "-2", "-3" and so on. */
export function writeNewFile(target: ExportTarget, defaultName: string, bytes: Uint8Array): string {
  const name = target.file ?? basename(defaultName);
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let n = 1; ; n++) {
    const path = join(target.dir, n === 1 ? name : `${stem}-${n}${extension}`);
    let fd: number;
    try {
      // wx: created by this call or not at all, and never through a link that is already there
      fd = openSync(path, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && n < 1000) continue;
      throw error;
    }
    try {
      writeFileSync(fd, bytes);
      closeSync(fd);
      return path;
    } catch (error) {
      // a half-written file, say on a full disk; it is ours, so it can go
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
      rmSync(path, { force: true });
      throw error;
    }
  }
}
