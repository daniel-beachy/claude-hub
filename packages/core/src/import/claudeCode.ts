// Parses Claude Code transcripts (one JSON object per line). See docs/PLAN.md §2 and §4.
// Only what people and Claude wrote is kept: no thinking, tool calls or tool output.
import { clean, isoTime, isRecord, list, str, truncate } from "../util/text.ts";
import { mergeSameRole, type ParsedAttachment, type ParsedChat, type ParsedMessage, type Role, type Warnings } from "./types.ts";

type Json = Record<string, unknown>;

/** What the desktop app knows about a session. */
export interface AppRecord {
  title: string | null;
  archived: boolean;
}

interface Line {
  uuid: string;
  parent: string;
  message: ParsedMessage | null;
  scheduled: boolean;
}

/** Added by the harness, never typed by anyone: removed with what's inside. */
const HARNESS =
  /<(system-reminder|command-message|local-command-stdout|local-command-stderr|local-command-caveat|ide_opened_file|ide_selection)\b[^>]*>[\s\S]*?<\/\1>/g;
const COMMAND = /<command-name>\s*([\s\S]*?)\s*<\/command-name>/;
const COMMAND_ARGS = /<command-args>\s*([\s\S]*?)\s*<\/command-args>/;
const INTERRUPTED = /^\[Request interrupted by user[^\]]*\]$/;

/** Reads a transcript line by line, so a huge one never has to fit in one string. */
export class TranscriptParser {
  readonly #sessionId: string;
  readonly #warnings: Warnings;
  readonly #lines = new Map<string, Line>();
  #previous = "";
  /** The last line of the conversation itself; the main branch ends there. */
  #leaf = "";
  #badLines = 0;
  #lastWasBad = false;
  #customTitle = "";
  #aiTitle = "";
  #cwd = "";
  #gitBranch = "";

  constructor(sessionId: string, warnings: Warnings) {
    this.#sessionId = sessionId;
    this.#warnings = warnings;
  }

  add(text: string): void {
    if (text.trim() === "") return;
    let line: unknown;
    try {
      line = JSON.parse(text);
    } catch {
      line = null;
    }
    this.#lastWasBad = !isRecord(line);
    if (isRecord(line)) this.#take(line);
    else this.#badLines++;
  }

  #take(line: Json): void {
    if (line.type === "custom-title") this.#customTitle = clean(str(line.customTitle)) || this.#customTitle;
    if (line.type === "ai-title") this.#aiTitle = clean(str(line.aiTitle)) || this.#aiTitle;
    const uuid = str(line.uuid);
    if (uuid === "" || line.isSidechain === true) return;
    this.#cwd ||= str(line.cwd);
    this.#gitBranch = str(line.gitBranch) || this.#gitBranch;

