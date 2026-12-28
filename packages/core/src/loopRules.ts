// Finds chats that were probably left mid-thread (PLAN §8, stage 1). Local and
// deterministic: a Claude session then judges what these rules flag.
import type { SqlDriver } from "./db/driver.ts";
import type { CoreDeps } from "./deps.ts";
import type { Role } from "./import/types.ts";
import type { Source } from "./sources.ts";

/** Raise this when a rule, weight or threshold changes. */
export const RULES_VERSION = 1;

/** The texts are shown to the owner. */
export const RULES = {
  LAST_FROM_USER: { weight: 3, text: "ends on your message, unanswered" },
  DEFERRED: { weight: 3, text: "you put it off" },
  PLAN_UNSTARTED: { weight: 2, text: "stops at a plan nobody reported back on" },
  ENDS_WITH_OFFER: { weight: 1.5, text: "ends on an offer or a question to you" },
  OPEN_QUESTION: { weight: 1, text: "you asked, and were asked something back" },
  NO_FOLLOW_UP: { weight: 0.4, text: "no later chat on the subject" },
  NOT_SAVED: { weight: 0.4, text: "nothing on it in your notes" },
  ENDED_WITH_THANKS: { weight: -3, text: "you signed off" },
} as const;
export type RuleCode = keyof typeof RULES;

const THRESHOLD = 2;
const WINDOW_DAYS = 548; // 18 months
/** A chat touched this recently may simply not be finished. */
const FRESH_DAYS = 1;
const DAY = 86_400_000;

