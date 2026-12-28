import type { SqlDriver } from "./db/driver.ts";
import type { CoreDeps } from "./deps.ts";
import type { Role } from "./import/types.ts";
import { RULES, type RuleCode, titleWords } from "./loopRules.ts";
import { chatTable, PAGE } from "./search/search.ts";
import type { Source } from "./sources.ts";
import { truncate } from "./util/text.ts";

export const LOOP_STATUSES = ["candidate", "open", "done", "keep", "dropped"] as const;
export type LoopStatus = (typeof LOOP_STATUSES)[number];

export interface Loop {
  chatId: string;
  source: Source;
  title: string | null;
  project: string | null;
  cwd: string | null;
  url: string | null;
  updatedAt: string;
  status: LoopStatus;
  score: number;
  reasons: string[];
  /** The reasons in words, for the owner. */
  why: string[];
  summary: string | null;
  nextStep: string | null;
  judgedBy: string | null;
  judgedAt: string | null;
  decidedAt: string | null;
}

/** What's still hanging, as far as anyone has said: judged open, or kept by the owner. */
export const OPEN_STATUSES: LoopStatus[] = ["open", "keep"];

export function listLoops(
  db: SqlDriver,
  options: { statuses?: LoopStatus[]; limit?: number; offset?: number; visibleOnly?: boolean } = {},
): { total: number; offset: number; loops: Loop[] } {
  const statuses = options.statuses ?? OPEN_STATUSES;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? PAGE), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const from = `${loopFrom(options)} WHERE l.status IN (${statuses.map(() => "?").join(", ")})`;
  const rows = db.all<any>(
    `${LOOP_COLUMNS} ${from} ORDER BY l.rule_score DESC, c.updated_at DESC, c.id LIMIT ? OFFSET ?`,
    [...statuses, limit, offset],
  );
  return {
    total: db.get<{ n: number }>(`SELECT count(*) n ${from}`, statuses)?.n ?? 0,
    offset,
    loops: rows.map(toLoop),
  };
}

export function getLoop(db: SqlDriver, chatId: string, options: { visibleOnly?: boolean } = {}): Loop | null {
  const row = db.get<any>(`${LOOP_COLUMNS} ${loopFrom(options)} WHERE l.chat_id = ?`, [chatId]);
  return row ? toLoop(row) : null;
}

/** How many loops have each status. */
export function countLoops(db: SqlDriver): Record<LoopStatus, number> {
  const rows = db.all<{ status: LoopStatus; n: number }>("SELECT status, count(*) n FROM loop GROUP BY status");
  return Object.fromEntries(LOOP_STATUSES.map((s) => [s, rows.find((r) => r.status === s)?.n ?? 0])) as Record<LoopStatus, number>;
}

const LOOP_COLUMNS = "SELECT l.*, c.source, c.title, c.cwd, c.url, c.updated_at, p.name AS project";
const loopFrom = (options: { visibleOnly?: boolean }) =>
  `FROM loop l JOIN ${chatTable(options)} c ON c.id = l.chat_id LEFT JOIN project p ON p.id = c.project_id`;

function toLoop(r: any): Loop {
  const reasons: string[] = JSON.parse(r.rule_reasons);
  return {
    chatId: r.chat_id,
    source: r.source,
    title: r.title,
    project: r.project,
    cwd: r.cwd,
    url: r.url,
    updatedAt: r.updated_at,
    status: r.status,
    score: r.rule_score,
    reasons,
    why: reasons.map((code) => RULES[code as RuleCode]?.text ?? code),
    summary: r.summary,
    nextStep: r.next_step,
    judgedBy: r.judged_by,
    judgedAt: r.judged_at,
    decidedAt: r.decided_at,
  };
}

export class LoopError extends Error {}

export interface Verdict {
  verdict: "open" | "done";
  /** One line: what was left hanging, or how it ended. */
  summary?: string;
  /** One line: what would close it. */
  nextStep?: string;
}

const oneLine = (s: string | undefined) => truncate((s ?? "").replace(/\s+/g, " ").trim(), 300) || null;

/** Claude's verdict on a candidate, or a second look at one. The owner's own decision always stands. */
export function judgeLoop({ db, now }: CoreDeps, chatId: string, { verdict, summary, nextStep }: Verdict): Loop {
  const loop = getLoop(db, chatId);
  if (!loop) throw new LoopError("That chat isn't a loop candidate");
  if (loop.decidedAt) throw new LoopError(`The owner already decided this one: ${loop.status}`);
  if (verdict === "open" && (!oneLine(summary) || !oneLine(nextStep))) {
    throw new LoopError("An open loop needs a summary (what's hanging) and a next_step (what would close it)");
  }
  db.run("UPDATE loop SET status = ?, summary = ?, next_step = ?, judged_by = 'claude', judged_at = ? WHERE chat_id = ?", [
    verdict,
    oneLine(summary),
    verdict === "open" ? oneLine(nextStep) : null,
    now().toISOString(),
    chatId,
  ]);
  return getLoop(db, chatId) as Loop;
}

export const DECISIONS = ["done", "keep", "dropped"] as const;
export type Decision = (typeof DECISIONS)[number];

/**
 * The owner's call. Null takes it back. `by` is "claude" when a session passes
 * on what the owner said. Works on any chat, so a loop the rules missed can be kept.
 */
