/* Export tools (#439): the finished video as a file, rendered on this machine
   and counted on the person's Todrawn account like an export in the studio. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { guarded, ok, signInSteps, type BoardToolsDeps, type ToolResult } from "./board-tools.ts";
import { INSTALL_COMMAND, installBrowser, installedBrowsers } from "./browser.ts";
import { FRAME_RATES, FREE_EXPORTS_PER_DAY, RESOLUTIONS } from "./constants.ts";
import { defaultExportDir } from "./export-file.ts";
import { Exporter, utc, type ExporterDeps, type Quota, type SavedExport } from "./exporter.ts";
import type { Projects } from "./projects.ts";
import { TodrawnApiError } from "./todrawn-api.ts";

/** Shorter than the shortest common client timeout for one tool call (60 s). */
const WAIT_MS = 45_000;

export interface ExportToolsDeps extends Pick<ExporterDeps, "render" | "browsers" | "exportDir" | "sleep"> {
  waitMs?: number;
  install?: typeof installBrowser;
}

const literals = <const T extends readonly number[]>(values: T) =>
  z.union(values.map((v) => z.literal(v)) as unknown as [z.ZodLiteral<T[number]>, z.ZodLiteral<T[number]>, ...z.ZodLiteral<T[number]>[]]);

const exportShape = {
  project: z.string().min(1).optional().describe("Project id returned by scribe_create_video, scribe_create_drawing or scribe_paint_image. Ids last while this server runs."),
  link: z.string().min(1).optional().describe("A Scribe studio link (…/scribe#r=…), for a project from an earlier session. Use this or project, not both."),
  format: z
    .enum(["mp4", "gif", "webm", "webm-alpha"])
    .optional()
    .describe("mp4 (default); gif, a short loop without the pen model or the closing card (Free: 480 px, 12 fps, 10 s; Premium: 1080 px, 15 fps, 20 s; longer clips play faster to fit); webm; or webm-alpha, a WebM with a transparent background (Premium)."),
  resolution: z.enum(RESOLUTIONS).optional().describe("720p, 1080p or 2160p (Premium). Defaults to the project's own setting, else 1080p. A GIF ignores it."),
  fps: literals(FRAME_RATES).optional().describe("24, 30 or 60 (Premium). Defaults to the project's own setting, else 30. A GIF ignores it."),
  view: z.enum(["3d", "2d"]).optional().describe("3d (default) shows the pen writing on the board, 2d is a flat view of the ink. A GIF is always flat."),
  endCard: z.boolean().optional().describe('Premium only: true ends the video with the "Made with Todrawn Scribe" card. Free videos always end with it.'),
  outputPath: z
    .string()
    .min(1)
    .optional()
    .describe("Where to save it: an absolute path to an existing folder, or to a new file with the format's extension. Existing files are never replaced. Defaults to a Todrawn folder in the person's Movies or Videos folder."),
};

const quotaLine = (quota: Pick<Quota, "remaining" | "resetsAt"> & { unlimited: boolean }): string =>
  quota.unlimited
    ? "Premium plan, exports are not limited."
    : `Free plan, ${quota.remaining} of ${FREE_EXPORTS_PER_DAY} exports left today${quota.resetsAt ? ` (resets at ${utc(quota.resetsAt)})` : ""}.`;

function savedText({ path, result, remaining, resetsAt, premium, repeated }: SavedExport): string {
  const gif = result.quality === null;
  const seconds = `${(result.frames / result.fps).toFixed(1)} s${gif ? " with a short hold at the end of each loop" : ""}`;
  const size = result.bytes >= 1e6 ? `${(result.bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(result.bytes / 1000)} kB`;
  return [
    repeated ? "This export was already made, and no new one was counted. The file:" : "The video is saved:",
    path,
    "",
    `${result.width}x${result.height}, ${result.fps} fps, ${seconds}, ${size}, ${result.view === "3d" ? "3D pen view" : "flat view"}${result.endCard ? ', ends with the "Made with Todrawn Scribe" card' : ""}.`,
    ...(result.clamped ? ["The project asks for 2160p or 60 fps, which need Premium, so it was exported at the most the Free plan allows."] : []),
    ...(result.boardLowered ? ["The project has its own board color, which needs Premium, so it was exported on the free board with the same ink."] : []),
    ...(result.lookLowered ? ["The project asks for a 3D look that needs Premium, so it was filmed with the one every plan has. For the notebook that is the desk."] : []),
    ...(result.fellBackTo2d ? ["This browser has no WebGL, so the flat view was used instead of the 3D pen."] : []),
    ...(repeated ? [] : [`Counted as one export. ${quotaLine({ unlimited: premium, remaining, resetsAt })}`]),
  ].join("\n");
}

