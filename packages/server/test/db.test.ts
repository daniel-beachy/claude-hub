import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMigrations, migrate, type SqlDriver } from "@claude-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { type NodeDatabase, openNodeDatabase } from "../src/nodeDriver.ts";

const open: NodeDatabase[] = [];
const dirs: string[] = [];
const memory = () => {
  const db = openNodeDatabase(":memory:");
  open.push(db);
  return db.driver;
};
const file = () => {
  const dir = mkdtempSync(join(tmpdir(), "ch-db-"));
  dirs.push(dir);
  return join(dir, "hub.sqlite");
};
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function addChat(db: SqlDriver, id = "gemini:1") {
  db.run("INSERT OR IGNORE INTO import_run (id, source, input, started_at) VALUES ('r1', 'gemini', 'x', '2026-01-01T00:00:00Z')");
  db.run(
    `INSERT INTO chat (id, source, source_id, title, content_hash, created_at, updated_at, message_count, char_count, first_run, last_seen_run)
     VALUES (?, 'gemini', ?, 'Starter', 'h', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1, 1, 'r1', 'r1')`,
    [id, id],
  );
}
function addMessage(db: SqlDriver, seq: number, text: string, chat = "gemini:1") {
  const { lastInsertRowid } = db.run(
    "INSERT INTO message (id, chat_id, seq, role, text, char_count) VALUES (?, ?, ?, 'user', ?, ?)",
    [`${chat}:${seq}`, chat, seq, text, text.length],
  );
  db.run("INSERT INTO message_fts (rowid, text, title) VALUES (?, ?, 'Starter')", [lastInsertRowid, text]);
}
const find = (db: SqlDriver, q: string) =>
  db
    .all<{ id: string }>(
      "SELECT m.id FROM message_fts f JOIN message m ON m.rid = f.rowid WHERE message_fts MATCH ? ORDER BY m.id",
      [q],
    )
    .map((r) => r.id);

describe("migrations", () => {
  it("apply in memory, and running them again does nothing", () => {
    const db = memory();
    expect(migrate(db)).toEqual(loadMigrations().map((m) => m.name));
    expect(migrate(db)).toEqual([]);
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'").map((r) => r.name);
    expect(tables).toEqual(
      expect.arrayContaining(["import_run", "project", "chat", "message", "attachment", "message_fts", "note", "note_fts", "loop", "label", "setting"]),
    );
  });

  it("apply to a file, survive reopening, and keep it private to the owner", () => {
    const path = file();
    const first = openNodeDatabase(path);
    expect(migrate(first.driver).length).toBeGreaterThan(0);
    addChat(first.driver);
    first.close();
    const again = openNodeDatabase(path);
    open.push(again);
    expect(migrate(again.driver)).toEqual([]);
    expect(again.driver.get("SELECT title FROM chat")).toEqual({ title: "Starter" });
    expect(statSync(path).mode & 0o077).toBe(0);
  });

  it("roll back a migration that fails, and keep the ones before it", () => {
    const db = memory();
    const migrations = [
      { id: 1, name: "001-ok", sql: "CREATE TABLE a (x)" },
      { id: 2, name: "002-bad", sql: "CREATE TABLE b (x); CREATE TABLE b (x);" },
    ];
    expect(() => migrate(db, { migrations })).toThrow(/already exists/);
    expect(db.all("SELECT name FROM schema_migrations")).toEqual([{ name: "001-ok" }]);
    expect(db.get("SELECT 1 FROM sqlite_schema WHERE name = 'b'")).toBeUndefined();
  });

  it("refuse a database from newer code", () => {
    const db = memory();
    migrate(db);
    expect(() => migrate(db, { migrations: [] })).toThrow(/newer version/);
  });
});

describe("driver", () => {
  it("rolls back a transaction that throws, nested ones included", () => {
    const db = memory();
    db.exec("CREATE TABLE t (x)");
    expect(() =>
      db.transaction(() => {
        db.run("INSERT INTO t VALUES (1)");
        db.transaction(() => db.run("INSERT INTO t VALUES (2)"));
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(db.get("SELECT count(*) n FROM t")).toEqual({ n: 0 });
    expect(db.transaction(() => db.run("INSERT INTO t VALUES (3)")).changes).toBe(1);
    expect(db.get("SELECT x FROM t")).toEqual({ x: 3 });
  });

  it("can't write through a read-only connection", () => {
    const path = file();
    const rw = openNodeDatabase(path);
    open.push(rw);
    migrate(rw.driver);
    const ro = openNodeDatabase(path, { readOnly: true });
    open.push(ro);
    expect(() => ro.driver.run("INSERT INTO setting VALUES ('a', '1')")).toThrow(/readonly/);
  });
});

describe("full-text index", () => {
  it("matches messages by word stem, with snippets", () => {
    const db = memory();
    migrate(db);
    addChat(db);
    addMessage(db, 0, "Feeding the starter twice a day");
    addMessage(db, 1, "Café opening hours");
    expect(find(db, "feed")).toEqual(["gemini:1:0"]);
    expect(find(db, "cafe")).toEqual(["gemini:1:1"]);
    expect(
      db.get("SELECT snippet(message_fts, 0, '[', ']', '…', 4) s FROM message_fts WHERE message_fts MATCH 'feed'"),
    ).toEqual({ s: "[Feeding] the starter twice…" });
  });

  it("drops a message from the index when it or its chat is deleted", () => {
    const db = memory();
    migrate(db);
    addChat(db);
    addMessage(db, 0, "alpha");
    addMessage(db, 1, "alpha again");
    db.run("DELETE FROM message WHERE seq = 0");
    expect(find(db, "alpha")).toEqual(["gemini:1:1"]);
    db.run("DELETE FROM chat");
    expect(find(db, "alpha")).toEqual([]);
    expect(db.get("SELECT count(*) n FROM message_fts")).toEqual({ n: 0 });
  });

  it("still points at the right messages in a VACUUM INTO copy", () => {
    const path = file();
    const db = openNodeDatabase(path);
    open.push(db);
    migrate(db.driver);
    addChat(db.driver);
    for (let i = 0; i < 5; i++) addMessage(db.driver, i, `word${i}`);
    db.driver.run("DELETE FROM message WHERE seq IN (0, 2)");
    db.driver.exec(`VACUUM INTO '${path}.copy'`);
    const copy = openNodeDatabase(`${path}.copy`);
    open.push(copy);
    expect(find(copy.driver, "word4")).toEqual(["gemini:1:4"]);
  });

  it("follows notes as they're added, changed and removed", () => {
    const db = memory();
    migrate(db);
    const hits = (q: string) => db.all("SELECT rowid FROM note_fts WHERE note_fts MATCH ?", [q]).length;
    const save = (text: string) =>
      db.run(
        `INSERT INTO note (path, store, title, mtime, text) VALUES ('brain:a.md', 'brain', 'A', '2026-01-01T00:00:00Z', ?)
         ON CONFLICT (path) DO UPDATE SET text = excluded.text`,
        [text],
      );
    save("rye flour");
    expect(hits("rye")).toBe(1);
    save("spelt flour");
    expect([hits("rye"), hits("spelt")]).toEqual([0, 1]);
    db.run("DELETE FROM note");
    expect(hits("spelt")).toBe(0);
    db.exec("INSERT INTO note_fts(note_fts) VALUES ('integrity-check')");
  });
});
