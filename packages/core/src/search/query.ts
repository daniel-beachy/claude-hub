import { SOURCES, type Source } from "../sources.ts";

/** Around a matched word in a snippet. Control characters, so no chat text can fake them. */
export const MARK_START = "\u0002";
export const MARK_END = "\u0003";

export interface SearchQuery {
  /** Words and phrases that must all be there. */
  include: string[];
  exclude: string[];
  /** The last word may still be half typed, so it also matches longer ones. */
  prefix: boolean;
  source?: Source;
  project?: string;
  /** ISO times: at or after, and before. */
  after?: string;
  before?: string;
  role?: "user" | "assistant";
  /** What was wrong with the query, in words for the person who typed it. */
  problems: string[];
}

const SOURCE_NAMES: Record<string, Source> = {
  ...Object.fromEntries(SOURCES.map((s) => [s, s])),
  claude: "claude_ai",
  "claude.ai": "claude_ai",
  code: "claude_code",
  "claude-code": "claude_code",
};
const TOKEN = /(-?)(?:([a-z]+):)?(?:"([^"]*)(?:"|$)|(\S+))/giy;

const MAX_TERMS = 32;

/** The index holds letters and digits only; a word without any can't be looked up. */
const searchable = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** Understands words, "phrases", -exclusions and filters. Never throws. */
export function parseQuery(text: string): SearchQuery {
  const q: SearchQuery = { include: [], exclude: [], prefix: false, problems: [] };
  const input = text.replaceAll(/[“”„]/g, '"');
  TOKEN.lastIndex = 0;
  for (let at = 0; at < input.length; ) {
    if (/\s/.test(input[at] ?? "")) {
      at++;
      continue;
    }
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(input);
    if (!m) {
      at++; // a lone filter name or quote
      continue;
    }
    at = TOKEN.lastIndex;
    const [whole, minus, key, phrase, word] = m;
    const value = (phrase ?? word ?? "").trim();
    if (key && !minus && addFilter(q, key.toLowerCase(), value)) continue;
    // Not a filter we know, like a time or a web address: search for all of it.
    const term = key ? whole.slice(minus ? 1 : 0).replaceAll('"', " ") : value;
    // "source:" with its value still to come is no word to look for.
    if (!searchable(term) || /^(source|project|role|after|before):$/i.test(term)) continue;
    if (q.include.length + q.exclude.length === MAX_TERMS) {
      q.problems.push(`only the first ${MAX_TERMS} words were used`);
      break;
    }
    if (minus) q.exclude.push(term);
    else {
      if (!q.include.includes(term)) q.include.push(term);
      q.prefix = phrase === undefined;
    }
  }
  return q;
}

function addFilter(q: SearchQuery, key: string, value: string): boolean {
  switch (key) {
    case "source": {
      const source = SOURCE_NAMES[value.toLowerCase()];
      if (source) q.source = source;
      else q.problems.push(`source: can be claude, gemini or code, not "${value}"`);
      return true;
    }
    case "project":
      if (value) q.project = value;
      return true;
    case "role": {
      const role = value.toLowerCase();
      if (role === "user" || role === "me") q.role = "user";
      else if (role === "assistant" || role === "claude" || role === "gemini") q.role = "assistant";
      else q.problems.push(`role: can be user or assistant, not "${value}"`);
      return true;
    }
    case "after":
    case "before": {
      const day = startOfDay(value);
      if (day) q[key] = day;
      else q.problems.push(`${key}: needs a date like 2026-10-31, not "${value}"`);
      return true;
    }
    default:
      return false;
  }
}

/** Midnight at the start of a day on this computer's clock, as UTC. Null if there's no such day. */
export function startOfDay(value: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d.toISOString() : null;
}

/** A quoted FTS5 string: nothing inside it is an operator. */
const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;

type Terms = Pick<SearchQuery, "include" | "exclude" | "prefix">;

function term(q: Terms, i: number, relaxed: boolean): string {
  const t = q.include[i] ?? "";
  if (!q.prefix || i < q.include.length - 1) return quote(t);
  // The index cuts endings off short words too: "NAS" becomes "na", and "na*" would find "nail".
  if (t.length <= 6 && /(s|ed|ing)$/i.test(t)) return quote(t);
  const shorter = relaxed ? [1, 2, 3, 4].filter((n) => t.length - n >= 5).map((n) => quote(t.slice(0, -n))) : [];
  return shorter.length > 0 ? `(${[`${quote(t)}*`, ...shorter].join(" OR ")})` : `${quote(t)}*`;
}

/** Any one of a query's words, in its loosest form. */
export const anyTerm = (q: Terms): string => q.include.map((_, i) => term(q, i, true)).join(" OR ");

/**
 * The FTS5 expression for a query, or null when it has no word to look for.
 *
 * The index keeps word stems, so "refinance" is stored as "refin" and the half
 * typed "refinanc" finds nothing. `relaxed` also accepts slightly shorter forms
 * of the last word; it's for when the plain expression finds nothing.
 */
export function toFts(q: Terms, relaxed = false): string | null {
  if (q.include.length === 0) return null;
  const must = q.include.map((_, i) => term(q, i, relaxed));
  const not = q.exclude.map(quote);
  return `(${must.join(" AND ")})${not.length > 0 ? ` NOT (${not.join(" OR ")})` : ""}`;
}

export const excludeToFts = (q: SearchQuery): string | null =>
  q.exclude.length > 0 ? q.exclude.map(quote).join(" OR ") : null;