export function registerExportTools(server: McpServer, projects: Projects, account: BoardToolsDeps, deps: ExportToolsDeps = {}): Exporter {
  const { waitMs = WAIT_MS, install = installBrowser, browsers = installedBrowsers, exportDir = defaultExportDir } = deps;
  const exporter = new Exporter({ ...deps, browsers, exportDir, auth: account.auth, pricingUrl: `${account.api.config.appUrl}/pricing` });
  let installing: Promise<string> | null = null;

  /** Runs `use` signed in. Without a working sign-in it returns the steps to one instead of failing. */
  const signedIn = async (use: () => Promise<ToolResult>): Promise<ToolResult> => {
    if (account.auth.token()) {
      try {
        return await use();
      } catch (error) {
        // auth.call forgot a stored token that no longer works; one from TODRAWN_TOKEN stays and cannot be replaced here
        if (!(error instanceof TodrawnApiError) || error.status !== 401 || account.auth.token()) throw error;
      }
    }
    return ok(
      [
        "Exporting needs a Todrawn account (a free one is enough), and this agent is not connected to one yet.",
        await signInSteps(server, account),
        "Once they approve, call scribe_export_video again with the same arguments. Nothing was rendered or counted yet.",
      ].join("\n"),
    );
  };

  server.registerTool(
    "scribe_export_video",
    {
      title: "Export a Todrawn Scribe video to a file",
      description:
        "Makes the finished video of a Scribe project and returns the path of the file on this machine. " +
        "First build the project with scribe_create_video, scribe_create_drawing or scribe_paint_image, then pass the project id it returned. " +
        "The video is rendered here, in a local Chrome, Edge or Chromium, with the studio's own code; only the export itself is counted on the person's Todrawn account, by the studio's rules: " +
        `Free has ${FREE_EXPORTS_PER_DAY} exports per UTC day, up to 1080p at 30 fps, and ends videos with a card; Premium is unlimited and adds 2160p, 60 fps, transparent WebM and boards of any color. ` +
        "Every new export spends one, so export when the person wants the file, not to look at a draft. " +
        "Without a connected account it returns a sign-in link, and without a browser it says how to get one; nothing is ever downloaded unasked. " +
        "A long video takes minutes: when the answer says it is still rendering, call again with the same arguments.",
      inputSchema: exportShape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    ({ project, link, format = "mp4", view = "3d", endCard = false, ...rest }, extra) =>
      guarded(async () => {
        const payload = projects.payload({ project, link });
        const progressToken = extra._meta?.progressToken;
        return signedIn(async () => {
          const status = await exporter.export(
            { payload, format, view, endCard, ...rest },
            {
              waitMs,
              signal: extra.signal,
              onProgress:
                progressToken === undefined
                  ? undefined
                  : (progress, total) => void extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress, total } }).catch(() => undefined),
            },
          );
          if (status.state === "saved") return ok(savedText(status.saved));
          const share = status.total > 0 ? `${Math.floor((status.done / status.total) * 100)}% done` : "just started";
          return ok(`Still rendering (${share}). It goes on in the background: call scribe_export_video again with the same arguments to get the file.`);
        });
      }),
  );

  server.registerTool(
    "scribe_export_status",
    {
      title: "Check what a Scribe export needs",
      description:
        "Says whether scribe_export_video is ready: the connected account's plan and how many exports are left today, the browser it would render in, and the folder it saves to. " +
        "Spends no export and starts nothing.",
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    () =>
      guarded(async () => {
        const accountLine = account.auth.token()
          ? await exporter.quota().then(quotaLine, (error: Error) => error.message)
          : "not connected. scribe_export_video returns a sign-in link, or run todrawn_login.";
        const [browser] = await browsers();
        const running = exporter.running;
        return ok(
          [
            `Account: ${accountLine}`,
            `Browser: ${browser ? `${browser.name} (${browser.path})` : `none found. Install Google Chrome, or run \`${INSTALL_COMMAND}\` (about 200 MB), or call scribe_install_browser after the person agrees.`}`,
            `Folder: ${exportDir()}`,
            ...(running === null ? [] : [`An export is rendering now, ${running}% done.`]),
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "scribe_install_browser",
    {
      title: "Install a browser for Scribe exports",
      description:
        "Downloads Chrome for Testing (about 200 MB) for scribe_export_video to render in. " +
        "Only needed on a machine without Chrome, Edge or Chromium; scribe_export_status says so. Ask the person first and call it only when they agree. " +
        "When the answer says it is still downloading, call it again.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    () =>
      guarded(async () => {
        // stdout belongs to the protocol, so the installer's output goes nowhere here
        if (!installing) {
          installing = install(() => undefined)
            .then((browser) => `${browser.name} is installed (${browser.path}). scribe_export_video can render now.`)
            .finally(() => (installing = null));
          installing.catch(() => undefined); // it can fail after this call has answered
        }
        let timer: NodeJS.Timeout | undefined;
        const done = await Promise.race([installing, new Promise<null>((resolve) => (timer = setTimeout(resolve, waitMs, null)))]).finally(() => clearTimeout(timer));
        return done ? ok(done) : ok("Still downloading. Call scribe_install_browser again to see when it is done.");
      }),
  );

  return exporter;
}

