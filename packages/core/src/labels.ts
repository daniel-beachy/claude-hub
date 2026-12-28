// Labels say what a chat is about and what came of it (PLAN §11). Rules add the
// first ones; Claude and the owner can add more, and theirs win over the rules'.
import type { SqlDriver, SqlValue } from "./db/driver.ts";
import type { CoreDeps } from "./deps.ts";
import type { Role } from "./import/types.ts";
import { titleWords } from "./loopRules.ts";
import { clusterQuestions, mainQuestion } from "./questions.ts";
import { chatTable, PAGE } from "./search/search.ts";
import type { Source } from "./sources.ts";
import { truncate } from "./util/text.ts";

export const LABEL_KINDS = ["area", "topic", "decision", "advice", "question", "idea", "saved"] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];
export type LabelBy = "rules" | "claude" | "owner";

/** Areas of life and the words that point to them. `config.json` can replace the whole list. */
export const DEFAULT_AREAS: Record<string, string[]> = {
  finances: ["tax", "taxes", "loan", "mortgage", "budget", "invest", "investment", "insurance", "refinance", "retirement", "salary", "fund"],
  career: ["job", "interview", "resume", "promotion", "manager", "coworker", "performance review", "meeting", "presentation", "career"],
  relationships: ["friend", "friends", "wife", "husband", "partner", "family", "parents", "wedding", "birthday", "gift"],
  health: ["doctor", "sleep", "exercise", "workout", "diet", "pain", "symptom", "symptoms", "vitamin", "medication", "running"],
  travel: ["trip", "travel", "flight", "hotel", "itinerary", "ferry", "packing", "touring", "passport", "bike"],
  home: ["house", "apartment", "furniture", "desk", "repair", "garden", "tomato", "compost", "plumbing", "paint", "kitchen"],
  cooking: ["recipe", "bake", "baking", "sourdough", "bread", "loaf", "dough", "stew", "cook", "cooking", "oven"],
  coding: ["code", "rust", "python", "javascript", "typescript", "sql", "sqlite", "compile", "bug", "function", "regex", "unit test", "git"],
  "home lab": ["proxmox", "nas", "vlan", "docker", "debian", "backup", "backups", "router", "homelab", "server", "raspberry"],
  learning: ["learn", "learning", "study", "course", "book", "practice", "language", "quiz"],
};