    const parent = str(line.parentUuid);
    const boundary = line.type === "system" && line.subtype === "compact_boundary";
    // A compaction starts a new tree, and a parent can be a line that was never
    // written. Neither is a rewind, so carry on from the line before.
    const continues = parent === "" ? boundary : !this.#lines.has(parent);
    const spoken = line.type === "user" || line.type === "assistant";
    const { message, scheduled } =
      spoken && line.isMeta !== true && line.isCompactSummary !== true ? parseMessage(line, uuid) : NOTHING;
    this.#lines.set(uuid, {
      uuid,
      parent: continues ? known(this.#lines, str(line.logicalParentUuid)) || this.#previous : parent,
      message,
      scheduled,
    });
    this.#previous = uuid;
    if (spoken && line.isMeta !== true) this.#leaf = uuid;
  }

  finish(app: AppRecord | null): ParsedChat | null {
    // A session in use can end in half a line.
    const bad = this.#badLines - (this.#lastWasBad ? 1 : 0);
    if (bad > 0) this.#warnings.add("BAD_LINE", this.#sessionId, bad);

    const branch = new Set<Line>();
    for (let l = this.#lines.get(this.#leaf); l && !branch.has(l); l = this.#lines.get(l.parent)) branch.add(l);
    const dropped = [...this.#lines.values()].filter((l) => l.message && !branch.has(l)).length;
    if (dropped > 0) this.#warnings.add("BRANCH_DROPPED", this.#sessionId, dropped);

    const kept = [...branch].reverse().filter((l) => l.message);
    const messages = mergeSameRole(kept.flatMap((l) => l.message ?? []));
    if (messages.length === 0) {
      this.#warnings.add("EMPTY_CHAT", this.#sessionId);
      return null;
    }
    const times = kept.flatMap((l) => l.message?.createdAt ?? []).sort();
    const users = kept.filter((l) => l.message?.role === "user");
    const opening = messages.find((m) => m.role === "user" && m.text)?.text.replace(/\s+/g, " ");
    return {
      sourceId: this.#sessionId,
      title: this.#customTitle || app?.title || this.#aiTitle || (opening ? truncate(opening, 80) : null),
      createdAt: times[0] ?? "1970-01-01T00:00:00.000Z",
      updatedAt: times.at(-1) ?? "1970-01-01T00:00:00.000Z",
      messages,
      scheduled: users.length > 0 && users.every((l) => l.scheduled),
      cwd: this.#cwd || null,
      gitBranch: this.#gitBranch || null,
      archived: app?.archived ?? false,
    };
  }
}

const known = (lines: Map<string, Line>, id: string) => (lines.has(id) ? id : "");
const NOTHING = { message: null, scheduled: false };

function parseMessage(line: Json, uuid: string): { message: ParsedMessage | null; scheduled: boolean } {
  const body = isRecord(line.message) ? line.message : {};
  const content = typeof body.content === "string" ? [{ type: "text", text: body.content }] : list(body.content).filter(isRecord);
  const texts = content.filter((b) => b.type === "text").map((b) => str(b.text));
  let role: Role = "assistant";
  let scheduled = false;
  let text: string;
  if (line.type === "assistant") {
    // Error notices and stand-ins the harness writes in Claude's name.
    if (line.isApiErrorMessage === true || body.model === "<synthetic>") return NOTHING;
    text = texts.map(clean).filter(Boolean).join("\n\n");
  } else {
    const origin = isRecord(line.origin) ? line.origin : {};
    const kind = str(origin.kind);
    const raw = texts.join("\n\n").replace(HARNESS, "").trim();
    // The desktop app wraps a scheduled prompt in a tag; cloud runs label its origin.
    scheduled = /^<scheduled-task\b/.test(raw) || str(origin.subkind).startsWith("scheduled");
    const agent = kind === "" ? /^<(task-notification|cross-session-message)\b/.test(raw) : kind !== "human" && !scheduled;
    role = agent ? "agent" : "user";
    text = userText(raw);
  }
  const attachments = content.flatMap((b): ParsedAttachment[] => {
    if (b.type !== "image" && b.type !== "document") return [];
    return [{ name: clean(str(b.title)) || (b.type === "image" ? "Image" : "Document"), type: null, size: null, text: null }];
  });
  if (text === "" && attachments.length === 0) return NOTHING;
  return { message: { sourceId: uuid, role, createdAt: isoTime(line.timestamp), text, attachments }, scheduled };
}

function userText(raw: string): string {
  if (INTERRUPTED.test(raw)) return "";
  const command = COMMAND.exec(raw)?.[1];
  if (command !== undefined) {
    // A bare command says nothing; what follows one is the owner's own words.
    const words = COMMAND_ARGS.exec(raw)?.[1] ?? "";
    return words && clean(`/${command.replace(/^\//, "")} ${words}`);
  }
  if (/^<task-notification\b/.test(raw)) {
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(raw)?.[1];
    if (summary !== undefined) return clean(summary);
  }
  return clean(raw.replace(/<\/?(scheduled-task|cross-session-message|task-notification)\b[^>]*>/g, ""));
}
