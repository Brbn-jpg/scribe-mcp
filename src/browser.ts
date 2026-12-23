/* The browser an export renders in: one already on this machine, or the one
   the person installs with an explicit step. Nothing here downloads anything
   unless installBrowser is called. */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { ExportError } from "./export-error.ts";

export interface Browser {
  name: string;
  path: string;
}

export const INSTALL_COMMAND = "npx -y @todrawn/scribe-mcp install-browser";

export const NO_BROWSER_MESSAGE = [
  "Exporting renders the video on this machine and needs Chrome, Edge or Chromium, and none was found.",
  "Ask the person to pick one:",
  "- install Google Chrome from https://www.google.com/chrome/, or",
  `- run \`${INSTALL_COMMAND}\` in a terminal, or let you call scribe_install_browser. Both download about 200 MB (Chrome for Testing) once, or`,
  "- set TODRAWN_BROWSER_PATH to a Chromium-based browser that is somewhere else.",
  "Then call scribe_export_video again with the same arguments.",
].join("\n");

interface Machine {
  env?: Record<string, string | undefined>;
  platform?: string;
  home?: string;
  exists?: (path: string) => boolean;
  /** Where the browser from installBrowser would be. */
  downloaded?: string;
}

/** Usable browsers, best first. Chrome and Edge come before Chromium because every build of theirs encodes H.264. */
export function findBrowsers(machine: Machine = {}): Browser[] {
  const { env = process.env, platform = process.platform, home = homedir(), exists = existsSync, downloaded } = machine;
  const set = env.TODRAWN_BROWSER_PATH?.trim();
  if (set) {
    if (!isAbsolute(set) || !exists(set)) throw new ExportError(`TODRAWN_BROWSER_PATH points at "${set}", which does not exist.`);
    return [{ name: "The browser in TODRAWN_BROWSER_PATH", path: set }];
  }
  const places: [name: string, paths: string[]][] = [];
  if (platform === "darwin") {
    const app = (name: string) => ["/Applications", join(home, "Applications")].map((dir) => join(dir, `${name}.app`, "Contents", "MacOS", name));
    places.push(["Google Chrome", app("Google Chrome")], ["Microsoft Edge", app("Microsoft Edge")]);
  } else if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    places.push(
      ["Google Chrome", roots.map((root) => join(root, "Google", "Chrome", "Application", "chrome.exe"))],
      ["Microsoft Edge", roots.map((root) => join(root, "Microsoft", "Edge", "Application", "msedge.exe"))],
    );
  } else {
    const onPath = (...names: string[]) => (env.PATH ?? "").split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => join(dir, name)));
    places.push(["Google Chrome", onPath("google-chrome", "google-chrome-stable")], ["Microsoft Edge", onPath("microsoft-edge", "microsoft-edge-stable")]);
  }
  if (downloaded) places.push(["Chrome for Testing", [downloaded]]);
  if (platform === "darwin") places.push(["Chromium", ["/Applications/Chromium.app/Contents/MacOS/Chromium"]]);
  else if (platform !== "win32") places.push(["Chromium", (env.PATH ?? "").split(delimiter).filter(Boolean).flatMap((dir) => [join(dir, "chromium"), join(dir, "chromium-browser")])]);
  return places.flatMap(([name, paths]) => {
    const path = paths.find(exists);
    return path ? [{ name, path }] : [];
  });
}

/** Loaded on demand: a session that only builds links never pays for it. */
export const playwright = () => import("playwright-core");

/** The browsers on this machine, the downloaded one included. */
export async function installedBrowsers(): Promise<Browser[]> {
  const { chromium } = await playwright();
  return findBrowsers({ downloaded: chromium.executablePath() });
}

/** Downloads Chrome for Testing with playwright-core's own installer; `log` gets its output. Only ever run on request. */
export async function installBrowser(log: (chunk: string) => void): Promise<Browser> {
  const { chromium } = await playwright();
  const path = chromium.executablePath();
  if (!existsSync(path)) {
    const cli = join(dirname(createRequire(import.meta.url).resolve("playwright-core/package.json")), "cli.js");
    let tail = "";
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, [cli, "install", "--no-shell", "chromium"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      const onData = (chunk: Buffer) => {
        tail = (tail + chunk.toString("utf8")).slice(-600);
        log(chunk.toString("utf8"));
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", reject);
      child.on("close", resolve);
    });
    if (code !== 0 || !existsSync(path)) throw new ExportError(`The browser could not be installed (exit code ${code}). ${tail.trim()}`);
  }
  return { name: "Chrome for Testing", path };
}
