import { Worker } from "node:worker_threads";
import { SQL_VIEWS, type SqlRows } from "@claude-hub/core";

interface Waiting {
  resolve: (rows: SqlRows) => void;
  reject: (err: Error) => void;
}

/** Runs one query at a time in a worker, and ends the worker if a query takes too long. */
export function createSqlRunner(path: string, timeoutMs = 10_000) {
  let worker: Worker | null = null;
  let seq = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const waiting = new Map<number, Waiting>();

  const start = (): Worker => {
    const w = new Worker(new URL("./sqlWorker.ts", import.meta.url), { workerData: { path, views: SQL_VIEWS } });
    w.on("message", (msg: { id: number; error?: string } & Partial<SqlRows>) => {
      const p = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error !== undefined) p?.reject(new Error(msg.error));
      else p?.resolve({ rows: msg.rows ?? [], truncated: msg.truncated ?? false });
    });
    w.on("error", (err) => {
      for (const p of waiting.values()) p.reject(err instanceof Error ? err : new Error(String(err)));
      waiting.clear();
      if (worker === w) worker = null;
    });
    w.unref();
    return w;
  };

  const runOne = (sql: string, maxRows: number): Promise<SqlRows> => {
    worker ??= start();
    const w = worker;
    const id = ++seq;
    return new Promise<SqlRows>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        if (worker === w) worker = null;
        void w.terminate();
        reject(new Error(`the query took longer than ${timeoutMs / 1000} seconds and was stopped`));
      }, timeoutMs);
      const settle = <T>(done: (v: T) => void) => (v: T) => {
        clearTimeout(timer);
        done(v);
      };
      waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
      w.postMessage({ id, sql, maxRows });
    });
  };

  return {
    run(sql: string, maxRows: number): Promise<SqlRows> {
      const result = queue.then(() => runOne(sql, maxRows));
      queue = result.catch(() => {});
      return result;
    },
    async close(): Promise<void> {
      await worker?.terminate();
      worker = null;
    },
  };
}
