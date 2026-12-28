import type { SqlDriver } from "./db/driver.ts";
import { SOURCES, type Source } from "./sources.ts";

export interface SourceStats {
  source: Source;
  chats: number;
  messages: number;
  gone: number;
  first: string | null;
  last: string | null;
  lastImport: { at: string; input: string; exportedAt: string | null } | null;
}

export interface Stats {
  sources: SourceStats[];
  /** Newest month last: chats begun and messages written, per source. */
  months: { month: string; source: Source; chats: number; messages: number }[];
}

export interface StatsOptions {
  visibleOnly?: boolean;
}

export function stats(db: SqlDriver, options: StatsOptions = {}): Stats {
  const visible = options.visibleOnly
    ? "c.hidden = 0 AND coalesce((SELECT hidden FROM project p WHERE p.id = c.project_id), 0) = 0"
    : "1";
  const sources = SOURCES.map((source): SourceStats => {
    const c = db.get<any>(
      `SELECT count(*) chats, coalesce(sum(message_count), 0) messages, count(gone_at) gone,
         min(created_at) first, max(updated_at) last FROM chat c WHERE source = ? AND ${visible}`,
      [source],
    );
    const run = db.get<any>(
      "SELECT finished_at, input, exported_at FROM import_run WHERE source = ? ORDER BY started_at DESC, id DESC LIMIT 1",
      [source],
    );
    const lastImport = run ? { at: run.finished_at, input: run.input, exportedAt: run.exported_at } : null;
    return { source, chats: c.chats, messages: c.messages, gone: c.gone, first: c.first, last: c.last, lastImport };
  });
  // A scan that found nothing new leaves no import behind, but it still counts.
  const scanned = db.get<{ value: string }>("SELECT value FROM setting WHERE key = 'code_scanned_at'");
  const code = sources.find((s) => s.source === "claude_code");
  if (code?.lastImport && scanned) code.lastImport.at = JSON.parse(scanned.value);

  const months = db.all<Stats["months"][number]>(
    `SELECT month, source, sum(chats) chats, sum(messages) messages FROM (
       SELECT substr(c.created_at, 1, 7) month, c.source, 1 chats, 0 messages FROM chat c WHERE ${visible}
       UNION ALL
       SELECT substr(coalesce(m.created_at, c.created_at), 1, 7), c.source, 0, 1
       FROM message m JOIN chat c ON c.id = m.chat_id WHERE ${visible}
     ) GROUP BY month, source ORDER BY month, source`,
  );
  return { sources, months };
}

/** Whole days since the newest claude.ai export was made, or null if there's none. */
export function exportAgeDays(db: SqlDriver, now: Date): number | null {
  const at = db.get<{ at: string | null }>(
    "SELECT max(coalesce(exported_at, started_at)) at FROM import_run WHERE source = 'claude_ai'",
  )?.at;
  return at ? Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 86_400_000)) : null;
}

/** The claude.ai export is manual, so it goes stale unless someone says so. */
export const EXPORT_STALE_DAYS = 30;