const DECIDED = /\b(I['’]?m going with|I['’]?ll go with|going with|let['’]?s (do|go with|use)|I['’]?ve decided|I decided|I chose|I picked|I['’]?ll take)\b/i;
const ADVISED = /\b(I['’]?d recommend|I recommend|my recommendation|I['’]?d go with|I['’]?d suggest|I suggest|my advice|the best (option|choice) (is|would be)|you should)\b/i;
const IDEA =
  /\b(I (just )?had an idea|(app|project|business|book|game|story) idea|idea for an?\b|what if (I|we) (built|build|made|make|started|start|wrote|write)|I (want|['’]?d like|would like|['’]?d love) to (build|make|create|start|write|design)|it (would|['’]?d) be (cool|fun|great|nice) (if|to))\b/i;

interface RuleLabel {
  kind: LabelKind;
  value: string;
  messageId: string | null;
  confidence: number;
}

interface LabelMessage {
  id: string;
  role: Role;
  text: string;
}

/** The first sentence that matches, outside code. */
function sentence(text: string, pattern: RegExp): string | null {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "\n").replaceAll("**", "");
  const found = prose.split(/(?<=[.!?])\s+|\n+/).find((s) => pattern.test(s));
  return found ? truncate(found.replace(/^[\s>*#-]+/, "").trim(), 200) : null;
}

export function areaOf(title: string | null, ownText: string, areas: Record<string, string[]>): { area: string; score: number } | null {
  let best: { area: string; score: number } | null = null;
  for (const [area, words] of Object.entries(areas)) {
    const usable = words.filter((w) => w.trim());
    if (usable.length === 0) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${usable.map((w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "giu");
    // Each word counts once per place, so one word repeated all chat long doesn't decide it.
    const kinds = (text: string) => new Set((text.match(pattern) ?? []).map((w) => w.toLowerCase())).size;
    const score = kinds(title ?? "") * 2 + kinds(ownText);
    if (score >= 2 && score > (best?.score ?? 0)) best = { area, score };
  }
  return best;
}

export function ruleLabels(title: string | null, messages: LabelMessage[], areas: Record<string, string[]>): RuleLabel[] {
  const out: RuleLabel[] = [];
  const own = messages.filter((m) => m.role === "user");
  const area = areaOf(title, own.map((m) => m.text).join("\n"), areas);
  if (area) out.push({ kind: "area", value: area.area, messageId: null, confidence: Math.min(0.9, 0.4 + area.score * 0.1) });

  let decided = false;
  for (const m of own) {
    const s = sentence(m.text, DECIDED);
    if (!s || s.endsWith("?")) continue;
    decided = true;
    out.push({ kind: "decision", value: s, messageId: m.id, confidence: 0.6 });
  }
  // Advice worth listing is advice nothing came of: the last recommendation in a chat with no decision.
  if (!decided) {
    for (const m of messages.toReversed()) {
      const s = m.role === "assistant" ? sentence(m.text, ADVISED) : null;
      if (!s) continue;
      out.push({ kind: "advice", value: s, messageId: m.id, confidence: 0.5 });
      break;
    }
  }
  for (const m of own) {
    const s = sentence(m.text, IDEA);
    if (!s) continue;
    out.push({ kind: "idea", value: s, messageId: m.id, confidence: 0.5 });
    break;
  }
  return out;
}

export interface LabelUpdate {
  chats: number;
  added: number;
  removed: number;
  clusters: number;
}

/** Work out the rules' labels again and bring the table in line. Labels by Claude or the owner stay. */
export function updateLabels(deps: CoreDeps, areas: Record<string, string[]> = DEFAULT_AREAS): LabelUpdate {
  const { db } = deps;
  const chats = db.all<{ id: string; title: string | null; created_at: string }>(
    "SELECT id, title, created_at FROM chat WHERE scheduled = 0 ORDER BY created_at, id",
  );
  const want = new Map<string, { chatId: string } & RuleLabel>();
  const key = (chatId: string, l: { kind: string; value: string; messageId: string | null }) => JSON.stringify([chatId, l.kind, l.value, l.messageId]);
  const others = db.all<{ chat_id: string; kind: string; message_id: string | null }>("SELECT chat_id, kind, message_id FROM label WHERE added_by <> 'rules'");
  // Someone's own word on a chat's area, or on one message, replaces the rules' guess.
  const settled = new Set(others.map((o) => JSON.stringify([o.chat_id, o.kind, o.kind === "area" ? null : o.message_id])));
  const wantLabel = (chatId: string, l: RuleLabel) => {
    if (!settled.has(JSON.stringify([chatId, l.kind, l.kind === "area" ? null : l.messageId]))) want.set(key(chatId, l), { chatId, ...l });
  };

  const questions: { chatId: string; messageId: string; text: string }[] = [];
  for (const c of chats) {
    const messages = db.all<LabelMessage>("SELECT id, role, text FROM message WHERE chat_id = ? ORDER BY seq", [c.id]);
    for (const l of ruleLabels(c.title, messages, areas)) wantLabel(c.id, l);
    const first = messages.find((m) => m.role === "user" && m.text);
    const text = first && mainQuestion(first.text);
    if (first && text) questions.push({ chatId: c.id, messageId: first.id, text });
  }
  const clusters = clusterQuestions(questions);
  for (const { name, members } of clusters) {
    for (const m of members) wantLabel(m.chatId, { kind: "question", value: name, messageId: m.messageId, confidence: 0.6 });
  }

  let added = 0;
  let removed = 0;
  db.transaction(() => {
    for (const l of db.all<any>("SELECT id, chat_id, kind, value, message_id FROM label WHERE added_by = 'rules'")) {
      if (!want.delete(key(l.chat_id, { ...l, messageId: l.message_id }))) removed += db.run("DELETE FROM label WHERE id = ?", [l.id]).changes;
    }
    for (const l of want.values()) {
      insertLabel(deps, l.chatId, { ...l, by: "rules" });
      added++;
    }
  });
  return { chats: chats.length, added, removed, clusters: clusters.length };
}

function insertLabel({ db, now, newId }: CoreDeps, chatId: string, l: { kind: LabelKind; value: string; messageId: string | null; confidence: number | null; by: LabelBy }): void {
  db.run("INSERT INTO label (id, chat_id, kind, value, message_id, added_by, confidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
    newId(),
    chatId,
    l.kind,
    l.value,
    l.messageId,
    l.by,
    l.confidence,
    now().toISOString(),
  ]);
}

export class LabelError extends Error {}

/** Add a label by hand. It takes the place of the rules' one for the same thing. */
export function labelChat(
  deps: CoreDeps,
  chatId: string,
  l: { kind: LabelKind; value: string; seq?: number; confidence?: number; by: "claude" | "owner" },
): void {
  const { db } = deps;
  let value = truncate(l.value.replace(/\s+/g, " ").trim(), 300);
  if (!value) throw new LabelError("A label needs a value");
  const messageId = l.seq === undefined ? null : (db.get<{ id: string }>("SELECT id FROM message WHERE chat_id = ? AND seq = ?", [chatId, l.seq])?.id ?? null);
  if (l.seq !== undefined && !messageId) throw new LabelError(`That chat has no message ${l.seq}`);
  db.transaction(() => {
    if (l.kind === "area") {
      // A chat is counted under one area, and the owner's word is the last.
      const owners = db.get<{ value: string }>("SELECT value FROM label WHERE chat_id = ? AND kind = 'area' AND added_by = 'owner'", [chatId]);
      if (owners && l.by !== "owner") throw new LabelError(`The owner put this chat under ${owners.value}`);
      // "Cooking" typed by hand is the "cooking" that's there already.
      value = areasInUse(db).find((a) => a.toLowerCase() === value.toLowerCase()) ?? value;
      db.run("DELETE FROM label WHERE chat_id = ? AND kind = 'area'", [chatId]);
    } else db.run("DELETE FROM label WHERE chat_id = ? AND kind = ? AND (value = ? OR (added_by = 'rules' AND message_id IS ?))", [chatId, l.kind, value, messageId]);
    insertLabel(deps, chatId, { kind: l.kind, value, messageId, confidence: l.confidence ?? null, by: l.by });
  });
}

export interface LabelRow {
  chatId: string;
  source: Source;
  title: string | null;
  date: string;
  kind: LabelKind;
  value: string;
  seq: number | null;
  by: LabelBy;
}

export function listLabels(
  db: SqlDriver,
  options: { chatId?: string; kind?: LabelKind; by?: LabelBy; limit?: number; offset?: number; visibleOnly?: boolean } = {},
): { total: number; offset: number; labels: LabelRow[] } {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? PAGE), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const where: string[] = ["1"];
  const params: SqlValue[] = [];
  for (const [column, value] of [["chat_id", options.chatId], ["kind", options.kind], ["added_by", options.by]] as const) {
    if (value === undefined) continue;
    where.push(`l.${column} = ?`);
    params.push(value);
  }
  const from = `FROM label l JOIN ${chatTable(options)} c ON c.id = l.chat_id LEFT JOIN message m ON m.id = l.message_id WHERE ${where.join(" AND ")}`;
  const rows = db.all<any>(
    `SELECT l.*, c.source, c.title, coalesce(m.created_at, c.updated_at) date, m.seq ${from}
     ORDER BY date DESC, l.id LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return {
    total: db.get<{ n: number }>(`SELECT count(*) n ${from}`, params)?.n ?? 0,
    offset,
    labels: rows.map((r) => ({ chatId: r.chat_id, source: r.source, title: r.title, date: r.date, kind: r.kind, value: r.value, seq: r.seq, by: r.added_by })),
  };
}

/** Every area in use, the most common first. */
export const areasInUse = (db: SqlDriver): string[] =>
  db.all<{ value: string }>("SELECT value FROM label WHERE kind = 'area' GROUP BY value ORDER BY count(*) DESC, value").map((r) => r.value);

/** Ideas that no note mentions and nobody marked as saved. */
export function unsavedIdeas(db: SqlDriver, options: { visibleOnly?: boolean } = {}): LabelRow[] {
  const marked = new Set(db.all<{ chat_id: string }>("SELECT chat_id FROM label WHERE kind = 'saved'").map((r) => r.chat_id));
  const out: LabelRow[] = [];
  for (let offset = 0; ; offset += 100) {
    const { labels, total } = listLabels(db, { ...options, kind: "idea", limit: 100, offset });
    out.push(...labels.filter((l) => !marked.has(l.chatId) && !isNoted(db, `${l.title ?? ""} ${l.value}`)));
    if (offset + 100 >= total) return out;
  }
}

/** Does one note hold most of these words? */
function isNoted(db: SqlDriver, text: string): boolean {
  const words = titleWords(text).slice(0, 10);
  if (words.length === 0) return false;
  const need = Math.max(2, Math.ceil(words.length / 2));
  const notes = db.all<{ text: string }>(
    "SELECT n.title || ' ' || n.text AS text FROM note_fts JOIN note n ON n.rid = note_fts.rowid WHERE note_fts MATCH ? ORDER BY bm25(note_fts) LIMIT 5",
    [words.map((w) => `"${w}"`).join(" OR ")],
  );
  return notes.some((n) => words.filter((w) => n.text.toLowerCase().includes(w)).length >= need);
}
