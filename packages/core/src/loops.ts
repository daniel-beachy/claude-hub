import type { SqlDriver } from "./db/driver.ts";
import { chatTable, PAGE } from "./search/search.ts";
import type { Source } from "./sources.ts";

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
  const from = `FROM loop l JOIN ${chatTable(options)} c ON c.id = l.chat_id LEFT JOIN project p ON p.id = c.project_id
    WHERE l.status IN (${statuses.map(() => "?").join(", ")})`;
  const rows = db.all<any>(
    `SELECT l.*, c.source, c.title, c.cwd, c.url, c.updated_at, p.name AS project ${from}
     ORDER BY l.rule_score DESC, c.updated_at DESC, c.id LIMIT ? OFFSET ?`,
    [...statuses, limit, offset],
  );
  return {
    total: db.get<{ n: number }>(`SELECT count(*) n ${from}`, statuses)?.n ?? 0,
    offset,
    loops: rows.map((r) => ({
      chatId: r.chat_id,
      source: r.source,
      title: r.title,
      project: r.project,
      cwd: r.cwd,
      url: r.url,
      updatedAt: r.updated_at,
      status: r.status,
      score: r.rule_score,
      reasons: JSON.parse(r.rule_reasons),
      summary: r.summary,
      nextStep: r.next_step,
      judgedBy: r.judged_by,
      judgedAt: r.judged_at,
      decidedAt: r.decided_at,
    })),
  };
}
