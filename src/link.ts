import { deflateRawSync } from "node:zlib";
import {
  type Aspect,
  BACKGROUNDS,
  BOARD_COLOR,
  type BOARD_PATTERNS,
  type CAMERA_ROTATIONS,
  type CAMERA_SHOTS,
  type CAMERA_TILTS,
  type CAMERA_ZOOMS,
  type CLIP_LIMITS,
  type ENDINGS,
  type FRAME_RATES,
  type INK_FINISHES,
  type Language,
  type LIGHTS,
  type Locale,
  type PEN_BODIES,
  type RESOLUTIONS,
  type SCENES,
  type Style,
  LANGUAGES,
  LOCALE_PATH_PREFIXES,
  MAX_INPUT_BYTES,
  MAX_LINES,
  MAX_MARGIN_PAIR,
  MAX_RECIPE_LINK_CHARS,
  MAX_RECIPE_LINK_JSON_BYTES,
  RECIPE_LINK_VERSION,
  STYLES,
} from "./constants.ts";
import { LinkError } from "./link-error.ts";
import { resolveSegments, type SegmentInput } from "./segments.ts";

export { LinkError };
export type { SegmentInput };

export const DEFAULT_BASE_URL = "https://todrawn.com";

/** Names agents tend to use for a language, mapped onto the studio's tokenizers. */
const LANGUAGE_ALIASES: Record<string, Language> = {
  javascript: "js",
  jsx: "js",
  mjs: "js",
  node: "js",
  typescript: "ts",
  tsx: "ts",
  python: "py",
  c: "clike",
  "c++": "clike",
  cpp: "clike",
  "c#": "clike",
  csharp: "clike",
  cs: "clike",
  kotlin: "clike",
  kt: "clike",
  swift: "clike",
  php: "clike",
  dart: "clike",
  scala: "clike",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  xml: "html",
  svg: "html",
  vue: "html",
  scss: "css",
  sass: "css",
  less: "css",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  golang: "go",
  rs: "rust",
  text: "plain",
  txt: "plain",
  markdown: "plain",
  md: "plain",
  prose: "plain",
};

export function resolveLanguage(value: string | undefined): Language {
  if (value === undefined || value.trim() === "") return "plain";
  const key = value.trim().toLowerCase();
  if ((LANGUAGES as readonly string[]).includes(key)) return key as Language;
  const alias = LANGUAGE_ALIASES[key];
  if (alias) return alias;
  throw new LinkError(
    `Unknown language "${value}". Use one of: ${LANGUAGES.join(", ")} (or a common name such as typescript, python, c++, shell, markdown).`,
  );
}

type BoardPattern = (typeof BOARD_PATTERNS)[number];
type CameraZoom = (typeof CAMERA_ZOOMS)[number];
type CameraTilt = (typeof CAMERA_TILTS)[number];
type CameraRotation = (typeof CAMERA_ROTATIONS)[number];

