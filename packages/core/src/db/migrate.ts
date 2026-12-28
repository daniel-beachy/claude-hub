import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlDriver } from "./driver.ts";

export interface Migration {
  id: number;
  name: string;
  sql: string;
}

const FILE = /^(\d{3})-([a-z0-9-]+)\.sql$/;

/** The migrations shipped with this code, in order. */
export function loadMigrations(dir = join(import.meta.dirname, "migrations")): Migration[] {
  const migrations = readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .map((n) => {
      const m = FILE.exec(n);
      if (!m) throw new Error(`migration ${n} isn't named NNN-name.sql`);
      return { id: Number(m[1]), name: n.replace(/\.sql$/, ""), sql: readFileSync(join(dir, n), "utf8") };
    })
    .sort((a, b) => a.id - b.id);
  migrations.forEach((m, i) => {
    if (m.id === migrations[i - 1]?.id) throw new Error(`two migrations are numbered ${m.id}`);
  });
  return migrations;
}

/** Apply every migration that hasn't run yet, each in its own transaction. Returns the names applied. */
export function migrate(
  db: SqlDriver,
  { migrations = loadMigrations(), now = () => new Date() }: { migrations?: Migration[]; now?: () => Date } = {},
): string[] {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
  );
  const done = new Set(db.all<{ id: number }>("SELECT id FROM schema_migrations").map((r) => r.id));
  const known = new Set(migrations.map((m) => m.id));
  if ([...done].some((id) => !known.has(id))) {
    throw new Error("this database was made by a newer version of Claude Hub; update the code first");
  }
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.run("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)", [
        m.id,
        m.name,
        now().toISOString(),
      ]);
    });
    applied.push(m.name);
  }
  return applied;
}
