import type { SqlDriver, SqlValue } from "../db/driver.ts";
import type { Role } from "../import/types.ts";
import type { Source } from "../sources.ts";
import { anyTerm, excludeToFts, parseQuery, type SearchQuery, toFts } from "./query.ts";

/** Around a matched word in a snippet. Control characters, so no chat text can fake them. */
export const MARK_START = "\u0002";
export const MARK_END = "\u0003";

export interface Snippet {
  seq: number;
  role: Role;
  at: string | null;
  /** Matched words are between MARK_START and MARK_END. */
  text: string;
}

export interface ChatHit {
  id: string;
  source: Source;
  title: string | null;
  project: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  url: string | null;
  cwd: string | null;
  gone: boolean;
  /** Messages with the words in them, not only in the chat's title. */
  matches: number;
  snippets: Snippet[];
}

export interface SearchResults {
  total: number;
  offset: number;
  hits: ChatHit[];
  problems: string[];
}

export interface SearchOptions {
  limit?: number;
  offset?: number;
  /** Leave out what the owner hid from other sessions. */
  visibleOnly?: boolean;
}

/** Hidden chats are missing from the view, so whatever reads it can't return them. */
export const chatTable = (options: { visibleOnly?: boolean }) => (options.visibleOnly ? "visible_chat" : "chat");

export const PAGE = 20;
const SNIPPETS = 3;
/** text, title, attachments: a title says what a chat is about, a pasted file rarely does. */
const WEIGHTS = "1.0, 2.0, 0.5";
const OWNER_BOOST = 1.2;

/** Search chats. Takes the query as typed, or already parsed. */
export function searchChats(db: SqlDriver, query: string | SearchQuery, options: SearchOptions = {}): SearchResults {
  const q = typeof query === "string" ? parseQuery(query) : query;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? PAGE), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  let fts = toFts(q);
  const filtered = q.source ?? q.project ?? q.after ?? q.before;
  if (!fts && !filtered) return { total: 0, offset, hits: [], problems: q.problems };

  let found = fts ? matchingChats(db, q, fts, options) : browse(db, q, options);
  const relaxed = toFts(q, true);
  if (found.length === 0 && relaxed && relaxed !== fts) {
    fts = relaxed;
    found = matchingChats(db, q, relaxed, options);
  }
  const page = found.slice(offset, offset + limit);
  const mentions = fts ? countMentions(db, q, fts, page) : new Map<string, number>();
  return {
    total: found.length,
    offset,
    hits: page.map((f) => describe(db, f, fts, mentions.get(f.chatId) ?? 0)),
    problems: q.problems,
  };
}

interface Found {
  chatId: string;
  /** Rows of matching messages, best first. */
  rids: number[];
}

/** The WHERE part for a query's filters, over `chat c` and `project p`. `time` is the column dates apply to. */
export function chatFilters(q: Pick<SearchQuery, "source" | "project" | "after" | "before">, time: string): { sql: string; params: SqlValue[] } {
  const where: string[] = [];
  const params: SqlValue[] = [];
  const add = (sql: string, ...values: SqlValue[]) => {
    where.push(sql);
    params.push(...values);
  };
  if (q.source) add("c.source = ?", q.source);
  if (q.after) add(`${time} >= ?`, q.after);
  if (q.before) add(`${time} < ?`, q.before);
  if (q.project) {
    // A Claude Code session has no project, but its folder does the same job.
    const like = q.project.replace(/[\\%_]/g, "\\$&");
    add("(p.name LIKE ? ESCAPE '\\' OR c.cwd LIKE ? ESCAPE '\\')", `%${like}%`, `%/${like}`);
  }
  return { sql: where.map((w) => ` AND ${w}`).join(""), params };
}

function matchingChats(db: SqlDriver, q: SearchQuery, fts: string, options: SearchOptions): Found[] {
  const f = chatFilters(q, "coalesce(m.created_at, c.updated_at)");
  const rows = db.all<{ rid: number; chat_id: string }>(
    `SELECT m.rid, m.chat_id
     FROM message_fts JOIN message m ON m.rid = message_fts.rowid
       JOIN ${chatTable(options)} c ON c.id = m.chat_id LEFT JOIN project p ON p.id = c.project_id
     WHERE message_fts MATCH ?${q.role ? " AND m.role = ?" : ""}${f.sql}
     ORDER BY bm25(message_fts, ${WEIGHTS}) * CASE m.role WHEN 'user' THEN ${OWNER_BOOST} ELSE 1 END,
       c.updated_at DESC, c.id, m.seq`,
    [fts, ...(q.role ? [q.role] : []), ...f.params],
  );
  // Rows come best first, so a chat's place is that of its best message.
  const chats = new Map<string, Found>();
  for (const r of rows) {
    const chat = chats.get(r.chat_id);
    if (chat) chat.rids.push(r.rid);
    else chats.set(r.chat_id, { chatId: r.chat_id, rids: [r.rid] });
  }
  return [...chats.values()];
}

