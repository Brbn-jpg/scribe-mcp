/* Product facts the server validates against. Each one mirrors a constant in
   frontend/src/lib/scribe; frontend/src/lib/scribe/recipe-link-mcp.test.ts
   fails when they drift. Kept dependency-free so that test can import it. */

/** Studio tokenizer languages (lib/scribe/tokenize.ts Language). */
export const LANGUAGES = ["js", "ts", "py", "java", "clike", "sql", "html", "css", "bash", "go", "rust", "plain"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Output aspects (lib/scribe/presets.ts ASPECTS); "feed" is 4:5. */
export const ASPECTS = ["landscape", "portrait", "square", "feed"] as const;
export type Aspect = (typeof ASPECTS)[number];

/** Site locales and their path prefixes (src/i18n/routing.ts LOCALE_PATH_PREFIXES). */
export const LOCALE_PATH_PREFIXES = { en: "", pl: "/pl", de: "/de", fr: "/fr", es: "/es", "pt-BR": "/pt-br" } as const;
export type Locale = keyof typeof LOCALE_PATH_PREFIXES;

/** Input caps (lib/scribe/limits.ts). */
export const MAX_INPUT_BYTES = 1024 * 1024;
export const MAX_LINES = 5000;
/** How long a clip may take before the pen speeds up to fit; the first is the default (lib/scribe/player.ts CLIP_LIMITS). */
export const CLIP_LIMITS = [180, 300, 600] as const;
/** Text size against the fitted size (lib/scribe/settings.ts SCRIBE_TEXT_SCALE_MIN, SCRIBE_TEXT_SCALE_MAX). */
export const TEXT_SCALE = { min: 0.45, max: 1.4 } as const;
/** Margins in percent of the paper, and the most two opposite ones may take (lib/scribe/canvas-margins.ts). */
export const MAX_MARGIN = 60;
export const MAX_MARGIN_PAIR = 75;
export const FREE_EXPORTS_PER_DAY = 5;
export const RESOLUTIONS = ["720p", "1080p", "2160p"] as const;
export const FRAME_RATES = [24, 30, 60] as const;
/** The part of those lists that needs a Premium plan (lib/scribe/presets.ts PREMIUM_RESOLUTIONS, PREMIUM_FRAME_RATES).
 *  On other plans the studio exports at 1080p and 30 fps instead; the stored setting is kept. */
export const PREMIUM_RESOLUTIONS = ["2160p"] as const;
export const PREMIUM_FRAME_RATES = [60] as const;
/** What every plan may export: the lists without their premium part. */
export const FREE_RESOLUTIONS = RESOLUTIONS.filter((r) => !(PREMIUM_RESOLUTIONS as readonly string[]).includes(r));
export const FREE_FRAME_RATES = FRAME_RATES.filter((f) => !(PREMIUM_FRAME_RATES as readonly number[]).includes(f));

/** Link format (lib/scribe/recipe-link.ts). */
export const RECIPE_LINK_VERSION = 1;
/** Longest fragment payload the studio decodes. Measured at about 2.9 bytes of typical code per encoded
 *  character, so 400,000 holds 1 MiB of code and stays under Firefox's 1,048,576 character URL limit. */
export const MAX_RECIPE_LINK_CHARS = 400_000;
/** Budget for painted links (this server only): painting output stays as it was before the cap was raised. */
export const MAX_PAINT_LINK_CHARS = 120_000;
/** Cap on the inflated JSON the studio decodes (lib/scribe/recipe-link.ts, #470). */
export const MAX_RECIPE_LINK_JSON_BYTES = MAX_INPUT_BYTES + 64 * 1024;

/** Settings ranges a link may set (lib/scribe/settings.ts validateScribeSettings). */
export const PENS = ["ballpoint", "fountain", "marker", "fineliner", "pencil", "chalk", "brush"] as const;
/** Handwriting styles (lib/scribe/hands.ts SCRIBE_HANDS). */
export const HANDS = ["classic", "print", "serif"] as const;
export const BACKGROUNDS = ["dark", "paper"] as const;
/** A board of any colour (lib/scribe/palette.ts BOARD_COLOR_PATTERN). */
export const BOARD_COLOR = /^#[0-9a-fA-F]{6}$/;
/** What a tool's background accepts: a standard board or a colour. */
export const BACKGROUND_PATTERN = /^(dark|paper|#[0-9a-fA-F]{6})$/;
export const COLOR_MODES = ["syntax", "solid"] as const;
export const TIMINGS = ["reading", "pen"] as const;
export const LAYOUTS = ["auto", "scroll", "pages"] as const;
export const READING_WPS = { min: 1.5, max: 6, step: 0.5 } as const;
export const SPEED = { min: 0.5, max: 2 } as const;
/** Board patterns (lib/scribe/background-pattern.ts BOARD_PATTERNS). */
export const BOARD_PATTERNS = ["dots", "lines", "grid", "staff", "vertical", "blank"] as const;
/** Pattern spacing in reference-canvas pixels; even integers (background-pattern.ts, settings.ts). */
export const PATTERN_DENSITY = { min: 16, max: 192, step: 2 } as const;
/** Camera framing percentages (lib/scribe/settings.ts SCRIBE_CAMERA_ZOOMS). */
export const CAMERA_ZOOMS = [75, 100, 125, 150, 175, 200] as const;
/** Camera angle above the board in nominal degrees; 40 is the classic rig (lib/scribe/settings.ts SCRIBE_CAMERA_TILTS). */
export const CAMERA_TILTS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90] as const;
/** Camera rotation around the board in degrees, negative to the left (lib/scribe/settings.ts SCRIBE_CAMERA_ROTATIONS). */
export const CAMERA_ROTATIONS = [
  -45, -40, -35, -30, -25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25, 30, 35, 40, 45,
] as const;
/** Where a 3D film takes place, and the light over it (lib/scribe/looks.ts SCRIBE_SCENES, SCRIBE_LIGHTS). */
export const SCENES = ["board", "desk", "classroom", "notebook"] as const;
export const LIGHTS = ["window", "sunset", "lamp", "studio"] as const;
/** The part of those scenes that needs a Premium plan (lib/scribe/looks.ts PREMIUM_SCENES); on other plans the studio films on the desk instead. */
export const PREMIUM_SCENES = ["notebook"] as const;
/** How the 3D camera moves (lib/scribe/looks.ts SCRIBE_SHOTS), and the shots that need a Premium plan (PREMIUM_SHOTS); on other plans the studio films with the standard camera instead. */
export const CAMERA_SHOTS = ["standard", "orbit", "closeup", "crane"] as const;
export const PREMIUM_SHOTS = ["closeup", "crane"] as const;
/** How a 3D film closes (lib/scribe/looks.ts SCRIBE_ENDINGS), and the endings that need a Premium plan (PREMIUM_ENDINGS); on other plans the film ends with the finished page. */
export const ENDINGS = ["none", "letters", "plane"] as const;
export const PREMIUM_ENDINGS = ["letters"] as const;
/** The endings a painted photo has: it has far too many lines for letters. */
export const PHOTO_ENDINGS = ["none", "plane"] as const;
/** The most characters on the last page that can stand up from it (lib/scribe/ending.ts RAISED_CHARACTERS). */
export const RAISED_CHARACTERS = 24;
/** What the paper plane carries on its wing, and the most characters of another text there (lib/scribe/looks.ts DEFAULT_WING_TEXT, WING_CHARACTERS). Only Premium exports another text. */
export const DEFAULT_WING_TEXT = "todrawn.com/scribe";
export const WING_CHARACTERS = 24;
/** The most characters of a name on the pen, and the pens without a barrel to put it on (lib/scribe/looks.ts PEN_NAME_CHARACTERS, NAMELESS_PENS). Only Premium exports a name or a colour of the pen. */
export const PEN_NAME_CHARACTERS = 20;
export const NAMELESS_PENS = ["chalk"] as const satisfies readonly (typeof PENS)[number][];
/** What a barrel is made of, and the pens that come in clear plastic (lib/scribe/looks.ts PEN_BODIES, CLEAR_PENS); every other pen writes with its standard barrel. */
export const PEN_BODIES = ["standard", "clear"] as const;
export const CLEAR_PENS = ["ballpoint"] as const satisfies readonly (typeof PENS)[number][];
/** The barrels that need a Premium plan to export (PREMIUM_PEN_BODIES); on other plans the studio exports the standard one. */
export const PREMIUM_PEN_BODIES = ["clear"] as const satisfies readonly (typeof PEN_BODIES)[number][];
/** What the pen writes with (lib/scribe/looks.ts SCRIBE_FINISHES), and the part that needs a Premium plan (PREMIUM_FINISHES); on other plans the studio exports gold as a flat colour. */
export const INK_FINISHES = ["ink", "gold"] as const;
export const PREMIUM_FINISHES = ["gold"] as const;
/** Whole looks under one name, and the settings each one sets (lib/scribe/styles.ts). */
export const STYLES = {
  classic: { scene: "board", cameraShot: "standard", background: "dark", pattern: "dots", pen: "ballpoint", colorMode: "syntax", inkFinish: "ink" },
  morning: { scene: "desk", light: "window", cameraShot: "orbit", background: "paper", pattern: "dots", pen: "ballpoint", colorMode: "solid", solidColor: "#1d3fbf", inkFinish: "ink" },
  lesson: { scene: "classroom", light: "window", cameraShot: "standard", background: "dark", pattern: "blank", pen: "chalk", colorMode: "syntax", inkFinish: "ink" },
  whiteboard: { scene: "classroom", light: "studio", cameraShot: "standard", background: "paper", pattern: "blank", pen: "marker", colorMode: "syntax", inkFinish: "ink" },
  night: { scene: "desk", light: "lamp", cameraShot: "closeup", background: "paper", pattern: "blank", pen: "fountain", colorMode: "solid", solidColor: "#1b2440", inkFinish: "ink" },
  invitation: { scene: "desk", light: "lamp", cameraShot: "crane", background: "dark", pattern: "blank", pen: "fountain", inkFinish: "gold" },
  notebook: { scene: "notebook", light: "studio", cameraShot: "standard", background: "paper", pattern: "grid", pen: "pencil", colorMode: "solid", solidColor: "#23211c", inkFinish: "ink" },
} as const;
export type Style = keyof typeof STYLES;
export const STYLE_NAMES = Object.keys(STYLES) as [Style, ...Style[]];
/** The styles with a part that needs a Premium plan (lib/scribe/styles.ts isPremiumStyle); on other plans the studio replaces that part. */
export const PREMIUM_STYLES = ["night", "invitation", "notebook"] as const satisfies readonly Style[];
/** Per-passage segment ranges (lib/scribe/segments.ts SEGMENT_LIMITS, MAX_SEGMENTS). */
export const SEGMENT_LIMITS = {
  speed: [0.5, 2],
  size: [0.6, 2],
  pauseAfter: [0, 3],
  zoom: [1, 2.5],
} as const;
export const MAX_SEGMENTS = 500;
/** Styles a passage can be written in (lib/scribe/text-styles.ts TEXT_STYLES). */
export const TEXT_STYLES = ["bold", "italic", "underline", "strike"] as const;

/** Width/height of each artboard (lib/scribe/presets.ts paperForPreset). */
export const ASPECT_RATIOS: Record<Aspect, number> = { landscape: 16 / 9, portrait: 9 / 16, square: 1, feed: 4 / 5 };
/** Named ink colours that adapt to the background (lib/scribe/annotations.ts ANNOTATION_COLOR_KEYS); #rrggbb also works. */
export const DRAW_COLOR_KEYS = ["blue", "red", "green", "violet", "amber"] as const;
/** Draft caps (lib/scribe/recent-work.ts MAX_RECENT_TOTAL_POINTS / MAX_RECENT_STROKES). */
export const MAX_DRAW_POINTS = 500_000;
export const MAX_DRAW_STROKES = 50_000;
/** Drawing link coordinates are integers in 0..DRAW_COORD_MAX across the artboard (lib/scribe/recipe-link.ts). */
export const DRAW_COORD_MAX = 10_000;