export function decideLoop({ db, now }: CoreDeps, chatId: string, decision: Decision | null, by: "owner" | "claude"): Loop | null {
  if (!db.get("SELECT 1 FROM chat WHERE id = ?", [chatId])) throw new LoopError("There's no chat with that ID");
  if (decision === null) {
    db.run(
      `UPDATE loop SET status = CASE WHEN judged_at IS NULL THEN 'candidate' ELSE 'open' END, decided_by = NULL, decided_at = NULL
       WHERE chat_id = ? AND decided_at IS NOT NULL`,
      [chatId],
    );
    // One the owner added by hand has nothing left to say.
    db.run("DELETE FROM loop WHERE chat_id = ? AND rules_version = 0 AND decided_at IS NULL", [chatId]);
    return getLoop(db, chatId);
  }
  db.run(
    `INSERT INTO loop (chat_id, rule_score, rule_reasons, rules_version, status, decided_by, decided_at) VALUES (?, 0, '[]', 0, ?, ?, ?)
     ON CONFLICT (chat_id) DO UPDATE SET status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at`,
    [chatId, decision, by, now().toISOString()],
  );
  return getLoop(db, chatId);
}

export interface CandidateExcerpt {
  chat_id: string;
  source: Source;
  title: string | null;
  project: string | null;
  folder: string | null;
  from: string;
  to: string;
  messages: number;
  reasons: string[];
  opening: string;
  /** The end of the chat, oldest first, without the opening. */
  ending: { message: number; who: Role; date: string | null; text: string }[];
  /** Later chats that mention the same things, which may have settled it. `last_word` is the owner's last message there. */
  later: { chat_id: string; title: string | null; date: string; scheduled: boolean; text: string; last_word: string | null }[];
}

/** How much of each part of a chat a judge gets to see. */
const EXCERPT = { opening: 500, message: 700, messages: 4, later: 3, laterText: 280 };

/** The next candidates for a Claude judge, strongest first. Judged ones leave the queue. */
export function loopCandidates(db: SqlDriver, options: { limit?: number; visibleOnly?: boolean } = {}): { waiting: number; candidates: CandidateExcerpt[] } {
  const { total, loops } = listLoops(db, { ...options, limit: Math.min(options.limit ?? 10, 25), statuses: ["candidate"] });
  return { waiting: total, candidates: loops.map((l) => excerpt(db, l, options)) };
}

function excerpt(db: SqlDriver, l: Loop, options: { visibleOnly?: boolean }): CandidateExcerpt {
  const c = db.get<any>("SELECT created_at, message_count FROM chat WHERE id = ?", [l.chatId]);
  const messages = db.all<{ seq: number; role: Role; created_at: string | null; text: string }>(
    `SELECT seq, role, created_at, text FROM message WHERE chat_id = ?1 AND (seq > ?2 OR seq = (
       SELECT min(seq) FROM message WHERE chat_id = ?1 AND role = 'user')) ORDER BY seq`,
    [l.chatId, c.message_count - 1 - EXCERPT.messages],
  );
  const opening = messages.find((m) => m.role === "user");
  return {
    chat_id: l.chatId,
    source: l.source,
    title: l.title,
    project: l.project,
    folder: l.cwd,
    from: c.created_at.slice(0, 10),
    to: l.updatedAt.slice(0, 10),
    messages: c.message_count,
    reasons: l.reasons,
    opening: middleOut(opening?.text ?? "", EXCERPT.opening),
    ending: messages
      .filter((m) => m !== opening)
      .map((m) => ({ message: m.seq, who: m.role, date: m.created_at?.slice(0, 10) ?? null, text: middleOut(m.text, EXCERPT.message) })),
    later: laterChats(db, l, messages.filter((m) => m.role === "user").slice(-2).map((m) => m.text).join(" "), options),
  };
}

/** Cut the middle: a message's start says what it's about, its end what it asks. */
function middleOut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4);
  return `${text.slice(0, head).trimEnd()} […] ${text.slice(text.length - (max - head)).trimStart()}`;
}

function laterChats(db: SqlDriver, l: Loop, lastWords: string, options: { visibleOnly?: boolean }): CandidateExcerpt["later"] {
  const words = [...new Set([...titleWords(l.title), ...titleWords(lastWords)])].slice(0, 12);
  if (words.length === 0) return [];
  const rows = db.all<{ id: string; title: string | null; scheduled: number; at: string; text: string }>(
    `SELECT c.id, c.title, c.scheduled, coalesce(m.created_at, c.updated_at) at, m.text
     FROM message_fts JOIN message m ON m.rid = message_fts.rowid JOIN ${chatTable(options)} c ON c.id = m.chat_id
     WHERE message_fts MATCH ? AND c.updated_at > ? AND c.id <> ? AND m.role <> 'agent'
     ORDER BY bm25(message_fts, 1.0, 2.0, 0.2) LIMIT 40`,
    // titleWords gives letters and digits only, so quoting is all the escaping these need.
    [words.map((w) => `"${w}"`).join(" OR "), l.updatedAt, l.chatId],
  );
  // One word in common, such as "months", is chance; two are a subject.
  const shared = (r: (typeof rows)[number]) => {
    const text = `${r.title ?? ""} ${r.text}`.toLowerCase();
    return words.filter((w) => text.includes(w)).length;
  };
  const seen = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!seen.has(r.id) && shared(r) >= Math.min(2, words.length)) seen.set(r.id, r);
  return [...seen.values()].slice(0, EXCERPT.later).map((r) => {
    const last = db.get<{ text: string }>("SELECT text FROM message WHERE chat_id = ? AND role = 'user' ORDER BY seq DESC LIMIT 1", [r.id])?.text;
    return {
      chat_id: r.id,
      title: r.title,
      date: r.at.slice(0, 10),
      scheduled: r.scheduled === 1,
      text: middleOut(r.text, EXCERPT.laterText),
      last_word: last && last !== r.text ? middleOut(last, EXCERPT.laterText) : null,
    };
  });
}
