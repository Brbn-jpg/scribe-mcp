/* What this server and its render page say to each other (#439). The page is
   built from the Todrawn monorepo (frontend/scripts/scribe-mcp-render), whose
   protocol.ts holds the same types; a test there fails when the two differ.
   Types only. */

export type RenderFormat = "mp4" | "gif" | "webm" | "webm-alpha";

export interface RenderRequest {
  /** What follows `#r=` in a studio link. */
  payload: string;
  format: RenderFormat;
  /** The server's quota answer as received. The page derives the plan from it the way the studio does. */
  quota: unknown;
  resolution?: "720p" | "1080p" | "2160p";
  fps?: 24 | 30 | 60;
  /** Closing card on a PREMIUM export; FREE videos always carry it, a GIF never does. */
  endCard: boolean;
  view: "3d" | "2d";
}

export interface RenderResult {
  bytes: number;
  /** The name the studio would give the download. */
  fileName: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  view: "3d" | "2d";
  endCard: boolean;
  /** What the export is metered as; null for a GIF, which has its own size and rate. */
  quality: { resolution: "720p" | "1080p" | "2160p"; fps: 24 | 30 | 60 } | null;
  /** Drawn on a board of any color, which the export is metered with (Premium). */
  customBoard: boolean;
  /** The project has its own board color and the plan lowered it to the Paper or Dark board. */
  boardLowered: boolean;
  /** Filmed with a 3D look that is part of Premium, which the export is metered with. */
  premiumLook: boolean;
  /** The project asks for such a look and the plan replaced it with the one every plan has. */
  lookLowered: boolean;
  /** The project asks for 2160p or 60 fps and the plan lowered it, as in the studio. */
  clamped: boolean;
  /** 3D was asked for, but this browser has no WebGL. */
  fellBackTo2d: boolean;
}

/** A refusal carries a sentence written for the agent. */
export type RenderAnswer = { ok: true; result: RenderResult } | { ok: false; message: string };

export interface ScribeRender {
  render(request: RenderRequest): Promise<RenderAnswer>;
  /** One base64 piece of the finished file. */
  read(offset: number, length: number): Promise<string>;
  /** Frames done so far, read by the server for progress and for its stall guard. */
  progress: { done: number; total: number };
}
