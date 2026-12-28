import type { SqlDriver } from "./db/driver.ts";

export interface HiddenConfig {
  /** Project names or IDs. */
  hiddenProjects: string[];
  /** Chat IDs, for the many chats whose project isn't known. */
  hiddenChats: string[];
}

/** Make the database hide exactly what the config says. Writes only when something changed. */
export function applyHidden(db: SqlDriver, { hiddenProjects, hiddenChats }: HiddenConfig): void {
  const want = [
    ...hiddenProjects.map((value) => ["project", value.trim()] as const),
    ...hiddenChats.map((value) => ["chat", value.trim()] as const),
  ].filter(([, value]) => value !== "");
  const key = (kind: string, value: string) => `${kind}\n${value.toLowerCase()}`;
  const have = db.all<{ kind: string; value: string }>("SELECT kind, value FROM hidden").map((h) => key(h.kind, h.value));
  const wanted = new Set(want.map(([kind, value]) => key(kind, value)));
  if (have.length === wanted.size && have.every((h) => wanted.has(h))) return;
  db.transaction(() => {
    db.run("DELETE FROM hidden");
    for (const [kind, value] of want) db.run("INSERT OR IGNORE INTO hidden (kind, value) VALUES (?, ?)", [kind, value]);
  });
}

export interface HiddenReport {
  hidden: number;
  /** Chats that might belong to a hidden project, for all anyone knows. */
  unknownProject: number;
  /** Hidden names or IDs that match nothing: probably a typo, so they protect nothing. */
  unmatched: string[];
}

/** For the owner's own eyes: it names what's hidden. Null when nothing is. */
export function hiddenReport(db: SqlDriver): HiddenReport | null {
  const rules = db.all<{ kind: string; value: string }>("SELECT kind, value FROM hidden ORDER BY kind, value");
  if (rules.length === 0) return null;
  const count = (sql: string) => db.get<{ n: number }>(sql)?.n ?? 0;
  const matches = (r: { kind: string; value: string }) =>
    r.kind === "chat"
      ? db.get("SELECT 1 FROM chat WHERE ? COLLATE NOCASE IN (id, source_id)", [r.value])
      : (db.get("SELECT 1 FROM project WHERE name = ?1 COLLATE NOCASE OR ?1 COLLATE NOCASE IN (id, source_id)", [r.value]) ??
        db.get("SELECT 1 FROM chat WHERE instr(lower('/' || cwd || '/'), lower('/' || ? || '/')) > 0", [r.value]));
  return {
    hidden: count("SELECT (SELECT count(*) FROM chat) - (SELECT count(*) FROM visible_chat) n"),
    unknownProject: rules.some((r) => r.kind === "project")
      ? count("SELECT count(*) n FROM visible_chat WHERE project_id IS NULL AND source <> 'claude_code'")
      : 0,
    unmatched: rules.filter((r) => !matches(r)).map((r) => r.value),
  };
}
