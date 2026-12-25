/* One export from request to file, in the studio's order: read the quota,
   render, meter with an Idempotency-Key, and only then hand the file over.

   A render can outlast an MCP client's patience for one tool call, so the
   work runs as a job: a call waits for a while, reports how far it is, and
   the same call made again picks the job up. */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { AuthManager } from "./auth.ts";
import { installedBrowsers, NO_BROWSER_MESSAGE, type Browser } from "./browser.ts";
import { PREMIUM_FRAME_RATES, PREMIUM_RESOLUTIONS } from "./constants.ts";
import { ExportError } from "./export-error.ts";
import { defaultExportDir, parseTarget, prepareTarget, writeNewFile, type ExportTarget } from "./export-file.ts";
import type { RenderRequest, RenderResult } from "./render-protocol.ts";
import { renderVideo, type Rendered, type RenderVideo } from "./render-video.ts";
import { TodrawnApiError } from "./todrawn-api.ts";

export interface Quota {
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string | null;
  unlimited: boolean;
}

export interface ExportRequest extends Omit<RenderRequest, "quota"> {
  outputPath?: string;
}

export interface SavedExport {
  path: string;
  result: RenderResult;
  /** Exports left today, or null without a limit. */
  remaining: number | null;
  resetsAt: string | null;
  premium: boolean;
  /** The same export was made earlier in this session, so nothing was rendered or counted now. */
  repeated: boolean;
}

export type ExportStatus = { state: "running"; done: number; total: number } | { state: "saved"; saved: SavedExport };