const OFFER =
  /\b(want me to|would you like|should I|shall (we|I)|do you want|(I can|I could|happy to|let me know if)\b[^.?!\n]{0,80}\bif you('d)? (like|want))\b/i;
const WHEN = "(later|tomorrow|tonight|this (weekend|evening)|next (week|month|time|weekend|year))";
const DEFERRAL = [
  new RegExp(`\\b(I['’]?ll|I will|let me|I['’]?m going to|I need to|I have to|we['’]?ll|let['’]?s)\\b[^.?!\\n]{0,80}\\b${WHEN}\\b`, "i"),
  /\b(come|get|circle) back to (this|it|that|you)\b/i,
  /\bI['’]?ll think (about|on|it over)\b|\blet me (think|check|see|ask|look into|find out|sleep on)\b/i,
  // "Remind me what X was" is a question, not a deferral.
  /\bremind me (to|later|tomorrow|tonight|next|in|on|about)\b/i,
  new RegExp(`^\\W*(maybe |not now,? |some other time|)${WHEN}\\b`, "i"),
];
const THANKS = /\b(thanks|thank you|thx|perfect|that['’]?s (all|it|what I needed)|that works|got it|done|great|awesome|all set|solved|fixed)\b/i;

export interface RuleMessage {
  role: Role;
  text: string;
}

export interface Scored {
  score: number;
  reasons: RuleCode[];
}

/** What a chat's own words say. `extra` holds signals that need the rest of the archive. */
export function scoreChat(messages: RuleMessage[], source: Source, ageDays: number, extra: RuleCode[] = []): Scored {
  const last = messages.at(-1);
  const reasons: RuleCode[] = [];
  if (!last || messages.length < 2) return { score: 0, reasons };
  const weights = new Map<RuleCode, number>();
  const add = (code: RuleCode, factor = 1) => weights.set(code, RULES[code].weight * factor);

  const own = messages.filter((m) => m.role === "user");
  const lastOwn = own.at(-1)?.text ?? "";
  // One question and one answer is how most lookups look; what the reply ends on says little then.
  const brief = messages.length <= 2 ? 0.5 : 1;

  if (last.role === "user") add("LAST_FROM_USER");
  if (own.slice(-2).some((m) => DEFERRAL.some((d) => d.test(m.text)))) add("DEFERRED");
  if (last.role === "assistant") {
    const ending = last.text.trim().split(/\n\s*\n/).at(-1) ?? "";
    const offers = OFFER.test(ending);
    const asks = /\?[\s*_)"'”’]*$/.test(ending);
    // Gemini closes nearly every reply with an offer, so there it means less.
    if (offers || asks) add("ENDS_WITH_OFFER", brief * (source === "gemini" ? 0.5 : 1));
    if (asks && !offers && lastOwn.includes("?")) add("OPEN_QUESTION", brief);
    if (hasPlan(last.text)) add("PLAN_UNSTARTED", brief);
  }
  // Signing off: a short message with a word of thanks and no new question.
  if (lastOwn.length < 160 && THANKS.test(lastOwn) && !lastOwn.includes("?")) add("ENDED_WITH_THANKS");
  // The other signals only strengthen one that's already there.
  if ([...weights.values()].some((w) => w > 0)) for (const code of extra) add(code);

  const sum = [...weights.values()].reduce((a, b) => a + b, 0);
  // Half a year counts in full; after that a chat slowly loses up to 30%.
  const decay = 1 - 0.3 * Math.min(1, Math.max(0, (ageDays - 182) / (WINDOW_DAYS - 182)));
  return { score: Math.round(sum * decay * 100) / 100, reasons: [...weights.keys()] };
}

/** At least three numbered steps, or an unticked checklist. */
function hasPlan(text: string): boolean {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  return (prose.match(/^\s*(?:\*\*)?\d{1,2}[.)]\s+\S/gm) ?? []).length >= 3 || (prose.match(/^\s*[-*] \[ \]/gm) ?? []).length >= 2;
}

const STOP = new Set(
  "about after again another before best between build change check compare could create does doing done draft explain find fixing from give good have help here into just keep make making more most much need question should show some than that their them then there these thing this through using versus want week what when where which while will with would write your".split(
    " ",
  ),
);
/** The words of a title or message that say what it's about. */
export function titleWords(title: string | null): string[] {
  const words = (title ?? "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  return [...new Set(words)].filter((w) => !STOP.has(w));
}

interface Candidate {
  id: string;
  source: Source;
  title: string | null;
  updated_at: string;
  status: string | null;
  judged_at: string | null;
  decided_at: string | null;
}

export interface LoopUpdate {
  checked: number;
  candidates: number;
  added: number;
  removed: number;
}

/** Score every recent chat and bring the `loop` table in line. The owner's decisions are never touched. */
export function updateLoops({ db, now }: CoreDeps): LoopUpdate {
  const at = now().getTime();
  const since = new Date(at - WINDOW_DAYS * DAY).toISOString();
  const until = new Date(at - FRESH_DAYS * DAY).toISOString();
  const chats = db.all<Candidate>(
    `SELECT c.id, c.source, c.title, c.updated_at, l.status, l.judged_at, l.decided_at
     FROM chat c LEFT JOIN loop l ON l.chat_id = c.id
     WHERE c.updated_at BETWEEN ? AND ? AND c.message_count >= 2 AND c.scheduled = 0
       -- One the owner deleted at the source is settled; Claude Code cleans up by itself.
       AND (c.gone_at IS NULL OR c.source = 'claude_code')
     ORDER BY c.id`,
    [since, until],
  );
  const signals = archiveSignals(db);
  const flagged = new Map<string, Scored>();
  for (const c of chats) {
    if (c.decided_at) continue;
    const messages = db
      .all<RuleMessage>("SELECT role, text FROM message WHERE chat_id = ? ORDER BY seq DESC LIMIT 12", [c.id])
      .reverse();
    const scored = scoreChat(messages, c.source, (at - Date.parse(c.updated_at)) / DAY, signals(c));
    if (scored.score >= THRESHOLD) flagged.set(c.id, scored);
  }

  const result: LoopUpdate = { checked: chats.length, candidates: 0, added: 0, removed: 0 };
  db.transaction(() => {
    const seen = new Map(chats.map((c) => [c.id, c]));
    for (const [id, s] of flagged) {
      const c = seen.get(id);
      // Messages after Claude's verdict make it out of date.
      const stale = c?.judged_at && c.updated_at > c.judged_at;
      if (!c?.status) result.added++;
      db.run(
        `INSERT INTO loop (chat_id, rule_score, rule_reasons, rules_version) VALUES (?, ?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET rule_score = excluded.rule_score,
           rule_reasons = excluded.rule_reasons, rules_version = excluded.rules_version`,
        [id, s.score, JSON.stringify(s.reasons), RULES_VERSION],
      );
      if (stale) {
        db.run("UPDATE loop SET status = 'candidate', summary = NULL, next_step = NULL, judged_by = NULL, judged_at = NULL WHERE chat_id = ?", [id]);
      }
    }
    // Drop candidates the rules no longer flag, and verdicts on chats that have since come to an end.
    for (const l of db.all<{ chat_id: string; judged_at: string | null; updated_at: string }>(
      "SELECT l.chat_id, l.judged_at, c.updated_at FROM loop l JOIN chat c ON c.id = l.chat_id WHERE l.decided_at IS NULL",
    )) {
      if (flagged.has(l.chat_id) || (l.judged_at && l.updated_at <= l.judged_at)) continue;
      if (l.updated_at > until) continue; // in use right now: wait
      result.removed += db.run("DELETE FROM loop WHERE chat_id = ?", [l.chat_id]).changes;
    }
    result.candidates = db.get<{ n: number }>("SELECT count(*) n FROM loop WHERE status = 'candidate'")?.n ?? 0;
  });
  return result;
}

/** The signals that compare a chat with later chats and with the notes, by its title's two rarest words. */
function archiveSignals(db: SqlDriver): (c: Candidate) => RuleCode[] {
  const byWord = new Map<string, { id: string; at: string }[]>();
  for (const c of db.all<{ id: string; title: string | null; at: string }>("SELECT id, title, updated_at at FROM chat")) {
    for (const w of titleWords(c.title)) {
      const list = byWord.get(w);
      if (list) list.push(c);
      else byWord.set(w, [c]);
    }
  }
  const haveNotes = db.get("SELECT 1 FROM note LIMIT 1") !== undefined;
  return (c) => {
    const words = titleWords(c.title)
      .sort((a, b) => (byWord.get(a)?.length ?? 0) - (byWord.get(b)?.length ?? 0))
      .slice(0, 2);
    const [first, ...others] = words;
    if (first === undefined) return [];
    const out: RuleCode[] = [];
    const later = (byWord.get(first) ?? []).filter((o) => o.at > c.updated_at && o.id !== c.id);
    if (!later.some((o) => others.every((w) => byWord.get(w)?.some((x) => x.id === o.id)))) out.push("NO_FOLLOW_UP");
    // titleWords holds letters and digits only, so quoting is all the escaping these need.
    if (haveNotes && !db.get("SELECT 1 FROM note_fts WHERE note_fts MATCH ? LIMIT 1", [words.map((w) => `"${w}"`).join(" AND ")])) {
      out.push("NOT_SAVED");
    }
    return out;
  };
}
