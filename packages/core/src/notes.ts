import type { SqlDriver, SqlValue } from "./db/driver.ts";
import { parseQuery, type SearchQuery, toFts } from "./search/query.ts";
import { PAGE } from "./search/search.ts";

export const STORES = ["brain", "vault"] as const;
export type Store = (typeof STORES)[number];

/**
 * May this path, relative to its store's root, be indexed and read? Only
 * Markdown, nothing in a hidden folder (.git, .obsidian, .trash), and nothing
 * in the vault's private folder. The Mac's disk ignores case, so this does too.
 */
export function isAllowedNote(store: Store, path: string): boolean {
  const parts = path.normalize("NFC").split("/");
  if (!/\.md$/i.test(path) || path.includes("\\") || path.includes("\0")) return false;
  if (parts.some((p) => p === "" || p.startsWith(".") || p === "node_modules")) return false;
  return !(store === "vault" && /^80 private$/i.test(parts[0]?.trim() ?? ""));
}

/** The first top heading outside front matter and code, or the file's name. */
export function noteTitle(path: string, text: string): string {
  const body = text.replace(/^\ufeff?---\n[\s\S]*?\n---(\n|$)/, "").replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  const heading = /^# +(.+?)(?: +#+)? *$/m.exec(body)?.[1]?.trim();
  return heading || (path.split("/").at(-1) ?? path).replace(/\.md$/i, "");
}

export interface NoteHit {
  path: string;
  store: Store;
  title: string;
  modifiedAt: string;
  /** Matched words are between MARK_START and MARK_END. */
  snippet: string;
}

export interface NoteResults {
  total: number;
  offset: number;
  hits: NoteHit[];
  problems: string[];
}

/** Search notes with the same syntax as chats; after: and before: go by when a note last changed. */
export function searchNotes(
  db: SqlDriver,
  query: string | SearchQuery,
  options: { limit?: number; offset?: number; store?: Store } = {},
): NoteResults {
  const q = typeof query === "string" ? parseQuery(query) : query;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? PAGE), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const where = ["note_fts MATCH ?"];
  const params: SqlValue[] = [];
  for (const [sql, value] of [["n.store = ?", options.store], ["n.mtime >= ?", q.after], ["n.mtime < ?", q.before]] as const) {
    if (value === undefined) continue;
    where.push(sql);
    params.push(value);
  }
  const from = `FROM note_fts JOIN note n ON n.rid = note_fts.rowid WHERE ${where.join(" AND ")}`;
  const count = (fts: string) => db.get<{ n: number }>(`SELECT count(*) n ${from}`, [fts, ...params])?.n ?? 0;

  let fts = toFts(q);
  if (!fts) return { total: 0, offset, hits: [], problems: q.problems };
  let total = count(fts);
  const relaxed = toFts(q, true);
  if (total === 0 && relaxed && relaxed !== fts) {
    fts = relaxed;
    total = count(fts);
  }
  const hits = db.all<any>(
    `SELECT n.path, n.store, n.title, n.mtime, snippet(note_fts, 1, char(2), char(3), '…', 24) snippet ${from}
     ORDER BY bm25(note_fts, 3.0, 1.0), n.path LIMIT ? OFFSET ?`,
    [fts, ...params, limit, offset],
  );
  return {
    total,
    offset,
    hits: hits.map((h) => ({
      path: h.path,
      store: h.store,
      title: h.title,
      modifiedAt: h.mtime,
      snippet: h.snippet.replace(/\s+/g, " ").trim(),
    })),
    problems: q.problems,
  };
}

/** One indexed note by `<store>:<path>`. It reads the index, never the disk, so it can't leave the two folders. */
export function readNote(db: SqlDriver, id: string): { path: string; title: string; modifiedAt: string; text: string } | null {
  const [, store, path] = /^(brain|vault):(.+)$/s.exec(id) ?? [];
  if (!store || !path || !isAllowedNote(store as Store, path)) return null;
  const n = db.get<any>("SELECT path, title, mtime, text FROM note WHERE path = ?", [id]);
  return n ? { path: n.path, title: n.title, modifiedAt: n.mtime, text: n.text } : null;
}
