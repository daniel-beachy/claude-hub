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

  const exports = ["export-2026-11-01", "export-2026-12-01"];
  const read = (...p: string[]) => JSON.parse(readFileSync(join(root, "claude-ai", ...p), "utf8"));
  const conversations = (dir: string) =>
    readdirSync(join(root, "claude-ai", dir))
      .filter((n) => n.startsWith("conversations-"))
      .flatMap((n) => read(dir, n, "conversations.json"));

  it("each claude.ai manifest lists exactly the parts in its folder, with made-up links", () => {
    for (const dir of exports) {
      const names = readdirSync(join(root, "claude-ai", dir));
      const manifest = read(dir, names.find((n) => n.startsWith("manifest-")) as string);
      const listed = manifest.data_files.map((f: { filename: string }) => f.filename.replace(/\.zip$/, ""));
      expect(listed.sort()).toEqual(names.filter((n) => !n.startsWith("manifest-")).sort());
      expect(manifest.total_files).toBe(listed.length);
      for (const f of manifest.data_files) expect(f.export_url).toMatch(/^https:\/\/example\.com\//);
    }
  });

  it("claude.ai chats have the real export's fields, parents and endings", () => {
    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    const chatKeys = ["account", "chat_messages", "created_at", "name", "summary", "updated_at", "uuid"];
    for (const c of exports.flatMap(conversations)) {
      expect(Object.keys(c).sort(), c.uuid).toEqual(chatKeys);
      const seen = new Set(["00000000-0000-4000-8000-000000000000"]);
      for (const m of c.chat_messages) {
        expect(m.uuid).toMatch(uuid);
        expect(seen, m.uuid).toContain(m.parent_message_uuid);
        seen.add(m.uuid);
      }
      if (c.chat_messages.length > 0) expect(c.chat_messages.at(-1).sender, c.uuid).toBe("assistant");
    }
  });

  it("Gemini records are newest first, labeled PST, with chat links in their Details", () => {
    const html = readFileSync(join(root, "gemini/Takeout/My Activity/Gemini Apps/MyActivity.html"), "utf8");
    const records = html.split('<div class="outer-cell').slice(1);
    expect(records.length).toBe(15);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const times = records.map((r) => {
      const m = r.match(/(\w{3}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d\d):(\d\d)\u202f([AP])M PST/);
      expect(m, r.slice(0, 300)).not.toBeNull();
      const [, mon, d, y, h, mi, s, ap] = m as RegExpMatchArray;
      const hour = (Number(h) % 12) + (ap === "P" ? 12 : 0);
      return Date.UTC(Number(y), months.indexOf(String(mon)), Number(d), hour + 8, Number(mi), Number(s));
    });
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const exp = JSON.parse(readFileSync(join(root, "expectations.json"), "utf8"));
    for (const r of records) {
      const id = r.match(/gemini\.google\.com\/app\/([0-9a-f]{16})/)?.[1];
      if (/Prompted|Live Prompt/.test(r.slice(0, 600))) expect(exp.chats, String(id)).toHaveProperty([`gemini:${id}`]);
    }
  });

  it("expectations cover every claude.ai fixture chat except the empty one", () => {
    const exp = JSON.parse(readFileSync(join(root, "expectations.json"), "utf8"));
    for (const c of exports.flatMap(conversations)) {
      if (c.chat_messages.length > 0) expect(exp.chats, c.uuid).toHaveProperty([`claude_ai:${c.uuid}`]);
    }
  });
});
