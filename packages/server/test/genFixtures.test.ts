import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeCorpus } from "../../../scripts/gen-fixtures.ts";
import { corpusContext, tempDir } from "./helpers.ts";

function fingerprint(dir: string): string {
  const hash = createHash("sha256");
  for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" }).sort()) {
    hash.update(f);
    if (statSync(join(dir, f)).isFile()) hash.update(readFileSync(join(dir, f)));
  }
  return hash.digest("hex");
}

describe("the fixture generator", () => {
  it("writes the same files for the same seed, and others for another", () => {
    const [a, b, c] = [tempDir(), tempDir(), tempDir()];
    writeCorpus(a, 7);
    writeCorpus(b, 7);
    writeCorpus(c, 8);
    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(fingerprint(a)).not.toBe(fingerprint(c));
  });

  it("makes a corpus that imports whole, without a warning", async () => {
    const { ctx, chats, results } = await corpusContext();
    expect(chats.length).toBe(300);
    expect(results.flatMap((r) => r.warnings)).toEqual([]);
    const { db } = ctx.deps;
    for (const source of ["claude_ai", "gemini", "claude_code"]) {
      const made = chats.filter((c) => c.source === source);
      expect(made.length).toBeGreaterThan(30);
      expect(db.get("SELECT count(*) chats, sum(message_count) messages FROM chat WHERE source = ?", [source])).toEqual({
        chats: made.length,
        messages: made.reduce((n, c) => n + c.turns.length * 2, 0),
      });
    }
    const months = db.all("SELECT DISTINCT substr(created_at, 1, 7) FROM chat").length;
    expect(months).toBeGreaterThanOrEqual(18);
    const wrong = chats.filter(
      (c) => db.get<any>("SELECT created_at FROM chat WHERE source_id = ?", [c.sourceId])?.created_at !== new Date(c.turns[0]?.at ?? 0).toISOString(),
    );
    expect(wrong).toEqual([]);
  });
});
