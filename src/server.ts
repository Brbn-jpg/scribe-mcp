import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  ASPECTS,
  BACKGROUND_PATTERN,
  BOARD_PATTERNS,
  CAMERA_ROTATIONS,
  CAMERA_SHOTS,
  CAMERA_TILTS,
  CAMERA_ZOOMS,
  COLOR_MODES,
  DEFAULT_WING_TEXT,
  ENDINGS,
  FREE_FRAME_RATES,
  FREE_RESOLUTIONS,
  FRAME_RATES,
  INK_FINISHES,
  FREE_EXPORTS_PER_DAY,
  HANDS,
  LANGUAGES,
  LAYOUTS,
  LIGHTS,
  LOCALE_PATH_PREFIXES,
  MAX_INPUT_BYTES,
  MAX_LINES,
  CLEAR_PENS,
  CLIP_LIMITS,
  MAX_MARGIN,
  MAX_MARGIN_PAIR,
  MAX_RECIPE_LINK_CHARS,
  MAX_SEGMENTS,
  DRAW_COLOR_KEYS,
  NAMELESS_PENS,
  PATTERN_DENSITY,
  PEN_BODIES,
  PEN_NAME_CHARACTERS,
  PENS,
  PHOTO_ENDINGS,
  PREMIUM_FRAME_RATES,
  PREMIUM_RESOLUTIONS,
  PREMIUM_SCENES,
  PREMIUM_SHOTS,
  PREMIUM_STYLES,
  RAISED_CHARACTERS,
  READING_WPS,
  RESOLUTIONS,
  SCENES,
  SEGMENT_LIMITS,
  STYLE_NAMES,
  TEXT_SCALE,
  TEXT_STYLES,
  SPEED,
  TIMINGS,
  WING_CHARACTERS,
} from "./constants.ts";
import { resolve } from "node:path";
import { buildDrawingLink } from "./drawing.ts";
import { readImage } from "./image.ts";
import { paintToLink } from "./paint.ts";
import { buildRecipeLink, given, LinkError, type LinkSettings, VIEW_KEYS, withStyle } from "./link.ts";
import { AuthManager } from "./auth.ts";
import { registerBoardTools, type BoardToolsDeps } from "./board-tools.ts";
import { registerExportTools, type ExportToolsDeps } from "./export-tools.ts";
import { Projects } from "./projects.ts";
import { configFromEnv, TodrawnApi } from "./todrawn-api.ts";

export const SERVER_VERSION = "0.9.0";
const MAX_DRAWING_PATHS = 2000;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
/** A text that is drawn on something: it has no line breaks or tabs. */
const line = (characters: number) => z.string().max(characters).regex(/^[\S ]*$/u, "one line, without tabs or line breaks");

const CLIP_LIMIT_RULE =
  `A clip that would run past ${CLIP_LIMITS[0]} s is drawn faster to fit; clipLimitSeconds raises that to ${CLIP_LIMITS.slice(1).join(" or ")} s.`;

const EXPORT_RULES =
  `Previewing is free and needs no account. Exporting the video, in the studio or with scribe_export_video, needs a free Todrawn account: ` +
  `the Free plan allows ${FREE_EXPORTS_PER_DAY} exports per UTC day and ends each video with a "Made with Todrawn Scribe" card; ` +
  `Premium has unlimited exports, makes the card optional and also exports 2160p (4K) and 60 fps, and draws on a board of any colour.`;

