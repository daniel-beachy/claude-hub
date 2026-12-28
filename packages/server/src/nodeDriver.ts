import { chmodSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { createTransactionRunner, type SqlDriver } from "@claude-hub/core";

export interface NodeDatabase {
  driver: SqlDriver;
  close(): void;
}

/** SqlDriver over Node's built-in SQLite. `:memory:` works too. */
export function openNodeDatabase(path: string, options: { readOnly?: boolean } = {}): NodeDatabase {
  const readOnly = options.readOnly ?? false;
  const db = new DatabaseSync(path, { readOnly });
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (!readOnly && path !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    chmodSync(path, 0o600); // private chats: the owner's account only
  }
  // An import runs the same few statements thousands of times.
  const cache = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    let statement = cache.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      if (cache.size >= 200) cache.clear();
      cache.set(sql, statement);
    }
    return statement;
  };
  const driver: SqlDriver = {
    all: <T>(sql: string, params = [] as never[]) => prepare(sql).all(...params) as T[],
    get: <T>(sql: string, params = [] as never[]) => prepare(sql).get(...params) as T | undefined,
    run(sql, params = []) {
      const r = prepare(sql).run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    exec: (sql) => db.exec(sql),
    transaction: createTransactionRunner((sql) => db.exec(sql)),
  };
  return { driver, close: () => db.close() };
}
