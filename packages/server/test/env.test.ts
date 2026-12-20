import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

// The plan depends on node:sqlite with FTS5, bm25(), snippet() and the trigram tokenizer.
describe("environment", () => {
  it("has node:sqlite with FTS5 and the trigram tokenizer", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE VIRTUAL TABLE t USING fts5(x, tokenize='porter unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE g USING fts5(x, tokenize='trigram');
      INSERT INTO t VALUES ('running the tests');
    `);
    const row = db
      .prepare("SELECT snippet(t, 0, '[', ']', '…', 5) AS s, bm25(t) AS r FROM t WHERE t MATCH 'run'")
      .get() as { s: string; r: number };
    expect(row.s).toBe("[running] the tests");
    db.close();
  });
});