const LIMITS_TEXT = [
  "Todrawn Scribe limits:",
  `- Input: up to ${MAX_INPUT_BYTES} bytes (1 MiB) and ${MAX_LINES} lines of text or code.`,
  `- Playback: ${CLIP_LIMIT_RULE} A readable clip is a few dozen lines.`,
  `- Page: textScaleMultiplier (${TEXT_SCALE.min} to ${TEXT_SCALE.max}) makes the text smaller or larger than the size that fits; marginTop, marginRight, marginBottom and marginLeft (0 to ${MAX_MARGIN} percent, opposite ones at most ${MAX_MARGIN_PAIR} together) keep part of the page clear.`,
  `- Output: ${FREE_RESOLUTIONS.join(" or ")}, ${FREE_FRAME_RATES.join(" or ")} fps, aspects ${ASPECTS.join(", ")} (feed = 4:5). ${PREMIUM_RESOLUTIONS.join(", ")} and ${PREMIUM_FRAME_RATES.join(", ")} fps need a Premium plan; on other plans the studio exports at 1080p and 30 fps instead.`,
  "- Board: dark or paper on every plan. Any other colour (background: \"#rrggbb\") needs a Premium plan to export; on other plans the studio exports on dark or paper, whichever suits the colour.",
  `- Styles: style (${STYLE_NAMES.join(", ")}) sets a whole look at once: scene, light, cameraShot, background, pattern, pen and ink. Settings given in the same call win over it. ${PREMIUM_STYLES.join(", ")} have a part that needs a Premium plan to export; on other plans the studio replaces that part and keeps the rest.`,
  `- Languages with syntax colours: ${LANGUAGES.filter((l) => l !== "plain").join(", ")}; "plain" draws prose and supports a Markdown subset (headings, **bold**, lists, ==highlight==).`,
  `- Passages: "segments" give a passage of a video its own speed (${SEGMENT_LIMITS.speed.join(" to ")}), glyph size (${SEGMENT_LIMITS.size.join(" to ")}), pen, pause after it (${SEGMENT_LIMITS.pauseAfter.join(" to ")} s) or camera punch-in (${SEGMENT_LIMITS.zoom.join(" to ")}x), and write it bold, italic, underlined or struck through (${TEXT_STYLES.join(", ")}: true), in code too. Select a passage with "match" (an exact substring, optional "occurrence") or "fromLine"/"toLine" (1-based, inclusive); at most ${MAX_SEGMENTS}. Later passages win where they overlap; text styles add up.`,
  `- Board: pattern ${BOARD_PATTERNS.join(", ")}; density is the spacing of the marks, ${PATTERN_DENSITY.min} to ${PATTERN_DENSITY.max}, even numbers.`,
  `- Camera: cameraZoom frames the 3D pen view at ${CAMERA_ZOOMS.join(", ")} percent (the flat 2D view ignores it); a passage's zoom works in both views.`,
  `- Camera angle: cameraTilt (${CAMERA_TILTS[0]} to ${CAMERA_TILTS.at(-1)} degrees above the board in steps of 5, 40 is standard) and cameraRotation (${CAMERA_ROTATIONS[0]} to ${CAMERA_ROTATIONS.at(-1)} degrees in steps of 5, negative is left) apply to the 3D pen view only.`,
  `- Camera shot: cameraShot (${CAMERA_SHOTS.join(", ")}) is how the 3D camera moves: standard follows the pen, orbit slowly circles the page, closeup stays by the pen tip with the rest out of focus, crane comes down from above the page. Every shot ends with the whole page in the picture. ${PREMIUM_SHOTS.join(" and ")} need a Premium plan to export; on other plans the studio films with the standard camera instead. The flat 2D view, GIFs and transparent videos have no shots.`,
  `- Gold: inkFinish (${INK_FINISHES.join(", ")}) writes texts and drawings in gold leaf in place of their colours; a painted photo keeps its own. The leaf reads best with background "dark". Exporting it needs a Premium plan; on other plans, and in the flat 2D view, GIFs and transparent videos, gold is one flat colour.`,
  `- Ending: ending (${ENDINGS.join(", ")}) is how a 3D film closes: none leaves the finished page, letters makes what is on the last page stand up from it as solid letters while the camera goes around them, which adds about 6 seconds. It takes a last page of at most ${RAISED_CHARACTERS} characters, or a drawing with about as much line; with more on it the film ends with the finished page. Exporting letters needs a Premium plan; on other plans the film ends with the finished page too. plane folds the finished page, whatever is on it, into a paper plane that flies away, which adds 6 seconds (4 after a short film) and is in every plan. A painted photo takes ${PHOTO_ENDINGS.join(" or ")}. The flat 2D view, GIFs and transparent videos end with the finished page.`,
  `- Wing: the plane carries ${DEFAULT_WING_TEXT} on its wing. wingText puts another line of at most ${WING_CHARACTERS} characters there, or nothing when it is empty; exporting that needs a Premium plan, and on other plans the wing keeps the address.`,
  `- Scene: scene (${SCENES.join(", ")}) is where the 3D pen view takes place and light (${LIGHTS.join(", ")}) is what lights it; board is the plain board without surroundings and ignores the light. ${PREMIUM_SCENES.join(", ")} needs a Premium plan to export; on other plans the studio films on the desk instead. The flat 2D view and GIFs show no scene.`,
  `- Your own pen: penName puts a name of at most ${PEN_NAME_CHARACTERS} characters on the pen in the 3D pen view, in place of our mark, and penColor (#rrggbb) is the colour of its body; the tip and the ink keep theirs. ${NAMELESS_PENS.join(", ")} has no room for a name and takes only the colour. penBody "clear" makes the barrel of the ${CLEAR_PENS.join(", ")} clear plastic: the spring and the refill show, and the ink runs down as the film goes on. Exporting any of the three needs a Premium plan; on other plans the studio writes with the standard pen.`,
  `- Link size: a project link holds at most ${MAX_RECIPE_LINK_CHARS} encoded characters, about 1 MiB of typical code; photo paintings use a smaller budget and drop their finest strokes to fit.`,
  `- ${EXPORT_RULES}`,
  `- Drawings: SVG path data, drawn as pen lines in path order (fills are ignored); inks ${DRAW_COLOR_KEYS.join(", ")} or #rrggbb.`,
  "- Photos: PNG or JPEG, painted locally into up to ~2800 strokes; the image itself is never uploaded.",
  "- Files: the person exports from the link in their browser, or scribe_export_video renders the same video on this machine and returns the file's path. Both count toward the same daily exports; scribe_export_status shows how many are left.",
].join("\n");