export interface WaitOptions {
  /** How long to wait before answering "still running". */
  waitMs: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface ExporterDeps {
  auth: AuthManager;
  pricingUrl: string;
  render?: RenderVideo;
  browsers?: () => Promise<Browser[]>;
  exportDir?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

interface Job {
  requestKey: string;
  key: string;
  done: number;
  total: number;
  rendering: boolean;
  controller: AbortController;
  waiters: number;
  outcome: Promise<SavedExport>;
}

/** A finished render whose file was not handed over yet: counting or saving it failed for now. */
interface Unsaved {
  key: string;
  rendered: Rendered;
}

const METER_RETRY_MS = [1000, 4000];
const REQUEST_AGAIN = "It is kept while this server runs: call again with the same arguments to save it without rendering it again.";

export class Exporter {
  private readonly auth: AuthManager;
  private readonly pricingUrl: string;
  private readonly render: RenderVideo;
  private readonly browsers: () => Promise<Browser[]>;
  private readonly exportDir: () => string;
  private readonly sleep: (ms: number) => Promise<void>;
  private active: Job | null = null;
  private unsaved: Unsaved | null = null;
  private failure: { requestKey: string; error: unknown } | null = null;
  /** One key per distinct export, so the server counts a repeat once, as it does for the studio. */
  private readonly idempotencyKeys = new Map<string, string>();
  private readonly finished = new Map<string, { saved: SavedExport; size: number; mtimeMs: number }>();

  constructor(deps: ExporterDeps) {
    this.auth = deps.auth;
    this.pricingUrl = deps.pricingUrl;
    this.render = deps.render ?? renderVideo;
    this.browsers = deps.browsers ?? installedBrowsers;
    this.exportDir = deps.exportDir ?? defaultExportDir;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  quota(): Promise<Quota> {
    return this.auth.call<Quota>("GET", "/api/mcp/scribe/quota");
  }

  /** The running export as a percentage, or null. */
  get running(): number | null {
    return this.active && percent(this.active);
  }

  /** Stops a render in progress; one that is already being counted finishes. */
  cancel(): void {
    if (this.active?.rendering) this.active.controller.abort();
  }

  async export(request: ExportRequest, wait: WaitOptions): Promise<ExportStatus> {
    const { outputPath, ...render } = request;
    const defaultDir = this.exportDir();
    const target = parseTarget(outputPath, request.format, defaultDir);
    const requestKey = createHash("sha256").update(JSON.stringify(render, Object.keys(render).sort())).digest("hex");
    if (this.active?.requestKey === requestKey) return this.waitFor(this.active, wait);
    if (this.failure?.requestKey === requestKey) {
      // it failed after the last call had answered "still running": say so once
      const { error } = this.failure;
      this.failure = null;
      throw error;
    }

    const quota = await this.quota();
    if (!quota.unlimited) this.refusePremiumValues(render);
    // the plan is part of the identity: after an upgrade the same call makes a clip without the card
    const key = `${requestKey}:${quota.unlimited ? "premium" : "free"}`;
    const earlier = this.repeat(key, target, defaultDir);
    if (earlier) return { state: "saved", saved: earlier };
    const kept = this.unsaved?.key === key;
    if (!kept && !quota.unlimited && !(Number(quota.remaining) > 0)) {
      throw new ExportError(`${this.limitReached(quota.resetsAt)} Nothing was rendered.`);
    }
    const browsers = kept ? [] : await this.browsers();
    if (!kept && browsers.length === 0) throw new ExportError(NO_BROWSER_MESSAGE);

    // no await from here to start(): two calls at once must not start two renders
    if (this.active) {
      if (this.active.requestKey === requestKey) return this.waitFor(this.active, wait);
      throw new ExportError(`Another export is still rendering (${percent(this.active)}%). One runs at a time: wait for it, then call again.`);
    }
    prepareTarget(target, defaultDir);
    return this.waitFor(this.start(requestKey, key, render, quota, target, browsers), wait);
  }

  private start(requestKey: string, key: string, render: Omit<RenderRequest, "quota">, quota: Quota, target: ExportTarget, browsers: Browser[]): Job {
    const job: Job = { requestKey, key, done: 0, total: 0, rendering: true, controller: new AbortController(), waiters: 0, outcome: undefined! };
    this.active = job;
    this.failure = null;
    job.outcome = this.run(job, { ...render, quota }, target, browsers);
    job.outcome.then(
      () => undefined,
      (error) => {
        if (job.waiters === 0) this.failure = { requestKey, error };
      },
    );
    return job;
  }

  private async run(job: Job, request: RenderRequest, target: ExportTarget, browsers: Browser[]): Promise<SavedExport> {
    try {
      let rendered = this.unsaved?.key === job.key ? this.unsaved.rendered : null;
      if (!rendered) {
        this.unsaved = null;
        rendered = await this.render(request, {
          browsers,
          signal: job.controller.signal,
          onProgress: (done, total) => Object.assign(job, { done, total }),
        });
        this.unsaved = { key: job.key, rendered };
      }
      job.rendering = false;
      const counted = await this.meter(job.key, request, rendered.result);
      let path: string;
      try {
        path = writeNewFile(target, rendered.result.fileName, rendered.bytes);
      } catch (error) {
        throw new ExportError(`The video could not be saved in ${target.dir}: ${(error as Error).message}. ${REQUEST_AGAIN} The export is counted once.`);
      }
      this.unsaved = null;
      const saved: SavedExport = {
        path,
        result: rendered.result,
        remaining: counted.remaining,
        resetsAt: counted.resetsAt,
        premium: (request.quota as Quota).unlimited,
        repeated: false,
      };
      const { size, mtimeMs } = statSync(path);
      this.finished.set(job.key, { saved, size, mtimeMs });
      return saved;
    } finally {
      this.active = null;
    }
  }

  private async waitFor(job: Job, { waitMs, onProgress, signal }: WaitOptions): Promise<ExportStatus> {
    const cancel = () => job.rendering && job.controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const ticker = onProgress && setInterval(() => job.total > 0 && onProgress(job.done, job.total), 1000);
    let timer: NodeJS.Timeout | undefined;
    job.waiters++;
    try {
      const saved = await Promise.race([
        job.outcome,
        new Promise<null>((resolve) => {
          timer = setTimeout(resolve, waitMs, null);
        }),
      ]);
      return saved ? { state: "saved", saved } : { state: "running", done: job.done, total: job.total };
    } finally {
      job.waiters--;
      clearTimeout(timer);
      clearInterval(ticker);
      signal?.removeEventListener("abort", cancel);
    }
  }

  /** Counts the export. The server decides; a refusal drops the render, a passing failure keeps it. */
  private async meter(key: string, request: RenderRequest, result: RenderResult): Promise<{ remaining: number | null; resetsAt: string | null }> {
    let idempotencyKey = this.idempotencyKeys.get(key);
    if (!idempotencyKey) this.idempotencyKeys.set(key, (idempotencyKey = randomUUID()));
    const body = {
      format: request.format,
      durationMs: Math.round((result.frames / result.fps) * 1000),
      ...(result.quality ?? {}),
      ...(result.customBoard ? { customBoard: true } : {}),
      ...(result.premiumLook ? { premiumLook: true } : {}),
    };
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.auth.call("POST", "/api/mcp/scribe/generations", body, { "Idempotency-Key": idempotencyKey });
      } catch (error) {
        if (!(error instanceof TodrawnApiError)) throw error;
        if (error.status === 402) {
          this.unsaved = null;
          if (error.code === "SCRIBE_PREMIUM_QUALITY") throw new ExportError(`${error.message} ${this.useFreeValues()} The file was not saved and no export was counted.`);
          throw new ExportError(`${error.message} The limit was reached while this one rendered, so it was not saved.`);
        }
        const passing = error.status === 0 || error.status === 409 || error.status === 429 || error.status >= 500;
        const pause = passing ? METER_RETRY_MS[attempt] : undefined;
        if (pause === undefined) throw new ExportError(`The video is rendered but could not be counted, so it is not saved yet. ${error.message} ${REQUEST_AGAIN}`);
        await this.sleep(pause);
      }
    }
  }

  /** The file this session already made for the same export, copied when it is wanted elsewhere. */
  private repeat(key: string, target: ExportTarget, defaultDir: string): SavedExport | null {
    const made = this.finished.get(key);
    if (!made) return null;
    const { saved } = made;
    const now = statSync(saved.path, { throwIfNoEntry: false });
    if (!now || now.size !== made.size || now.mtimeMs !== made.mtimeMs) return null; // moved, deleted or edited: render it again under the same key
    const name = basename(saved.path);
    if (target.dir === dirname(saved.path) && (target.file === null || target.file === name)) return { ...saved, repeated: true };
    prepareTarget(target, defaultDir);
    return { ...saved, path: writeNewFile(target, name, readFileSync(saved.path)), repeated: true };
  }

  /** The server refuses these for FREE after the render; asking its quota first saves the person the wait. */
  private refusePremiumValues(request: Omit<RenderRequest, "quota">): void {
    const premium =
      request.format === "webm-alpha" ||
      (request.format !== "gif" &&
        ((PREMIUM_RESOLUTIONS as readonly unknown[]).includes(request.resolution) || (PREMIUM_FRAME_RATES as readonly unknown[]).includes(request.fps)));
    if (premium) throw new ExportError(`4K (2160p), 60 fps and transparent-background exports are part of Premium, and this account is on the Free plan. ${this.useFreeValues()} Nothing was rendered.`);
  }

  private useFreeValues(): string {
    return `Call again with format "mp4", resolution "1080p" and fps 30, or upgrade at ${this.pricingUrl}.`;
  }

  private limitReached(resetsAt: string | null): string {
    return `The Free plan's exports for today are used up${resetsAt ? `; the next ones come at ${utc(resetsAt)}` : ""}. Premium has no limit: ${this.pricingUrl}.`;
  }
}

const percent = (job: Pick<Job, "done" | "total">): number => (job.total > 0 ? Math.floor((job.done / job.total) * 100) : 0);

export const utc = (iso: string): string => `${iso.slice(0, 16).replace("T", " ")} UTC`;