export interface LinkSettings {
  /** A standard board, or a board of any colour as #rrggbb (exporting on one needs a Premium plan). */
  background?: string;
  colorMode?: "syntax" | "solid";
  solidColor?: string;
  /** Gold leaf in place of the ink's colours. In a flat view it is only a colour; the leaf needs a Premium plan to export. */
  inkFinish?: (typeof INK_FINISHES)[number];
  /** How the film closes; 3D pen view only. Letters that stand up need a Premium plan to export, and a last page with little on it. */
  ending?: (typeof ENDINGS)[number];
  /** What the paper plane carries on its wing instead of our address; "" leaves the wing empty. Exporting it needs a Premium plan. */
  wingText?: string;
  pen?: "ballpoint" | "fountain" | "marker" | "fineliner" | "pencil" | "chalk" | "brush";
  /** Handwriting for text mode: classic (default), print or serif. */
  hand?: "classic" | "print" | "serif";
  timing?: "reading" | "pen";
  readingWps?: number;
  speedMultiplier?: number;
  markdown?: boolean;
  layout?: "auto" | "scroll" | "pages";
  /** Text size against the size that fits the page, 0.45 to 1.4. */
  textScaleMultiplier?: number;
  /** Clear edges of the page in percent of its width or height; text only. */
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  /** Seconds a clip may take before the pen speeds up to fit. */
  clipLimitSeconds?: (typeof CLIP_LIMITS)[number];
  /** 2160p and 60 fps need a Premium plan: on other plans the studio exports at 1080p and 30 fps instead. */
  resolution?: (typeof RESOLUTIONS)[number];
  fps?: (typeof FRAME_RATES)[number];
  pattern?: BoardPattern;
  /** Pattern spacing in reference-canvas pixels, even, 16 to 192. */
  density?: number;
  /** Camera framing percentage. */
  cameraZoom?: CameraZoom;
  /** Camera angle above the board, 20 to 90 in steps of 5; 3D pen view only. */
  cameraTilt?: CameraTilt;
  /** Camera rotation in degrees, -45 (left) to 45 (right); 3D pen view only. */
  cameraRotation?: CameraRotation;
  /** How the camera moves; 3D pen view only. The close-up and the crane need a Premium plan to export. */
  cameraShot?: (typeof CAMERA_SHOTS)[number];
  /** Where the film takes place; 3D pen view only. The notebook needs a Premium plan to export. */
  scene?: (typeof SCENES)[number];
  /** The light over a scene; the plain board has its own. */
  light?: (typeof LIGHTS)[number];
  /** A name on the pen in place of our mark; 3D pen view only, and not on chalk. Exporting it needs a Premium plan. */
  penName?: string;
  /** The colour of the pen's body as #rrggbb; without it the body has the ink's. 3D pen view only. Exporting it needs a Premium plan. */
  penColor?: string;
  /** What the barrel is made of; 3D pen view only, and only the ballpoint comes in clear plastic. Exporting that needs a Premium plan. */
  penBody?: (typeof PEN_BODIES)[number];
  /** The pen leans after the hand. Every link this server makes is a new film, so all of them say so. */
  penMotion?: "living";
}

/** The settings of the 3D view alone, which every kind of project takes. */
export const VIEW_KEYS = [
  "cameraZoom", "cameraTilt", "cameraRotation", "cameraShot", "scene", "light", "penName", "penColor", "penBody",
] as const satisfies readonly (keyof LinkSettings)[];
export type ViewSettings = Pick<LinkSettings, (typeof VIEW_KEYS)[number]>;

/** The keys of `from` that were given. */
export function given<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.flatMap((key) => (from[key] === undefined ? [] : [[key, from[key]]]))) as Pick<T, K>;
}

/**
 * The settings of a style with the given ones over it: a setting that was asked for always wins.
 * A colour is a choice against the style's own ink, so it takes the style's gold off as well, and
 * a colour without a mode means one colour. The studio's rules hold for the rest: a drawing keeps
 * its colours, and a painted photo also its pen (lib/scribe/styles.ts styleSettings).
 */
export function withStyle(style: Style | undefined, settings: LinkSettings, on: "text" | "drawing" | "photo" = "text"): LinkSettings {
  const asked = given(settings, Object.keys(settings) as (keyof LinkSettings)[]);
  if (style === undefined) return asked;
  const { colorMode, solidColor, pen, inkFinish, ...place }: LinkSettings = STYLES[style];
  if (on === "photo") return { ...place, ...asked };
  if (on === "drawing") return { ...place, pen, inkFinish, ...asked };
  if (asked.colorMode === undefined && asked.solidColor === undefined) return { ...STYLES[style], ...asked };
  return {
    ...place,
    pen,
    inkFinish: "ink",
    colorMode: asked.solidColor === undefined ? colorMode : "solid",
    ...(asked.colorMode === "syntax" ? {} : { solidColor }),
    ...asked,
  };
}

export interface LinkInput {
  text: string;
  language?: string;
  aspect?: Aspect;
  settings?: LinkSettings;
  /** Passages with their own speed, size, pen, pause, zoom or text style. */
  segments?: SegmentInput[];
  locale?: Locale;
  baseUrl?: string;
}

