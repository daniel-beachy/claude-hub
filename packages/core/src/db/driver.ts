export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, unknown>;

/**
 * The only way core touches a database. Synchronous, like the engines behind it
 * (node:sqlite now, sql.js if there's ever a browser demo), so a transaction
 * can't be interleaved with another request's work.
 */
export interface SqlDriver {
  all<T = Row>(sql: string, params?: SqlValue[]): T[];
  get<T = Row>(sql: string, params?: SqlValue[]): T | undefined;
  run(sql: string, params?: SqlValue[]): { changes: number; lastInsertRowid: number };
  /** Run one or more statements with no parameters. */
  exec(sql: string): void;
  /** Run `fn` atomically; it rolls back if `fn` throws. Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T;
}

/** Shared BEGIN/COMMIT handling for drivers. */
export function createTransactionRunner(exec: (sql: string) => void) {
  let open = false;
  return function transaction<T>(fn: () => T): T {
    if (open) return fn();
    exec("BEGIN IMMEDIATE");
    open = true;
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error("a transaction must not be async");
      exec("COMMIT");
      return result;
    } catch (err) {
      exec("ROLLBACK");
      throw err;
    } finally {
      open = false;
    }
  };
}
