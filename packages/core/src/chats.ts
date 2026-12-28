import type { SqlDriver } from "./db/driver.ts";
import type { Role } from "./import/types.ts";
import type { SearchQuery } from "./search/query.ts";
import { chatFilters, chatTable, PAGE } from "./search/search.ts";
import type { Source } from "./sources.ts";

export interface ChatInfo {
  id: string;
  source: Source;
  title: string | null;
  summary: string | null;
  project: { id: string; name: string; link: "inferred" | "owner" } | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  charCount: number;
  scheduled: boolean;
  archived: boolean;
  cwd: string | null;
  gitBranch: string | null;
  url: string | null;
  goneAt: string | null;
}

export interface ChatMessage {
  seq: number;
  role: Role;
  at: string | null;
  text: string;
  attachments: string[];
}

export interface ChatPage {
  chat: ChatInfo;
  messages: ChatMessage[];
  /** Where to go on reading, or null at the end. `char` is set inside a very long message. */
  next: { from: number; char: number } | null;
}

export interface ReadOptions {
  from?: number;
  /** Start this many characters into the first message. */
  char?: number;
  limit?: number;
  maxChars?: number;
}

/** Find a chat by its full ID, its source's own ID, or a beginning only one chat has. */
export function resolveChatId(db: SqlDriver, given: string, options: { visibleOnly?: boolean } = {}): string | null {
  const chat = chatTable(options);
  const exact = db.get<{ id: string }>(`SELECT id FROM ${chat} WHERE id = ? OR source_id = ? ORDER BY id = ? DESC`, [given, given, given]);
  if (exact) return exact.id;
  if (given.length < 6) return null;
  const like = `${given.replace(/[\\%_]/g, "\\$&")}%`;
  const found = db.all<{ id: string }>(`SELECT id FROM ${chat} WHERE id LIKE ? ESCAPE '\\' OR source_id LIKE ? ESCAPE '\\' LIMIT 2`, [like, like]);
  return found.length === 1 ? (found[0]?.id ?? null) : null;
}

export function getChatInfo(db: SqlDriver, id: string): ChatInfo | null {
  const c = db.get<any>(
    "SELECT c.*, p.name AS project_name FROM chat c LEFT JOIN project p ON p.id = c.project_id WHERE c.id = ?",
    [id],
  );
  if (!c) return null;
  return {
    id: c.id,
    source: c.source,
    title: c.title,
    summary: c.summary,
    project: c.project_id ? { id: c.project_id, name: c.project_name, link: c.project_link } : null,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    messageCount: c.message_count,
    charCount: c.char_count,
    scheduled: c.scheduled === 1,
    archived: c.archived === 1,
    cwd: c.cwd,
    gitBranch: c.git_branch,
    url: c.url,
    goneAt: c.gone_at,
  };
}

export const CHAT_SORTS = { updated: "c.updated_at DESC", created: "c.created_at DESC", size: "c.char_count DESC" };

export interface ListOptions extends Pick<SearchQuery, "source" | "project" | "after" | "before"> {
  sort?: keyof typeof CHAT_SORTS;
  limit?: number;
  offset?: number;
  visibleOnly?: boolean;
}

/** Chats last active in a period, newest or longest first. */
export function listChats(db: SqlDriver, options: ListOptions = {}): { total: number; offset: number; chats: ChatInfo[] } {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? PAGE), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const f = chatFilters(options, "c.updated_at");
  const from = `FROM ${chatTable(options)} c LEFT JOIN project p ON p.id = c.project_id WHERE 1${f.sql}`;
  const rows = db.all<{ id: string }>(
    `SELECT c.id ${from} ORDER BY ${CHAT_SORTS[options.sort ?? "updated"]}, c.id LIMIT ? OFFSET ?`,
    [...f.params, limit, offset],
  );
  return {
    total: db.get<{ n: number }>(`SELECT count(*) n ${from}`, f.params)?.n ?? 0,
    offset,
    chats: rows.flatMap((r) => getChatInfo(db, r.id) ?? []),
  };
}

/** Read a chat from message `from`, stopping at a number of messages or characters. */
export function readChat(db: SqlDriver, id: string, options: ReadOptions = {}): ChatPage | null {
  const chat = getChatInfo(db, id);
  if (!chat) return null;
  const from = Math.max(0, Math.trunc(options.from ?? 0));
  const limit = Math.max(1, Math.trunc(options.limit ?? Number.MAX_SAFE_INTEGER));
  let budget = Math.max(1, options.maxChars ?? Number.POSITIVE_INFINITY);
  let char = Math.max(0, Math.trunc(options.char ?? 0));

  const rows = db.all<{ seq: number; role: Role; created_at: string | null; text: string; attachment_names: string | null }>(
    "SELECT seq, role, created_at, text, attachment_names FROM message WHERE chat_id = ? AND seq >= ? ORDER BY seq LIMIT ?",
    [id, from, limit],
  );
  const messages: ChatMessage[] = [];
  let next: ChatPage["next"] = null;
  for (const r of rows) {
    const text = r.text.slice(char);
    const fits = text.length <= budget;
    // Always show something: a message longer than the whole budget comes in pieces.
    if (!fits && messages.length > 0) {
      next = { from: r.seq, char: 0 };
      break;
    }
    // Don't cut an emoji in half.
    const cut = /[\ud800-\udbff]/.test(text[budget - 1] ?? "") ? budget + 1 : budget;
    const shown = fits ? text : text.slice(0, cut);
    messages.push({
      seq: r.seq,
      role: r.role,
      at: r.created_at,
      text: shown,
      attachments: r.attachment_names ? JSON.parse(r.attachment_names) : [],
    });
    if (!fits) {
      next = { from: r.seq, char: char + shown.length };
      break;
    }
    budget -= text.length;
    char = 0;
  }
  const last = messages.at(-1);
  if (!next && last && last.seq + 1 < chat.messageCount) next = { from: last.seq + 1, char: 0 };
  return { chat, messages, next };
}

export function speaker(role: Role, source: Source): string {
  if (role === "user") return "You";
  if (role === "agent") return "Another agent";
  return source === "gemini" ? "Gemini" : "Claude";
}

export const SOURCE_LABELS: Record<Source, string> = {
  claude_ai: "claude.ai",
  gemini: "Gemini",
  claude_code: "Claude Code",
};

/** A chat page as Markdown, for a terminal or another Claude session. */
export function chatToMarkdown({ chat, messages, next }: ChatPage): string {
  const facts = [
    SOURCE_LABELS[chat.source],
    chat.project && `project ${chat.project.name}${chat.project.link === "inferred" ? " (inferred)" : ""}`,
    `${chat.createdAt.slice(0, 10)} to ${chat.updatedAt.slice(0, 10)}`,
    `${chat.messageCount} messages`,
    chat.cwd,
    chat.url,
    chat.goneAt && `no longer in the source since ${chat.goneAt.slice(0, 10)}`,
  ].filter(Boolean);
  const body = messages.map((m) => {
    const files = m.attachments.length > 0 ? `\n\n[Attached: ${m.attachments.join(", ")}]` : "";
    return `**${speaker(m.role, chat.source)}:** ${m.text}${files}`;
  });
  const more = next ? [`_More: continue from message ${next.from}${next.char ? `, character ${next.char}` : ""}._`] : [];
  return [`# ${chat.title ?? "Untitled chat"}`, `${facts.join(" · ")}\nID: ${chat.id}`, ...body, ...more].join("\n\n");
}