export interface BuiltLink {
  url: string;
  language: Language;
  lines: number;
  bytes: number;
  /** Number of passages with their own settings. */
  segments: number;
}

/** The ink that reads better on a colour, as the studio picks it (lib/scribe/palette.ts inkForBoardColor). */
function inkOn(color: string): "paper" | "dark" {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const s = parseInt(color.slice(at, at + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "paper" : "dark";
}

/**
 * The settings a link carries: the ones that were given, with a board colour
 * split into the ink that reads on it and the colour itself. A studio from
 * before board colours drops the key it does not know and shows that ink's
 * standard board.
 */
export function payloadSettings(settings: Record<string, unknown> = {}): Record<string, unknown> {
  const given = {
    // a link that does not say is from before the living pen, and keeps the fixed one
    penMotion: "living" satisfies LinkSettings["penMotion"],
    ...Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)),
  } as Record<string, unknown>;
  for (const [one, other] of [["marginTop", "marginBottom"], ["marginLeft", "marginRight"]] as const) {
    const both = Number(given[one] ?? 0) + Number(given[other] ?? 0);
    if (both > MAX_MARGIN_PAIR) {
      throw new LinkError(`${one} and ${other} add up to ${both} percent; together they can take at most ${MAX_MARGIN_PAIR}, so there is room left to write.`);
    }
  }
  const { background } = given;
  if (background === undefined || (BACKGROUNDS as readonly unknown[]).includes(background)) return given;
  if (typeof background !== "string" || !BOARD_COLOR.test(background)) {
    throw new LinkError(`Unknown background "${String(background)}". Use dark, paper or a colour as #rrggbb.`);
  }
  const boardColor = background.toLowerCase();
  return { ...given, background: inkOn(boardColor), boardColor };
}

/** Builds a /scribe#r= link; throws LinkError with a message meant for the agent. */
export function buildRecipeLink(input: LinkInput): BuiltLink {
  // the studio draws tabs and CRLF as written; normalise line endings only
  const text = input.text.replace(/\r\n?/g, "\n");
  if (text.trim() === "") throw new LinkError("The text is empty. Pass the code or text to draw.");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_INPUT_BYTES) {
    throw new LinkError(`The text is ${bytes} bytes; Scribe accepts at most ${MAX_INPUT_BYTES} bytes (1 MiB).`);
  }
  const lines = text.split("\n").length;
  if (lines > MAX_LINES) throw new LinkError(`The text has ${lines} lines; Scribe draws at most ${MAX_LINES}.`);
  const language = resolveLanguage(input.language);

  const settings = payloadSettings({ ...input.settings });
  const { segments, styles } = resolveSegments(text, input.segments ?? []);
  const payload = {
    v: RECIPE_LINK_VERSION,
    text,
    language,
    ...(segments.length > 0 ? { segments } : {}),
    ...(styles.length > 0 ? { styles } : {}),
    ...(input.aspect ? { aspect: input.aspect } : {}),
    settings,
  };
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  // quotes, backslashes and control characters grow when JSON-escaped; the
  // studio refuses to inflate past its cap, so check the JSON, not the text (#470)
  if (json.length > MAX_RECIPE_LINK_JSON_BYTES) {
    throw new LinkError(
      `The text is ${json.length} bytes once JSON-escaped; the Scribe link format accepts at most ${MAX_RECIPE_LINK_JSON_BYTES}. Shorten it or use fewer quotes and backslashes.`,
    );
  }
  const encoded = deflateRawSync(json, { level: 9 }).toString("base64url");
  if (encoded.length > MAX_RECIPE_LINK_CHARS) {
    throw new LinkError(
      `This text is too large for a link (${encoded.length} encoded characters, limit ${MAX_RECIPE_LINK_CHARS}). Shorten it: a readable clip is a few dozen lines.`,
    );
  }
  const base = (input.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const prefix = LOCALE_PATH_PREFIXES[input.locale ?? "en"];
  return { url: `${base}${prefix}/scribe#r=${encoded}`, language, lines, bytes, segments: input.segments?.length ?? 0 };
}
