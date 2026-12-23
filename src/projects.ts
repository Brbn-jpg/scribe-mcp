/* The projects this server built since it started, so an agent can export one
   by a short id instead of repeating a link that can run to 400,000 characters. */
import { createHash } from "node:crypto";
import { MAX_RECIPE_LINK_CHARS } from "./constants.ts";
import { ExportError } from "./export-error.ts";

const MAX_PROJECTS = 100;

export class Projects {
  private readonly payloads = new Map<string, string>();

  /** Remembers the project in a studio link; the same project always gets the same id. */
  remember(url: string): string {
    const payload = payloadOf(url);
    const id = createHash("sha256").update(payload).digest("hex").slice(0, 10);
    this.payloads.delete(id);
    this.payloads.set(id, payload);
    if (this.payloads.size > MAX_PROJECTS) this.payloads.delete(this.payloads.keys().next().value!);
    return id;
  }

  /** The project an export was asked for, by id or by link. */
  payload(from: { project?: string; link?: string }): string {
    if ((from.project === undefined) === (from.link === undefined)) {
      throw new ExportError("Pass either project (the id a scribe_create tool or scribe_paint_image returned) or link (a Scribe studio link), not both.");
    }
    if (from.link !== undefined) return payloadOf(from.link);
    const payload = this.payloads.get(from.project!.trim());
    if (!payload) {
      throw new ExportError(`No project "${from.project}" is known: ids last while this server runs. Create the project again, or pass its link.`);
    }
    return payload;
  }
}

/** What follows `#r=` in a studio link. Only its shape is checked here; the render page validates the project like the studio does. */
function payloadOf(link: string): string {
  const payload = link.trim().match(/#r=([A-Za-z0-9_-]+)$/)?.[1];
  if (!payload) throw new ExportError("This is not a Scribe project link. It looks like https://todrawn.com/scribe#r=... and comes from scribe_create_video, scribe_create_drawing or scribe_paint_image.");
  if (payload.length > MAX_RECIPE_LINK_CHARS) throw new ExportError(`This link is longer than a Scribe project can be (${MAX_RECIPE_LINK_CHARS} characters).`);
  return payload;
}