const segmentSchema = z.object({
  match: z.string().optional().describe("Select the passage by an exact, case-sensitive piece of the text (line endings are normalised). Use this or fromLine, not both."),
  occurrence: z.number().int().min(1).optional().describe("Which occurrence of match to use, counting from 1. Defaults to 1."),
  fromLine: z.number().int().min(1).optional().describe("Select whole lines instead: the first line, counting from 1."),
  toLine: z.number().int().min(1).optional().describe("The last line, inclusive. Defaults to fromLine."),
  speed: z.number().min(SEGMENT_LIMITS.speed[0]).max(SEGMENT_LIMITS.speed[1]).optional().describe("Writing speed for this passage: 0.5 slower to 2 faster."),
  size: z.number().min(SEGMENT_LIMITS.size[0]).max(SEGMENT_LIMITS.size[1]).optional().describe("Glyph size for this passage: 0.6 smaller to 2 larger."),
  pen: z.enum(PENS).optional().describe("Pen that writes this passage: ballpoint, fountain (a fountain pen: a fuller, darker line), marker, fineliner, pencil, chalk (a grainy chalk line, meant for background: \"dark\") or brush (an ink brush that tapers at both ends)."),
  pauseAfter: z.number().min(SEGMENT_LIMITS.pauseAfter[0]).max(SEGMENT_LIMITS.pauseAfter[1]).optional().describe("Seconds the pen holds after the passage, 0 to 3."),
  zoom: z.number().min(SEGMENT_LIMITS.zoom[0]).max(SEGMENT_LIMITS.zoom[1]).optional().describe("Camera punch-in multiplier while this passage is written: 1 (none) to 2.5. Not the same as the video's cameraZoom."),
  bold: z.boolean().optional().describe("Write the passage with a heavier line."),
  italic: z.boolean().optional().describe("Slant the passage."),
  underline: z.boolean().optional().describe("Draw a line by hand under the passage right after writing it."),
  strike: z.boolean().optional().describe("Strike the passage through by hand right after writing it."),
});

/** A union of numeric literals: clients see the allowed values as a list. */
function literalUnion<const T extends readonly number[]>(values: T) {
  return z.union(
    values.map((v) => z.literal(v)) as unknown as [z.ZodLiteral<T[number]>, z.ZodLiteral<T[number]>, ...z.ZodLiteral<T[number]>[]],
  );
}

