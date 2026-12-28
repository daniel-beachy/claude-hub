import type { SqlDriver } from "./db/driver.ts";
import { type LabelRow, listLabels, unsavedIdeas } from "./labels.ts";
import type { Source } from "./sources.ts";
import { type Stats, stats } from "./stats.ts";

export interface Insights {
  months: Stats["months"];
  /** Chats per area and month they began; `area` is null for chats nothing placed. */
  areas: { month: string; area: string | null; chats: number }[];
  questions: { question: string; chats: { id: string; source: Source; title: string | null; date: string }[] }[];
  decisions: { total: number; latest: LabelRow[] };
  advice: { total: number; latest: LabelRow[] };
  ideas: LabelRow[];
}

export function insights(db: SqlDriver): Insights {
  const areas = db.all<Insights["areas"][number]>(
    `SELECT substr(c.created_at, 1, 7) month, l.value area, count(DISTINCT c.id) chats
     FROM chat c LEFT JOIN label l ON l.chat_id = c.id AND l.kind = 'area'
     WHERE c.scheduled = 0 GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  const asked = db.all<{ value: string; id: string; source: Source; title: string | null; date: string }>(
    `SELECT l.value, c.id, c.source, c.title, c.created_at date FROM label l JOIN chat c ON c.id = l.chat_id
     WHERE l.kind = 'question' ORDER BY c.created_at, c.id`,
  );
  const questions = new Map<string, Insights["questions"][number]>();
  for (const { value, ...chat } of asked) {
    const q = questions.get(value) ?? { question: value, chats: [] };
    q.chats.push(chat);
    questions.set(value, q);
  }
  const latest = (kind: "decision" | "advice") => {
    const r = listLabels(db, { kind, limit: 50 });
    return { total: r.total, latest: r.labels };
  };
  return {
    months: stats(db).months,
    areas,
    questions: [...questions.values()].sort((a, b) => b.chats.length - a.chats.length || (a.question < b.question ? -1 : 1)),
    decisions: latest("decision"),
    advice: latest("advice"),
    ideas: unsavedIdeas(db),
  };
}