/** Every message carries its chat's title in the index, so a title alone makes all of them match. Count the others. */
function countMentions(db: SqlDriver, q: SearchQuery, fts: string, page: Found[]): Map<string, number> {
  if (page.length === 0) return new Map();
  const f = chatFilters(q, "coalesce(m.created_at, c.updated_at)");
  const rows = db.all<{ chat_id: string; n: number }>(
    `SELECT m.chat_id, count(*) n
     FROM message_fts JOIN message m ON m.rid = message_fts.rowid
       JOIN chat c ON c.id = m.chat_id LEFT JOIN project p ON p.id = c.project_id
     WHERE message_fts MATCH ? AND m.chat_id IN (${page.map(() => "?").join(", ")})${q.role ? " AND m.role = ?" : ""}${f.sql}
     GROUP BY m.chat_id`,
    [`(${fts}) AND {text attachments} : (${anyTerm(q)})`, ...page.map((p) => p.chatId), ...(q.role ? [q.role] : []), ...f.params],
  );
  return new Map(rows.map((r) => [r.chat_id, r.n]));
}

/** Only filters given: the newest chats that fit them. */
function browse(db: SqlDriver, q: SearchQuery, options: SearchOptions): Found[] {
  const f = chatFilters(q, "c.updated_at");
  const not = excludeToFts(q);
  return db
    .all<{ id: string }>(
      `SELECT c.id FROM ${chatTable(options)} c LEFT JOIN project p ON p.id = c.project_id
       WHERE 1${f.sql}${
         not
           ? " AND c.id NOT IN (SELECT m.chat_id FROM message_fts JOIN message m ON m.rid = message_fts.rowid WHERE message_fts MATCH ?)"
           : ""
       }
       ORDER BY c.updated_at DESC, c.id`,
      not ? [...f.params, not] : f.params,
    )
    .map((r) => ({ chatId: r.id, rids: [] }));
}

function describe(db: SqlDriver, found: Found, fts: string | null, matches: number): ChatHit {
  const c = db.get<any>(
    "SELECT c.*, p.name AS project_name FROM chat c LEFT JOIN project p ON p.id = c.project_id WHERE c.id = ?",
    [found.chatId],
  );
  return {
    id: c.id,
    source: c.source,
    title: c.title,
    project: c.project_name,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    messageCount: c.message_count,
    url: c.url,
    cwd: c.cwd,
    gone: c.gone_at !== null,
    matches,
    snippets: matches > 0 && fts ? snippets(db, fts, found.rids) : opening(db, found.chatId),
  };
}

function snippets(db: SqlDriver, fts: string, rids: number[]): Snippet[] {
  const best = rids.slice(0, 200);
  const cut = (column: number) => `snippet(message_fts, ${column}, char(2), char(3), '…', 24)`;
  // The + matters. Node hands numbers to SQLite as floats, and FTS5 ignores a
  // float rowid: without it, one hit came back with the text of other messages.
  const rows = db.all<{ seq: number; role: Role; created_at: string | null; text: string; attached: string | null; rid: number }>(
    `SELECT m.rid, m.seq, m.role, m.created_at, ${cut(0)} AS text, ${cut(2)} AS attached
     FROM message_fts JOIN message m ON m.rid = message_fts.rowid
     WHERE message_fts MATCH ? AND +message_fts.rowid IN (${best.map(() => "?").join(", ")})`,
    [fts, ...best],
  );
  rows.sort((a, b) => best.indexOf(a.rid) - best.indexOf(b.rid));
  const shown = rows.map((r) => ({
    seq: r.seq,
    role: r.role,
    at: r.created_at,
    // The match can be in a pasted file.
    text: flat(!r.text.includes(MARK_START) && r.attached?.includes(MARK_START) ? r.attached : r.text),
  }));
  // A message can also match by its chat's title alone; it has nothing to show.
  return shown.filter((s) => s.text.includes(MARK_START)).slice(0, SNIPPETS);
}

function opening(db: SqlDriver, chatId: string): Snippet[] {
  const m = db.get<{ seq: number; role: Role; created_at: string | null; text: string }>(
    "SELECT seq, role, created_at, substr(text, 1, 200) AS text FROM message WHERE chat_id = ? ORDER BY seq LIMIT 1",
    [chatId],
  );
  return m ? [{ seq: m.seq, role: m.role, at: m.created_at, text: flat(m.text) }] : [];
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** Show matched words another way, such as `**bold**` in Markdown. */
export const markWith = (text: string, start: string, end = start) =>
  text.replaceAll(MARK_START, start).replaceAll(MARK_END, end);