const margin = (side: string, of: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(MAX_MARGIN)
    .optional()
    .describe(`Clear edge at the ${side}, 0 to ${MAX_MARGIN} percent of the page's ${of} (default 0, the thin standard edge). Opposite margins take at most ${MAX_MARGIN_PAIR} together.`);

const createVideoShape = {
  text: z.string().min(1).describe("The code or text to draw, exactly as it should appear."),
  language: z
    .string()
    .optional()
    .describe(`Syntax colouring: ${LANGUAGES.join(", ")}. Common names (typescript, python, c++, shell, markdown) are accepted. Defaults to plain.`),
  aspect: z
    .enum(ASPECTS)
    .optional()
    .describe("landscape 16:9 (default), portrait 9:16 for Shorts/Reels/TikTok, square 1:1, feed 4:5."),
  style: z
    .enum(STYLE_NAMES)
    .optional()
    .describe(
      "A whole look under one name, the quickest way to a good-looking video: classic (the default look, a plain dark board with syntax colours), " +
        "morning (blue ballpoint on paper, on a desk in daylight, slow orbit), lesson (chalk on a green school board), whiteboard (marker on a whiteboard), " +
        "night (fountain pen under a desk lamp, close-up of the nib), invitation (gold leaf on black paper under a lamp, crane shot) or notebook (pencil in a spiral notebook). " +
        "It sets scene, light, cameraShot, background, pattern, pen and ink; any of these given in the same call wins. " +
        `On plans without Premium the studio exports ${PREMIUM_STYLES.join(", ")} with the standard camera, flat gold or the desk in place of their Premium part.`,
    ),
  background: z
    .string()
    .regex(BACKGROUND_PATTERN)
    .optional()
    .describe('The board: "dark" (near-black), "paper" (white) or any colour as #rrggbb, such as "#24483a" for a green chalkboard. Ink, syntax colours and the pattern adapt to it. Exporting on a colour needs a Premium plan: on other plans the studio previews it and exports on paper or the dark board.'),
  pen: z.enum(PENS).optional().describe("Pen for the whole video: ballpoint (default), fountain, marker, fineliner, pencil, chalk or brush. Fountain is a fountain pen with a fuller, darker line than the ballpoint; chalk draws a grainy chalk line and is meant for background: \"dark\"; brush paints an ink line that tapers at both ends and swells on turns."),
  hand: z
    .enum(HANDS)
    .optional()
    .describe("Handwriting the text is written in: classic (default, a relaxed hand), print (neat, upright, rounded print) or serif (that print with small hand-drawn serifs, for a more formal or bookish look). All three cover the same characters, including common math symbols."),
  colorMode: z.enum(COLOR_MODES).optional().describe("syntax colours per token, or one solid ink colour."),
  solidColor: z
    .string()
    .regex(HEX_COLOR)
    .optional()
    .describe("Ink colour as #rrggbb when colorMode is solid."),
  inkFinish: z
    .enum(INK_FINISHES)
    .optional()
    .describe('ink (default) or gold: everything is written in gold leaf that has thickness and catches the light, in place of the syntax colours, the solid colour or the colours of a drawing. Best with background "dark". Exporting the leaf needs a Premium plan; on other plans, and in the flat 2D view, GIFs and transparent videos, gold is one flat colour.'),
  ending: z
    .enum(ENDINGS)
    .optional()
    .describe(`How the film closes in the 3D pen view: none (default, the finished page), letters or plane. letters: what is on the last page stands up from it as solid letters and the camera goes around them, about 6 seconds more. Meant for titles and short openings: it takes a last page of at most ${RAISED_CHARACTERS} characters, or a drawing with about as much line, and with more on it the film ends as usual. Exporting letters needs a Premium plan; on other plans the film ends with the finished page. plane: the finished page folds itself into a paper plane with a line of text on its wing (wingText) and flies away, 6 seconds more or 4 after a short film; it takes any page and is in every plan. The flat 2D view, GIFs and transparent videos end with the finished page.`),
  wingText: line(WING_CHARACTERS)
    .optional()
    .describe(`With ending "plane": what is written on its wing, one line of at most ${WING_CHARACTERS} characters; an empty string leaves the wing plain. Default: ${DEFAULT_WING_TEXT}. Exporting a text of your own, or a plain wing, needs a Premium plan; on other plans the wing carries the default.`),
  timing: z.enum(TIMINGS).optional().describe("reading: paced by words per second (default); pen: paced by pen travel."),
  readingWps: z
    .number()
    .min(READING_WPS.min)
    .max(READING_WPS.max)
    .multipleOf(READING_WPS.step)
    .optional()
    .describe("Words per second when timing is reading."),
  speedMultiplier: z.number().min(SPEED.min).max(SPEED.max).optional(),
  markdown: z.boolean().optional().describe("Interpret Markdown in plain text (default true)."),
  layout: z.enum(LAYOUTS).optional().describe("auto scrolls tall aspects and pages wide ones; in the notebook it always uses pages, which turn over like sheets."),
  resolution: z
    .enum(RESOLUTIONS)
    .optional()
    .describe(`Export resolution: ${RESOLUTIONS.join(", ")}. ${PREMIUM_RESOLUTIONS.join(", ")} needs a Premium plan; on other plans the studio exports at 1080p instead.`),
  fps: literalUnion(FRAME_RATES)
    .optional()
    .describe(`Export frame rate: ${FRAME_RATES.join(", ")}. ${PREMIUM_FRAME_RATES.join(", ")} needs a Premium plan; on other plans the studio exports at 30 fps instead.`),
  segments: z
    .array(segmentSchema)
    .max(MAX_SEGMENTS)
    .optional()
    .describe(
      `Passages with their own speed, size, pen, pause, zoom or text style, for example to slow down the key line or underline a word. Each one selects text with match or fromLine/toLine and sets at least one of speed, size, pen, pauseAfter, zoom, ${TEXT_STYLES.join(", ")}. At most ${MAX_SEGMENTS}; later ones win where they overlap, except that text styles add up.`,
    ),
  pattern: z.enum(BOARD_PATTERNS).optional().describe("Marks printed on the board behind the writing: dots, lines, grid, staff, vertical lines or blank."),
  density: z
    .number()
    .int()
    .min(PATTERN_DENSITY.min)
    .max(PATTERN_DENSITY.max)
    .multipleOf(PATTERN_DENSITY.step)
    .optional()
    .describe(`Spacing of the board pattern's marks, ${PATTERN_DENSITY.min} to ${PATTERN_DENSITY.max}, even numbers only (default 28). Larger is sparser.`),
  cameraZoom: z
    .union([z.literal(75), z.literal(100), z.literal(125), z.literal(150), z.literal(175), z.literal(200)])
    .optional()
    .describe(`Camera framing of the 3D pen view (its preview and its export) in percent: ${CAMERA_ZOOMS.join(", ")}; 75 shows the most board, 200 follows the pen closest. The flat 2D view ignores it. Not the same as a passage's zoom.`),
  cameraTilt: literalUnion(CAMERA_TILTS)
    .optional()
    .describe(`Camera angle above the board in degrees: ${CAMERA_TILTS.join(", ")}. 40 is the standard view, lower is flatter and shows more depth, 90 looks straight down. Applies to the 3D pen view only (its preview and its export); the flat 2D view ignores it.`),
  cameraRotation: literalUnion(CAMERA_ROTATIONS)
    .optional()
    .describe(`Camera rotation around the board in degrees: ${CAMERA_ROTATIONS.join(", ")}. 0 looks straight on, negative moves the camera to the left of the board, positive to the right. Applies to the 3D pen view only (its preview and its export); the flat 2D view ignores it.`),
  cameraShot: z
    .enum(CAMERA_SHOTS)
    .optional()
    .describe("How the 3D camera moves: standard (default, follows the pen), orbit (circles the page slowly), closeup (stays by the pen tip, the rest out of focus) or crane (comes down from above the page). Every shot ends with the whole page in the picture; cameraZoom, cameraTilt and cameraRotation work on top of it. closeup and crane need a Premium plan to export; on other plans the studio films with the standard camera. The flat 2D view ignores it."),
  scene: z
    .enum(SCENES)
    .optional()
    .describe('Where the 3D pen view takes place: board (default, the plain board), desk (a sheet of paper on a wooden desk), classroom (a school board; with background "dark" a green chalkboard, with "paper" a whiteboard) or notebook (a spiral notebook, which needs a Premium plan to export; on other plans the studio films on the desk). The flat 2D view ignores it.'),
  light: z
    .enum(LIGHTS)
    .optional()
    .describe("Light over the scene: window (default, daylight with moving leaf shadows), sunset (low and warm), lamp (a desk lamp in the dark) or studio (soft and even). The plain board ignores it."),
  penName: line(PEN_NAME_CHARACTERS)
    .optional()
    .describe(`A name on the pen in the 3D pen view, such as the author's or a company's: one line of at most ${PEN_NAME_CHARACTERS} characters where our mark is, in handwriting. A short name is larger, and cameraShot closeup is where it reads best. Every pen but ${NAMELESS_PENS.join(", ")} takes it. Exporting it needs a Premium plan; on other plans the studio writes with the standard pen. The flat 2D view ignores it.`),
  penColor: z
    .string()
    .regex(HEX_COLOR)
    .optional()
    .describe('Colour of the pen itself in the 3D pen view as #rrggbb, such as a brand colour; the tip and the ink keep theirs. Without it the pen has the colour of its ink. Exporting it needs a Premium plan; on other plans the studio writes with the standard pen. The flat 2D view ignores it.'),
  penBody: z
    .enum(PEN_BODIES)
    .optional()
    .describe(`What the pen's barrel is made of in the 3D pen view: standard (default) or clear, a clear plastic ${CLEAR_PENS.join(", ")} with its spring and refill in sight, whose ink runs down as the film goes on, full before the first stroke and almost gone after the last. cameraShot closeup shows it best. Every other pen ignores it. Exporting clear needs a Premium plan; on other plans the studio writes with the standard pen. The flat 2D view ignores it.`),
  textScaleMultiplier: z
    .number()
    .min(TEXT_SCALE.min)
    .max(TEXT_SCALE.max)
    .optional()
    .describe(`Text size against the size that fits the page, ${TEXT_SCALE.min} to ${TEXT_SCALE.max} (default 1). ${TEXT_SCALE.min} puts the most text on a page and is still readable at 1080p.`),
  marginTop: margin("top", "height"),
  marginRight: margin("right", "width"),
  marginBottom: margin("bottom", "height"),
  marginLeft: margin("left", "width"),
  clipLimitSeconds: literalUnion(CLIP_LIMITS)
    .optional()
    .describe(`Seconds a clip may take before the pen speeds up to fit: ${CLIP_LIMITS.join(", ")} (default ${CLIP_LIMITS[0]}). Raise it for long text that should keep its pace.`),
  locale: z
    .enum(Object.keys(LOCALE_PATH_PREFIXES) as [keyof typeof LOCALE_PATH_PREFIXES, ...(keyof typeof LOCALE_PATH_PREFIXES)[]])
    .optional()
    .describe("Language of the Scribe interface the link opens. Defaults to en."),
};

const SETTING_KEYS = [
  "background",
  "pen",
  "hand",
  "colorMode",
  "solidColor",
  "inkFinish",
  "ending",
  "wingText",
  "timing",
  "readingWps",
  "speedMultiplier",
  "markdown",
  "layout",
  "resolution",
  "fps",
  "pattern",
  "density",
  ...VIEW_KEYS,
  "textScaleMultiplier",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "clipLimitSeconds",
] as const satisfies readonly (keyof LinkSettings)[];

/** The settings a drawing takes, and the ones a painted photo does. */
const DRAWING_SETTING_KEYS = [
  "background", "pen", "inkFinish", "ending", "wingText", "speedMultiplier", "resolution", "fps", "pattern", "density", ...VIEW_KEYS, "clipLimitSeconds",
] as const satisfies readonly (keyof LinkSettings)[];
const PHOTO_SETTING_KEYS = [
  "background", "pen", "ending", "wingText", "speedMultiplier", "pattern", "density", ...VIEW_KEYS, "clipLimitSeconds",
] as const satisfies readonly (keyof LinkSettings)[];

const localeSchema = createVideoShape.locale;
const viewShape = given(createVideoShape, VIEW_KEYS);

const createDrawingShape = {
  paths: z
    .array(
      z.object({
        d: z.string().min(1).describe("SVG path data. Curves (C, Q, A) are fine; fills are ignored, every path is drawn as a pen line."),
        color: z
          .string()
          .optional()
          .describe(`Ink: ${DRAW_COLOR_KEYS.join(", ")} (adapt to the background) or #rrggbb. Defaults to blue.`),
      }),
    )
    .min(1)
    .max(MAX_DRAWING_PATHS)
    .describe("Paths in the order a person would draw them; the pen follows that order. y grows downward, as in SVG."),
  viewBox: z
    .string()
    .optional()
    .describe('"minX minY width height" framing the drawing, as on an <svg>. Defaults to the paths\' bounding box with a margin.'),
  aspect: z
    .enum(ASPECTS)
    .optional()
    .describe("Artboard: landscape 16:9, portrait 9:16, square 1:1, feed 4:5. Defaults to the one closest to the drawing's shape."),
  style: createVideoShape.style.describe(`${createVideoShape.style.description} The drawing keeps the colours of its paths, except that invitation draws it in gold.`),
  background: createVideoShape.background,
  pen: createVideoShape.pen,
  inkFinish: createVideoShape.inkFinish,
  ending: createVideoShape.ending,
  wingText: createVideoShape.wingText,
  speedMultiplier: createVideoShape.speedMultiplier,
  resolution: createVideoShape.resolution,
  fps: createVideoShape.fps,
  pattern: createVideoShape.pattern,
  density: createVideoShape.density,
  ...viewShape,
  clipLimitSeconds: createVideoShape.clipLimitSeconds,
  locale: localeSchema,
};

const paintImageShape = {
  imagePath: z.string().min(1).describe("Path to a local PNG or JPEG file. Relative paths resolve against the server's working directory."),
  aspect: z
    .enum(ASPECTS)
    .optional()
    .describe("Artboard: landscape 16:9, portrait 9:16, square 1:1, feed 4:5. Defaults to the one closest to the image's shape."),
  detail: z
    .enum(["low", "medium", "high"])
    .optional()
    .describe("Stroke budget: low ~1200 strokes, medium ~2000 (default), high ~2800. More detail is more faithful and plays longer."),
  pen: createVideoShape.pen.describe("Pen width shapes the painting: fineliner (default) is the finest, marker the boldest. Chalk draws a grainy chalk line and is meant for background: \"dark\"."),
  style: createVideoShape.style.describe(`${createVideoShape.style.description} On a painted photo it sets only the place, the camera, the board and its pattern: the photo keeps its colours and its pen.`),
  background: createVideoShape.background,
  ending: z
    .enum(PHOTO_ENDINGS)
    .optional()
    .describe("How the film closes in the 3D pen view: none (default, the finished painting) or plane: the painted page folds itself into a paper plane with a line of text on its wing (wingText) and flies away, about 6 seconds more. It is in every plan. The flat 2D view, GIFs and transparent videos end with the finished painting."),
  wingText: createVideoShape.wingText,
  speedMultiplier: createVideoShape.speedMultiplier,
  pattern: createVideoShape.pattern,
  density: createVideoShape.density,
  ...viewShape,
  clipLimitSeconds: createVideoShape.clipLimitSeconds,
  locale: localeSchema,
};

function defaultBoardDeps(): BoardToolsDeps {
  const api = new TodrawnApi(configFromEnv());
  return { api, auth: new AuthManager({ api }) };
}

/** How the agent turns the project it just built into a file. */
const exportHint = (id: string): string => `Project id: ${id}. When the person wants the finished file, call scribe_export_video with it.`;

export function createScribeServer(options: { baseUrl?: string; board?: BoardToolsDeps; export?: ExportToolsDeps } = {}): McpServer {
  const server = new McpServer({ name: "todrawn-scribe", version: SERVER_VERSION });
  const account = options.board ?? defaultBoardDeps();
  const projects = new Projects();
  registerBoardTools(server, account);
  const exporter = registerExportTools(server, projects, account, options.export);
  // a client that goes away takes its render along
  server.server.onclose = () => exporter.cancel();

  server.registerTool(
    "scribe_create_video",
    {
      title: "Create a Todrawn Scribe video",
      description:
        "Turns code or text into a Todrawn Scribe project: a video of a pen writing it out by hand. " +
        "Returns a link that opens the Scribe studio with the project loaded, where the person previews it and exports the MP4. " +
        "style sets the whole look under one name; the other look settings change it one by one. " +
        "Optional segments give chosen passages their own speed, size, pen, pause, zoom or text style (bold, italic, underline, strike); pattern and density set the board; the margins and textScaleMultiplier set the page; cameraZoom, cameraTilt, cameraRotation and cameraShot set the 3D camera; scene and light put the film on a desk, a school board or in a notebook; penName and penColor make the pen the person's own, and penBody makes the ballpoint clear plastic; inkFinish writes it in gold leaf; ending raises the last words from the page as solid letters or folds the page into a paper plane with wingText on its wing. " +
        "Give the link to the person; the link itself is not a video file. It also returns a project id: scribe_export_video turns that into a file. " +
        EXPORT_RULES,
      inputSchema: createVideoShape,
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async (args) => {
      const settings = withStyle(args.style, given(args, SETTING_KEYS));
      try {
        const link = buildRecipeLink({
          text: args.text,
          language: args.language,
          aspect: args.aspect,
          settings,
          segments: args.segments,
          locale: args.locale,
          baseUrl: options.baseUrl,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: [
                `Open this link to preview and export the video in Todrawn Scribe:`,
                link.url,
                "",
                exportHint(projects.remember(link.url)),
                `Language: ${link.language}, ${link.lines} line${link.lines === 1 ? "" : "s"}${link.segments > 0 ? `, ${link.segments} passage${link.segments === 1 ? "" : "s"} with their own settings` : ""}. The whole project is inside the link after "#", so nothing was uploaded.`,
                CLIP_LIMIT_RULE,
                EXPORT_RULES,
              ].join("\n"),
            },
          ],
        };
      } catch (error) {
        if (error instanceof LinkError) {
          return { isError: true, content: [{ type: "text" as const, text: error.message }] };
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "scribe_create_drawing",
    {
      title: "Create a Todrawn Scribe drawing video",
      description:
        "Turns a line drawing, given as SVG paths, into a Todrawn Scribe Draw project: a video of a pen drawing it stroke by stroke. " +
        "Describe the subject as outlines and details, not filled shapes. style sets the whole look under one name; board pattern, density, the 3D camera (cameraZoom, cameraTilt, cameraRotation, cameraShot), the place it is filmed in (scene, light), a name and a colour for the pen (penName, penColor), a clear barrel for the ballpoint (penBody), gold leaf (inkFinish) and an ending that raises the lines from the page or folds it into a paper plane (ending, wingText) are optional. " +
        "Returns a link that opens the Scribe studio with the drawing loaded, where the person previews it and exports the MP4, and a project id for scribe_export_video. " +
        EXPORT_RULES,
      inputSchema: createDrawingShape,
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        const link = buildDrawingLink({
          paths: args.paths,
          viewBox: args.viewBox,
          aspect: args.aspect,
          settings: withStyle(args.style, given(args, DRAWING_SETTING_KEYS), "drawing"),
          locale: args.locale,
          baseUrl: options.baseUrl,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: [
                "Open this link to preview and export the drawing in Todrawn Scribe:",
                link.url,
                "",
                exportHint(projects.remember(link.url)),
                `Artboard: ${link.aspect}, ${link.strokes} stroke${link.strokes === 1 ? "" : "s"}, ${link.points} points. The whole drawing is inside the link after "#", so nothing was uploaded.`,
                EXPORT_RULES,
              ].join("\n"),
            },
          ],
        };
      } catch (error) {
        if (error instanceof LinkError) {
          return { isError: true, content: [{ type: "text" as const, text: error.message }] };
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "scribe_paint_image",
    {
      title: "Paint a photo with Todrawn Scribe",
      description:
        "Paints a local photo or picture (PNG or JPEG) as a Todrawn Scribe drawing: an underpaint first, then thousands of coloured pen strokes, " +
        "replayed by the pen as a video. The image is processed on this machine and never uploaded; the returned link carries only the strokes. " +
        "ending can fold the finished painting into a paper plane that flies away. " +
        "Also returns a project id for scribe_export_video. " +
        `${CLIP_LIMIT_RULE} ` +
        EXPORT_RULES,
      inputSchema: paintImageShape,
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        const image = await readImage(resolve(args.imagePath));
        const link = paintToLink(image, {
          aspect: args.aspect,
          detail: args.detail,
          ...withStyle(args.style, given(args, PHOTO_SETTING_KEYS), "photo"),
          locale: args.locale,
          baseUrl: options.baseUrl,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: [
                "Open this link to watch the painting and export it in Todrawn Scribe:",
                link.url,
                "",
                exportHint(projects.remember(link.url)),
                `Artboard: ${link.aspect}, ${link.strokes} strokes${link.trimmed ? ` (${link.trimmed} finest strokes left out to fit the link)` : ""}. ` +
                  "The photo was painted locally; only the strokes are in the link, after \"#\", so nothing was uploaded.",
                EXPORT_RULES,
              ].join("\n"),
            },
          ],
        };
      } catch (error) {
        if (error instanceof LinkError) {
          return { isError: true, content: [{ type: "text" as const, text: error.message }] };
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "scribe_limits",
    {
      title: "Todrawn Scribe limits",
      description: "Lists what Todrawn Scribe accepts and what the Free and Premium plans allow, before building a video.",
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async () => ({ content: [{ type: "text" as const, text: LIMITS_TEXT }] }),
  );

  return server;
}
