import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../../fixtures");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("fixtures", () => {
  const all = files(root);

  it("every JSON and JSONL fixture parses", () => {
    for (const f of all) {
      const text = readFileSync(f, "utf8");
      if (f.endsWith(".json")) expect(() => JSON.parse(text), relative(root, f)).not.toThrow();
      if (f.endsWith(".jsonl")) {
        for (const line of text.split("\n").filter(Boolean)) {
          expect(() => JSON.parse(line), relative(root, f)).not.toThrow();
        }
      }
    }
  });

  it("uses only made-up email addresses", () => {
    for (const f of all) {
      const emails = readFileSync(f, "utf8").match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
      for (const e of emails) expect(e, relative(root, f)).toMatch(/@example\.(com|org|net)$/);
    }
  });

  it("expectations cover every claude.ai fixture chat except the empty one", () => {
    const exp = JSON.parse(readFileSync(join(root, "expectations.json"), "utf8"));
    const ids = new Set<string>();
    for (const dir of ["export-2026-11-01", "export-2026-12-01", "export-2026-12-01-b"]) {
      const convs = JSON.parse(readFileSync(join(root, "claude-ai", dir, "conversations.json"), "utf8"));
      for (const c of convs) if (c.chat_messages.length > 0) ids.add(`claude_ai:${c.uuid}`);
    }
    for (const id of ids) expect(exp.chats, id).toHaveProperty([id]);
  });
});
