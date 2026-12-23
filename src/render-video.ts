/* Renders one export in a local browser. The page is the studio's own export
   code, bundled into this package (dist/render); it is served from memory and
   every other request is refused, so the project never leaves the machine. */
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser as LaunchedBrowser, Page } from "playwright-core";
import { NO_BROWSER_MESSAGE, playwright, type Browser } from "./browser.ts";
import { ExportError } from "./export-error.ts";
import type { RenderAnswer, RenderRequest, RenderResult, ScribeRender } from "./render-protocol.ts";

export const RENDER_DIR = fileURLToPath(new URL("./render/", import.meta.url));

/** Never resolves: `.invalid` is reserved. https makes the page a secure context, which WebCodecs needs. */
const ORIGIN = "https://scribe-render.invalid";
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
const PIECE_BYTES = 3 * 1024 * 1024;
const POLL_MS = 500;
/** A long render once stopped without an error, so no new frame for this long counts as a failure. */
const STALL_MS = 120_000;

export interface Rendered {
  bytes: Uint8Array;
  result: RenderResult;
}

export interface RenderOptions {
  browsers: Browser[];
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
  /** Tests point these at a fake page or a shorter patience. */
  renderDir?: string;
  stallMs?: number;
}

export type RenderVideo = (request: RenderRequest, options: RenderOptions) => Promise<Rendered>;

/** The page's files by URL path, or null when this copy of the package was built without them. */
export function renderPageFiles(dir: string = RENDER_DIR): Map<string, { type: string; body: Buffer }> | null {
  const files = new Map<string, { type: string; body: Buffer }>();
  try {
    for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      const type = TYPES[extname(name)];
      if (type) files.set(`/${name.replaceAll("\\", "/")}`, { type, body: readFileSync(join(dir, name)) });
    }
  } catch {
    return null;
  }
  return files.has("/index.html") ? files : null;
}

async function launch(browsers: Browser[]): Promise<LaunchedBrowser> {
  if (browsers.length === 0) throw new ExportError(NO_BROWSER_MESSAGE);
  const { chromium } = await playwright();
  const problems: string[] = [];
  for (const { name, path } of browsers) {
    try {
      return await chromium.launch({
        executablePath: path,
        // Linux often has no user namespaces for the sandbox (containers, Ubuntu 24.04)
        chromiumSandbox: process.platform !== "linux",
        // Playwright's own handlers would swallow the signal and keep this server alive; index.ts exits, and that closes the browser
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu"] : [],
      });
    } catch (error) {
      problems.push(`${name} (${path}): ${(error as Error).message.split("\n")[0]}`);
    }
  }
  throw new ExportError(`No browser on this machine could be started.\n${problems.join("\n")}\n\nscribe_install_browser downloads one that works next to them.`);
}

type PageWindow = { scribeRender: ScribeRender };

/** Rejects when frames stop coming; otherwise reports them until `done` settles. */
async function watch(page: Page, done: Promise<unknown>, { onProgress, stallMs = STALL_MS }: RenderOptions): Promise<never> {
  let settled = false;
  void done.then(
    () => (settled = true),
    () => (settled = true),
  );
  let last = -1;
  let movedAt = Date.now();
  while (!settled) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (settled) break;
    // a page too busy to answer is not progress either, so the clock below decides
    const progress = await Promise.race([
      page.evaluate(() => (window as unknown as PageWindow).scribeRender.progress).catch(() => null),
      new Promise<null>((resolve) => setTimeout(resolve, stallMs, null).unref()),
    ]);
    if (progress && progress.done !== last) {
      last = progress.done;
      movedAt = Date.now();
      if (progress.total > 0) onProgress(progress.done, progress.total);
    } else if (Date.now() - movedAt > stallMs) {
      throw new ExportError(`The render stopped at frame ${Math.max(last, 0)} and was given up. No export was counted; try again.`);
    }
  }
  return new Promise<never>(() => undefined);
}

export const renderVideo: RenderVideo = async (request, options) => {
  const { signal } = options;
  const files = renderPageFiles(options.renderDir);
  if (!files) {
    throw new ExportError("This copy of the server has no render page, so it cannot export. Use the published package: npx -y @todrawn/scribe-mcp@latest");
  }
  signal.throwIfAborted();
  const browser = await launch(options.browsers);
  const close = () => void browser.close().catch(() => undefined);
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const file = url.origin === ORIGIN ? files.get(url.pathname) : undefined;
      return file ? route.fulfill({ contentType: file.type, body: file.body }) : route.abort();
    });
    const page = await context.newPage();
    const broken = new Promise<never>((_, reject) => {
      page.on("crash", () => reject(new ExportError("The browser ran out of memory or crashed while rendering. Try a lower resolution or a shorter text.")));
      browser.on("disconnected", () => reject(new ExportError("The browser closed before the video was finished.")));
    });
    broken.catch(() => undefined);
    await page.goto(`${ORIGIN}/index.html`);
    const answering = page.evaluate((r) => (window as unknown as PageWindow).scribeRender.render(r), request) as Promise<RenderAnswer>;
    const answer = await Promise.race([answering, watch(page, answering, options), broken]);
    if (!answer.ok) throw new ExportError(answer.message);
    const { result } = answer;
    const pieces: Buffer[] = [];
    for (let offset = 0; offset < result.bytes; offset += PIECE_BYTES) {
      const piece = page.evaluate(([from, length]) => (window as unknown as PageWindow).scribeRender.read(from!, length!), [offset, PIECE_BYTES]);
      pieces.push(Buffer.from(await Promise.race([piece, broken]), "base64"));
    }
    const bytes = Buffer.concat(pieces);
    if (bytes.length !== result.bytes || bytes.length === 0) throw new ExportError("The finished video could not be read from the browser. No export was counted; try again.");
    return { bytes, result };
  } catch (error) {
    if (signal.aborted) throw new ExportError("The export was cancelled. No export was counted.");
    if (error instanceof ExportError) throw error;
    const reason = (error as Error).message.split("\n")[0]!.replace(/^page\.evaluate: /, "");
    throw new ExportError(
      `The render failed: ${reason} No export was counted.${request.view === "3d" && request.format !== "gif" ? ' Calling again with view "2d" avoids the 3D pen.' : ""}`,
    );
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close().catch(() => undefined);
  }
};
