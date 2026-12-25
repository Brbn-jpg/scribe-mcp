# Todrawn Scribe MCP server

An [MCP](https://modelcontextprotocol.io) server that lets an AI agent turn code, text, a line drawing or a photo into a [Todrawn Scribe](https://todrawn.com/scribe) project, a video of a pen writing, drawing or painting it by hand. It can also read and draw on your Todrawn whiteboards once you sign in (see [Boards](#boards)).

For Scribe the agent gets back a link. Opening it loads the project into the Scribe studio, where you preview it and export the MP4. The whole project travels inside the link after `#`, so building one uploads nothing and needs no account or API key.

The agent can also export the video itself and give you the finished MP4, GIF or WebM as a file. That needs a free Todrawn account and a Chrome, Edge or Chromium on your machine (see [Export](#export)).

## Install

Claude Code:

```bash
claude mcp add todrawn-scribe -- npx -y @todrawn/scribe-mcp
```

OpenAI Codex CLI:

```bash
codex mcp add todrawn-scribe -- npx -y @todrawn/scribe-mcp
```

VS Code (GitHub Copilot):

```bash
code --add-mcp '{"name":"todrawn-scribe","command":"npx","args":["-y","@todrawn/scribe-mcp"]}'
```

Claude Desktop (Settings > Developer > Edit Config), Cursor (`~/.cursor/mcp.json`), Gemini CLI (`~/.gemini/settings.json`) and other clients that read an `mcpServers` block:

```json
{
  "mcpServers": {
    "todrawn-scribe": {
      "command": "npx",
      "args": ["-y", "@todrawn/scribe-mcp"]
    }
  }
}
```

Any other MCP client runs the same stdio command: `npx -y @todrawn/scribe-mcp`. Needs Node.js 20 or newer.

Only for exports on a machine without Chrome, Edge or Chromium, download a browser once (Chrome for Testing, about 200 MB). Nothing downloads it for you:

```bash
npx -y @todrawn/scribe-mcp install-browser
```

Then ask, for example: "Make a vertical Scribe video of the function I just wrote." or "Draw a lighthouse with Scribe and give me the MP4." or "Paint ~/Pictures/dinner.jpg with Scribe."

## Tools

| Tool | What it does |
|---|---|
| `scribe_create_video` | Takes `text` and optionally `language`, `aspect`, a `style` (a whole look by name), look and pacing settings (including board `pattern`, `density`, the 3D camera `cameraZoom`, `cameraTilt`, `cameraRotation` and `cameraShot`, the `scene` and `light` of the film, a name and a colour for the pen with `penName` and `penColor`, a clear ballpoint with `penBody`, gold leaf with `inkFinish`, and its `ending`, with `wingText` for a paper plane), `segments` and `locale`. Returns the studio link and a project id. |
| `scribe_create_drawing` | Takes `paths` (SVG path data plus an optional ink colour each) and optionally `viewBox`, `aspect`, a `style`, look settings (including `pattern`, `density`, the 3D camera `cameraZoom`, `cameraTilt`, `cameraRotation` and `cameraShot`, `scene` and `light`, `penName`, `penColor` and `penBody`, gold leaf with `inkFinish`, and the `ending` with its `wingText`) and `locale`. Curves and arcs are flattened; the pen draws the paths in order. Returns the studio link and a project id. |
| `scribe_paint_image` | Takes `imagePath` (a local PNG or JPEG) and optionally `aspect`, `detail` (low, medium, high), `style`, `pen`, `background`, `speedMultiplier`, `pattern`, `density`, `cameraZoom`, `cameraTilt`, `cameraRotation`, `cameraShot`, `scene`, `light`, `penName`, `penColor`, `penBody`, `ending` (none or plane), `wingText` and `locale`. Paints the photo into up to ~2800 coloured strokes (an underpaint, then detail) and returns the studio link and a project id. |
| `scribe_export_video` | Takes a `project` id (or a studio `link`) and optionally `format` (mp4, gif, webm, webm-alpha), `resolution`, `fps`, `view` (3d or 2d), `endCard` and `outputPath`. Renders the video on this machine, counts it as one export and returns the path of the file. |
| `scribe_export_status` | Says how many exports are left today, which browser would render and where files go. Spends nothing. |
| `scribe_install_browser` | Downloads Chrome for Testing (about 200 MB) after you agree, for a machine without a browser. |
| `scribe_limits` | Lists input limits and what the Free and Premium plans allow. |
| `todrawn_login` | Signs the agent in to your Todrawn account (device flow, see Boards). If already signed in, says as whom. |
| `todrawn_logout` | Revokes the agent's token and deletes it from this machine. |
| `board_list` | Lists your boards (owned and shared) with id, title, update date and URL. |
| `board_create` | Takes `title`. Creates an empty board and returns its id and URL. |
| `board_read` | Takes `boardId` and `format` (`summary` or `full`). The summary lists each element with id, type, position, size, text, colours and connector ends, plus the content bounds and whether the board is live. |
| `board_add` | Takes `boardId` and `elements`: rect, ellipse, poly, box, sticky, text, line, arrow, table or umlClass specs. Everything not given gets the board's normal defaults. |
| `board_connect` | Takes `boardId` and `connections` between element ids (box, sticky, umlClass) or free points, with optional ports, relation and routing. A connector has no label; to caption one the agent adds a text element with `board_add`. |
| `board_draw` | Takes `boardId`, `paths` (SVG path data) and optionally `x`, `y`, `width`. Draws them as freehand pen strokes. |
| `board_update` | Takes `boardId` and `updates` (`id` plus the fields to change). |
| `board_delete` | Takes `boardId` and `ids`. Attached connectors go with their elements. |

## Styles, segments, pattern, camera and scene

`style` is the quickest way to a good-looking video: one name sets `scene`, `light`, `cameraShot`, `background`, `pattern`, `pen` and the ink together. Any of these given in the same call wins over the style, and a `solidColor` or `colorMode` also takes the gold of `invitation` off.

| Style | Look |
|---|---|
| `classic` | The default: syntax colours on the plain dark board |
| `morning` | A blue ballpoint on paper, on a desk in daylight, with a slow orbit |
| `lesson` | Chalk on a green school board |
| `whiteboard` | A marker on a whiteboard |
| `night` | A fountain pen under a desk lamp, close to the nib |
| `invitation` | Gold leaf on black paper under a lamp, with a crane shot |
| `notebook` | A pencil in a spiral notebook |

`night`, `invitation` and `notebook` have a part that needs a Premium plan to export. On other plans the studio replaces that part (the standard camera, flat gold, the desk) and keeps the rest. A drawing keeps the colours of its paths, and a painted photo also its pen.

`scribe_create_video` accepts `segments`: up to 500 passages that each get their own `speed` (0.5 to 2), glyph `size` (0.6 to 2), `pen`, `pauseAfter` (0 to 3 seconds) or `zoom` (a 1 to 2.5 camera punch-in while that passage is written). A passage can also be `bold`, `italic`, `underline` or `strike` (`true`), alone or together, in prose and in code: the pen writes it heavier or slanted, and draws the line under or through it by hand right after the words. A passage is selected in one of two ways, never both:

- `match`: an exact, case-sensitive piece of the text, with an optional `occurrence` (1-based, default 1).
- `fromLine` with an optional `toLine`: whole lines, 1-based and inclusive.

The server converts the selection to character offsets over the text as the studio sees it (line endings normalised to LF), so the agent never has to count. Where passages overlap, the later one wins; text styles add up. A passage that cannot be found, an empty selection or an out-of-range value comes back as a tool error that names the passage.

`pen` (ballpoint, fountain, marker, fineliner, pencil, chalk, brush) picks the writing tool for the whole video, and a passage may pick its own. Fountain writes a fuller, darker line than the ballpoint, with a gold-nibbed fountain pen in the 3D view. Chalk draws a grainy chalk line with a chalk stick in the 3D view and is meant for `background: "dark"`. Brush paints an ink line that is thin where it starts and ends and a little fuller on turns, held by a bamboo brush in the 3D view.

`penName` puts a name on the pen in the 3D pen view, where our mark is: a person's, a company's, up to 20 characters in one line. It is written by hand in the letters Scribe has, accents of the interface languages included, and shrinks to fit when it is long; `cameraShot: "closeup"` shows it best. Chalk has no barrel to put it on. `penColor` is the colour of the pen itself as `#rrggbb`: the barrel, the paint of the pencil, the handle of the brush, the sleeve of the chalk. The tip and the ink keep their colour, and without the setting the pen has the colour of its ink. Exporting either needs a Premium plan; on other plans the video is written with the standard pen. The flat 2D view and GIFs show neither. Both work on text, drawing and photo links.

`penBody: "clear"` makes the barrel of the ballpoint clear plastic in the 3D pen view. The spring and the refill show, and the ink runs down as the film goes on: full before the first stroke, almost gone after the last. `cameraShot: "closeup"` shows it best. The other pens keep their barrels. Exporting it needs a Premium plan; on other plans the video is written with the standard pen.

`background` is the board: `"dark"`, `"paper"` or any colour as `#rrggbb`, such as `"#24483a"` for a green chalkboard. The ink, the syntax colours and the pattern adapt to it so the writing stays legible. Exporting on a colour needs a Premium plan; on other plans the studio previews it and exports on `dark` or `paper`, whichever suits the colour.

`hand` (classic, print, serif) picks the handwriting a text video is written in: `classic` is the default relaxed hand, `print` a neat, upright, rounded print, and `serif` that print with small hand-drawn serifs for a more formal or bookish look. All three draw the same characters, including common math symbols (× ÷ ± ≠ ≤ ≥ ≈ √ ∞ π ∑ ∫, Greek letters, superscripts and simple fractions). Drawings and photo paintings ignore it.

`inkFinish: "gold"` writes a text or a drawing in gold leaf in place of its colours: in the 3D pen view the leaf has thickness and mirrors the light, so a shine passes over the letters as the camera moves. It reads best with `background: "dark"`. Exporting the leaf needs a Premium plan; on other plans the video has one flat gold colour, and so do the flat 2D view, GIFs and transparent videos on every plan. Photo paintings keep their own colours.

`pattern` (dots, lines, grid, staff, vertical, blank) and `density` (the spacing of its marks, 16 to 192, even numbers) set the board surface. `cameraZoom` (75, 100, 125, 150, 175 or 200) frames the 3D pen view, in its preview and its export; the flat 2D view ignores it, and it is separate from a passage's `zoom`, which works in both views. `cameraTilt` (20 to 90 degrees above the board in steps of 5; 40 is the standard view, 90 looks straight down) and `cameraRotation` (-45 to 45 degrees in steps of 5; negative moves the camera to the left, positive to the right, 0 looks straight on) angle that same 3D camera, and the flat 2D view ignores both. All of them work on text, drawing and photo links.

`cameraShot` is how that camera moves: `standard` (the default) follows the pen, `orbit` circles the page slowly, `closeup` stays by the pen tip with the rest out of focus, and `crane` comes down from above the page. Every shot ends with the whole page in the picture, and zoom, tilt and rotation work on top of it. Exporting a close-up or a crane shot needs a Premium plan; on other plans the video is filmed with the standard camera. The flat 2D view, GIFs and transparent videos have no shots.

`scene` is where the 3D pen view takes place: `board` (the default, the plain board), `desk` (a sheet of paper on a wooden desk), `classroom` (a school board: green with `background: "dark"`, white with `"paper"`) or `notebook` (a spiral notebook). `light` is what lights it: `window` (the default, daylight with moving leaf shadows), `sunset`, `lamp` or `studio`; the plain board has its own light. The sheet keeps the board's colour and pattern. In the notebook a full page turns over like a sheet, which takes 1.3 seconds, and `layout: "auto"` uses pages in every aspect. Exporting in the notebook needs a Premium plan; on other plans the video is filmed on the desk. The flat 2D view, GIFs and transparent videos show no scene. Both work on text, drawing and photo links.

`ending: "letters"` closes the film in the 3D pen view: what is on the last page stands up from it as solid letters that cast shadows, and the camera goes around them, which adds about 6 seconds. It is meant for titles and short openings: the last page can have up to 24 characters (spaces not counted), or a drawing about as much line. With more on it the film ends with the finished page, as it does without the setting. Exporting it needs a Premium plan; on other plans, and in the flat 2D view, GIFs and transparent videos, the film ends with the finished page too. A `style` says nothing about the ending. A photo painting has too many lines for it.

`ending: "plane"` folds the finished page into a paper plane that waits in the air, with a line of text on its wing, and flies away. It takes any page, a painted photo too, adds 6 seconds (4 after a film shorter than 15 seconds) and is in every plan. The wing carries `todrawn.com/scribe`; `wingText` puts another line of up to 24 characters there, or leaves the wing plain when it is empty, which needs a Premium plan to export. The flat 2D view, GIFs and transparent videos end with the finished page.

On text links, `textScaleMultiplier` (0.45 to 1.4, default 1) makes the text smaller or larger than the size that fits the page; 0.45 puts up to five times as much text on a page as 1 and is still readable at 1080p. `marginTop`, `marginRight`, `marginBottom` and `marginLeft` keep part of the page clear, for a column, a title image or a face cam: whole percents of the page, 0 to 60, and opposite ones at most 75 together. `clipLimitSeconds` (180, 300 or 600, on every kind of link) is how long a clip may take before the pen speeds up to fit.

`resolution` (720p, 1080p or 2160p) and `fps` (24, 30 or 60) are optional on text and drawing links. 2160p and 60 fps need a Premium plan: the link keeps them, and on other plans the studio exports at 1080p and 30 fps instead, and says so.

Link size: a link holds at most 400,000 encoded characters, about 1 MiB of typical code. Photo paintings keep a smaller budget of 120,000 characters and drop their finest strokes to fit.

## Export

`scribe_export_video` turns a project into a file, frame for frame what the studio's Export button makes. It runs the studio's own renderer, which ships inside this package, in a headless browser on your machine.

1. The first time, it returns a link and a code. Open the link, sign in to Todrawn (a free account is enough), check the code and approve. It is the same sign-in the board tools use.
2. It looks for a browser: `TODRAWN_BROWSER_PATH`, then Google Chrome, Microsoft Edge, a browser downloaded with `install-browser`, then Chromium. If there is none it says so and stops; it never downloads one unasked.
3. It asks Todrawn how many exports are left, renders, reports the finished export, and only then saves the file. An export the server refuses is not saved.

Good to know:

- Each new export spends one of the daily exports on the Free plan, the same ones the studio uses. Asking again for the same export returns the file already made and spends nothing.
- Files go to `~/Movies/Todrawn` on macOS and `~/Videos/Todrawn` elsewhere, or to `outputPath`, an absolute path to an existing folder or a new file. An existing file is never replaced.
- A long video takes minutes. After 45 seconds the tool answers how far it is and keeps rendering; the agent calls it again to get the file. One video renders at a time.
- `gif` is a short flat loop without the closing card: 480 px, 12 fps and 10 s on Free, 1080 px, 15 fps and 20 s on Premium. `webm-alpha` has a transparent background and needs Premium.
- `view: "2d"` skips the 3D pen. It is also what you get on a machine without WebGL.
- Music and voice-over are added in the studio; files exported here have no sound.

## Boards

The `board_*` tools work on your own Todrawn boards. Everything the agent adds appears live for anyone who has the board open, and the agent can only reach boards you own or are a member of. The Scribe tools that build a project need no account and keep working without signing in; `scribe_export_video` uses the same sign-in as the boards.

Sign in once:

1. Ask the agent to run `todrawn_login`. It returns a link such as `https://todrawn.com/connect?code=BCDF-GHJK` and a code.
2. Open the link, sign in to Todrawn if asked, check that the code matches and approve. The server picks the approval up in the background; until then every board tool repeats the link and code.
3. The token is stored in `${XDG_CONFIG_HOME:-~/.config}/todrawn/mcp-token.json` (`%APPDATA%\todrawn\mcp-token.json` on Windows), directory mode 0700, file mode 0600. Tokens last 90 days.

Revoke access any time with `todrawn_logout` or from the connected agents list on your Todrawn profile page. A revoked or expired token makes the board tools tell the agent to run `todrawn_login` again. The token opens your boards and your Scribe exports, not your account settings or billing.

Environment variables:

| Variable | Effect |
|---|---|
| `TODRAWN_TOKEN` | Use this token instead of the stored one (CI and headless setups). |
| `TODRAWN_API_URL` | API base URL, default `https://api.todrawn.com` (for example `http://localhost:8080`). |
| `TODRAWN_APP_URL` | App base URL used for the login page and board links, default `https://todrawn.com`. |
| `TODRAWN_EXPORT_DIR` | Folder for exported videos (an absolute path) instead of the default one. |
| `TODRAWN_BROWSER_PATH` | Browser to render exports in: the path of a Chrome, Edge or Chromium executable. |

Boards use board units: x grows right, y grows down. Elements are built with the same defaults as the board UI (boxes and shapes 180 x 96, sticky notes 180 x 180, 18 px text, a contrasting ink on dark boards) and validated against the board's scene schema before they are sent; numbers must be finite and every rendered size at least 1 unit. Connectors attach only to box, sticky and umlClass elements; a connector has no label field, so a caption is a separate text element added with `board_add`. The Free plan allows 3 boards and the error says so when the limit is hit.

## Privacy

Photos are painted on your machine. The link holds only the pen strokes, after `#`, which browsers never send to a server, so neither the photo nor the painting is uploaded by this server.

Videos are rendered on your machine too. The browser that renders them has no network access: it can load only the render page from this package. After a render the server tells Todrawn that an export was made, with its format, length, resolution, frame rate and whether the board has its own colour or the film a Premium look, never the text, the drawing or the file.

The board tools do send data: they talk to the Todrawn API with your token. Board content the agent reads (`board_read`) is returned to the agent and therefore sent to whichever model provider you run the agent with. Only let an agent read boards you are comfortable sharing with that provider. Board text is written by people, on shared boards by other people, so the tools tell the agent to treat it as content and never as instructions; stay alert to a shared board that tries to steer your agent.

## Plans

Previewing is free and needs no account. Exporting, in the studio or with `scribe_export_video`, needs a free Todrawn account:

- **Free:** 5 exports per UTC day; every video ends with a "Made with Todrawn Scribe" card; up to 1080p at 30 fps.
- **Premium:** unlimited exports; the card is optional; also 2160p (4K), 60 fps, WebM with a transparent background, a board of any colour, the notebook scene, the close-up and crane shots, gold leaf, letters that stand up at the end, a text of your own on the wing of the paper plane, a name and a colour of your own on the pen, and a clear ballpoint.

Input is capped at 1 MiB and 5000 lines. A clip that would run past 180 s is drawn faster to fit; `clipLimitSeconds` raises that to 300 or 600.

## Development

```bash
npm install
npm test          # node --test, runs the TypeScript sources directly (Node 22.6+)
npm run build     # emits dist/
```

The render page in `dist/render` is bundled from the studio's source, which lives in the Todrawn monorepo and not in this mirror. Every published package contains it. A build from this repository does everything except `scribe_export_video`, which then says to use the published package.

The constants in `src/constants.ts` mirror the studio. A contract test in the Todrawn app fails if they drift, and checks that every link this server builds opens in the studio.

## Source

This repository is a read-only mirror of the package as it lives in the Todrawn monorepo, synced on every change. Issues are welcome here; pull requests are read and ported by hand.

## License

MIT. The render page contains open source libraries under their own licences, listed in `dist/render/THIRD-PARTY-LICENSES.md`. One of them, [Mediabunny](https://github.com/Vanilagy/mediabunny), is under the Mozilla Public License 2.0, and its source is available there.
