import { parseQuery } from "@claude-hub/core/query";

const WORD = "[\\p{L}\\p{N}]";
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Roughly what the index does: "feeding", "feeds" and "feed" are one word. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ies|ing|ed|es|e|s|y)$/i, "") : w);

/** Finds a query's words in a text the way the search does, near enough to mark them. Null if there are none. */
export function highlighter(query: string): RegExp | null {
  const q = parseQuery(query);
  const terms = q.include.flatMap((term) => {
    const words = term.match(new RegExp(`${WORD}+`, "gu")) ?? [];
    if (words.length === 0) return [];
    const forms = words.map((w, i) => {
      const exact = escapeRegex(w);
      const s = stem(w);
      const last = i === words.length - 1;
      const rest = last && q.prefix && term === q.include.at(-1) ? `${WORD}*` : "";
      return s.length >= 3 ? `(?:${exact}${rest}|${escapeRegex(s)}(?:ies|ing|ed|es|e|s|y)?(?!${WORD}))` : `${exact}${rest}`;
    });
    return [`${forms.join("[^\\p{L}\\p{N}]+")}`];
  });
  if (terms.length === 0) return null;
  return new RegExp(`(?<!${WORD})(?:${terms.join("|")})(?!${WORD})`, "giu");
}

/** Cut a text into plain and matching pieces. */
export function split(text: string, find: RegExp | null): { text: string; hit: boolean }[] {
  if (!find) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(find)) {
    if (m[0] === "") continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}
