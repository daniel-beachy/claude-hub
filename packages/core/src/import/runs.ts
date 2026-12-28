import type { SqlDriver } from "../db/driver.ts";
import type { Source } from "../sources.ts";
import type { Warning } from "./types.ts";

/** What each warning means, for the owner. */
export const WARNING_TEXT: Record<string, string> = {
  EMPTY_CHAT: "chats with no text, skipped",
  BRANCH_DROPPED: "messages from edited or rewound versions, left out",
  MISSING_PART: "files the manifest lists that weren't there; nothing was marked gone if a conversations file was missing",
  BAD_CHAT: "chats that couldn't be read",
  BAD_MESSAGE: "messages that couldn't be read",
  BAD_PROJECT: "projects that couldn't be read",
  BAD_RECORD: "Gemini records that couldn't be read",
  BAD_LINE: "transcript lines that couldn't be read",
  UNKNOWN_PROJECT: "chats of a project the export doesn't hold",
  FEEDBACK: "Gemini feedback records, skipped",
  CANVAS: "Gemini Canvas records, skipped",
  NO_CHAT_ID: "Gemini prompts with no chat link, kept as chats of their own",
  TIME_ZONE: "Gemini records with a time zone other than PST; their times may be off",
};

export interface ImportRun {
  id: string;
  source: Source;
  input: string;
  at: string;
  exportedAt: string | null;
  complete: boolean;
  chatsNew: number;
  chatsUpdated: number;
  chatsGone: number;
  messagesNew: number;
  warnings: (Warning & { text: string })[];
}

/** The latest imports, newest first. */
export function importRuns(db: SqlDriver, limit = 50): ImportRun[] {
  return db
    .all<any>("SELECT * FROM import_run ORDER BY started_at DESC, rowid DESC LIMIT ?", [limit])
    .map((r) => ({
      id: r.id,
      source: r.source,
      input: r.input,
      at: r.finished_at,
      exportedAt: r.exported_at,
      complete: r.complete === 1,
      chatsNew: r.chats_new,
      chatsUpdated: r.chats_updated,
      chatsGone: r.chats_gone,
      messagesNew: r.messages_new,
      warnings: (JSON.parse(r.warnings) as Warning[]).map((w) => ({ ...w, text: WARNING_TEXT[w.code] ?? w.code })),
    }));
}
