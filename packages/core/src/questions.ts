// Finds questions the owner keeps asking, by comparing three-letter pieces of their words.

const FILLER = new Set(
  "a about again all also am an and any are as at be been best but by can could did do does for from get give good had has have help how i if in into is it its just know like make many me might more most much my need no not of on one or other our over please should so some tell than that the their them then there these they thing this to too up us use very want was way we well what whats when where which while who why will with without would you your".split(
    " ",
  ),
);

/** The sentence that asks, or the first one if none does. */
export function mainQuestion(text: string): string | null {
  const parts = text
    .slice(0, 2000)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const found = parts.find((s) => s.endsWith("?")) ?? parts[0];
  return found && found.length <= 300 ? found : null;
}

/** A question's telling words, with endings cut so that "fastest" and "fast" agree. */
function keywords(text: string): string[] {
  const words = text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((w) => w.length > 1 && !FILLER.has(w)).map((w) => (w.length > 5 ? w.replace(/(est|ing|ed|er|es|s)$/, "") : w)))];
}

function trigrams(words: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) {
    const padded = ` ${w} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

interface Prepared<T> {
  item: T;
  words: string[];
  grams: Set<string>;
}

/** 0 to 1. Mostly how much of the shorter question is in the longer one, so extra detail costs little. */
function similarity(a: Prepared<unknown>, b: Prepared<unknown>): number {
  const [small, large] = a.grams.size <= b.grams.size ? [a.grams, b.grams] : [b.grams, a.grams];
  let shared = 0;
  for (const g of small) if (large.has(g)) shared++;
  if (shared === 0) return 0;
  return 0.7 * (shared / small.size) + 0.3 * (shared / (a.grams.size + b.grams.size - shared));
}

const ALIKE = 0.72;
const LEAST = 3;

export interface Cluster<T> {
  /** The shortest wording. */
  name: string;
  members: T[];
}

/** Groups of three or more questions that ask the same thing. The same input always gives the same groups. */
export function clusterQuestions<T extends { text: string }>(items: T[]): Cluster<T>[] {
  const groups: Prepared<T>[][] = [];
  const byWord = new Map<string, Set<number>>();
  for (const item of items) {
    const words = keywords(item.text);
    // One telling word is a subject, not a question.
    if (words.length < 2) continue;
    const p = { item, words, grams: trigrams(words) };
    const near = new Map<number, number>();
    for (const w of words) for (const g of byWord.get(w) ?? []) near.set(g, (near.get(g) ?? 0) + 1);
    let best = -1;
    let top = ALIKE;
    for (const [g, common] of near) {
      if (common < 2) continue;
      const group = groups[g] ?? [];
      const mean = group.reduce((n, m) => n + similarity(p, m), 0) / group.length;
      if (mean > top || (mean === top && best === -1)) {
        top = mean;
        best = g;
      }
    }
    if (best === -1) best = groups.push([]) - 1;
    groups[best]?.push(p);
    for (const w of words) byWord.set(w, (byWord.get(w) ?? new Set()).add(best));
  }
  return groups
    .filter((g) => g.length >= LEAST)
    .map((g) => {
      const members = g.map((p) => p.item);
      return { name: members.map((m) => m.text).reduce((a, b) => (b.length < a.length ? b : a)).slice(0, 160), members };
    });
}
