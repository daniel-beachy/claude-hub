import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";

/**
 * Runs the `sql` tool's queries off the main thread, so a runaway one can be
 * stopped by ending the worker. Queries see an in-memory copy that never held
 * the hidden chats, so no trick in a query can reach them.
 */
const { path, views } = workerData as { path: string; views: Record<string, string> };
const source = new DatabaseSync(path, { readOnly: true });
source.exec("PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;");

let copy: DatabaseSync | null = null;
let copied = -1;

function freshCopy(): DatabaseSync {
  // This number moves whenever another connection changes the file.
  const { data_version: version } = source.prepare("PRAGMA data_version").get() as { data_version: number };
  if (copy && copied === version) return copy;
  copy?.close();
  const db = new DatabaseSync(":memory:");
  source.exec("BEGIN");
  try {
    for (const [name, select] of Object.entries(views)) {
      const statement = source.prepare(select);
      const columns = statement.columns().map((c) => `"${c.name}"`);
      db.exec(`CREATE TABLE ${name} (${columns.join(", ")}); BEGIN`);
      const insert = db.prepare(`INSERT INTO ${name} VALUES (${columns.map(() => "?").join(", ")})`);
      for (const row of statement.iterate()) insert.run(...(Object.values(row) as never[]));
      db.exec("COMMIT");
    }
    db.exec("CREATE INDEX message_chat ON message(chat_id, seq); PRAGMA query_only = ON;");
  } finally {
    source.exec("COMMIT");
  }
  copy = db;
  copied = version;
  return db;
}

parentPort?.on("message", (msg: { id: number; sql: string; maxRows: number }) => {
  try {
    const statement = freshCopy().prepare(msg.sql);
    const rows: Record<string, unknown>[] = [];
    let truncated = false;
    for (const row of statement.iterate()) {
      if (rows.length === msg.maxRows) {
        truncated = true;
        break;
      }
      rows.push({ ...row } as Record<string, unknown>);
    }
    parentPort?.postMessage({ id: msg.id, rows, truncated });
  } catch (err) {
    parentPort?.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
});
