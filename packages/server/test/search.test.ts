import {
  chatToMarkdown,
  exportAgeDays,
  MARK_END,
  MARK_START,
  markWith,
  readChat,
  resolveChatId,
  searchChats,
  stats,
} from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { C, ch, corpusContext, everything, readFixture, tempContext, tempDir } from "./helpers.ts";

describe("search", async () => {
  it("passes every case in search-cases.json", async () => {
    const { db } = (await everything()).deps;
    for (const c of readFixture("search-cases.json")) {
      const { hits } = searchChats(db, c.query);
      const ids = hits.map((h) => h.id);
      for (const id of c.top3_includes) expect(ids.slice(0, 3), c.query).toContain(id);
      if (c.top3_includes.length === 0) expect(ids, c.query).toEqual([]);
      for (const id of c.results_include ?? []) expect(ids, c.query).toContain(id);
      for (const id of c.results_exclude ?? []) expect(ids, c.query).not.toContain(id);
      if (c.only_sources) expect(new Set(hits.map((h) => h.source)), c.query).toEqual(new Set(c.only_sources));
    }
  });

  it("shows where the words are, in the text, a pasted file or just the title", async () => {
    const { db } = (await everything()).deps;
    const first = (q: string) => searchChats(db, q).hits[0];
    expect(first('"nail polish"')?.snippets[0]?.text).toContain(`${MARK_START}nail polish${MARK_END}`);
    expect(first("E0106")?.snippets[0]?.text).toContain(`${MARK_START}E0106${MARK_END}`);
    const title = first("title newsletter source:gemini Draft Port");
    expect(title).toBeUndefined();
    const only = first("vm OR nothing");
    expect(only).toBeUndefined();
    expect(first('"nail polish"')?.matches).toBe(1); // the title has it too
    expect(first('"Bike trip packing"')).toMatchObject({ matches: 0, snippets: [{ seq: 0 }] });
    expect(first("packing")?.snippets.length).toBeLessThanOrEqual(3);
  });

  it("takes every snippet from the message it names", async () => {
    const { db } = (await everything()).deps;
    for (const q of ["ferry", "rust", "vlan", "the", "main.rs", "packing"]) {
      for (const h of searchChats(db, q).hits) {
        expect(h.snippets.length).toBeGreaterThan(0);
        expect(new Set(h.snippets.map((s) => s.seq)).size, q).toBe(h.snippets.length);
        for (const s of h.snippets) {
          const m = db.get<any>(
            `SELECT m.role, m.text || ' ' || coalesce(m.attachment_names, '') || ' ' || coalesce(group_concat(a.extracted_text, ' '), '') AS text
             FROM message m LEFT JOIN attachment a ON a.message_id = m.id WHERE m.chat_id = ? AND m.seq = ? GROUP BY m.id`,
            [h.id, s.seq],
          );
          expect(m.role).toBe(s.role);
          const plain = markWith(s.text, "").replaceAll("…", "").trim();
          expect(m.text.replace(/\s+/g, " "), q).toContain(plain);
        }
      }
    }
  });

  it("matches a half-typed last word, word forms and accents", async () => {
    const { db } = (await everything()).deps;
    const ids = (q: string) => searchChats(db, q).hits.map((h) => h.id);
    expect(ids("refinanc")).toContain(C(10));
    expect(ids("brackets freedonia")).toEqual([C(7)]);
    expect(ids("bracket Frèedonia")).toEqual([C(7)]);
  });

  it("filters by dates, project and folder, and lists chats when there are only filters", async () => {
    const { db } = (await everything()).deps;
    const ids = (q: string) => searchChats(db, q).hits.map((h) => h.id);
    expect(ids("rust after:2026-11-01")).toEqual([C(11)]);
    expect(ids("rust before:2026-11-01")).not.toContain(C(11));
    expect(ids("project:homelab")).toEqual(["claude_code:5e551000-0000-4000-8000-000000000001"]);
    expect(ids('project:"bike trip"')).toEqual([C(2)]);
    expect(ids("project:%")).toEqual([]);
    const claude = searchChats(db, "source:claude");
    expect(claude.total).toBe(11);
    expect(claude.hits.map((h) => h.updatedAt)).toEqual(claude.hits.map((h) => h.updatedAt).toSorted().reverse());
    expect(claude.hits[0]?.snippets[0]?.text).toBeTruthy();
    expect(ids("source:claude -rust")).not.toContain(C(9));
    expect(searchChats(db, "-rust").total).toBe(0);
  });

  it("never throws on hostile input", async () => {
    const { db } = (await everything()).deps;
    const nasty = ['"', "*", "NEAR(", "NEAR(a b, 5)", '"a', 'a"b"c', "text:rust", "{text title}: rust", "^rust", "a + b", "(((", "rust AND", "NOT rust", "-", "--", "\u0000", "'; DROP TABLE chat; --", "\u0002rust\u0003", "😀", "é".repeat(5000), "a ".repeat(2000), "source:", 'project:"', "after:9999-99-99", "\ud800"];
    for (const q of nasty) expect(() => searchChats(db, q), q.slice(0, 30)).not.toThrow();
    const pieces = ['"', "*", "-", "(", ")", ":", "NEAR", "AND", " ", "rust", "source:", "^", "+", "'", "\\", "%", "{", "}", ","];
    let seed = 1;
    for (let i = 0; i < 500; i++) {
      let q = "";
      for (let n = 0; n < 8; n++) {
        seed = (seed * 48271) % 2147483647;
        q += pieces[seed % pieces.length];
      }
      expect(() => searchChats(db, q), q).not.toThrow();
    }
  });

  it("pages through 300 chats in a stable order, in under 100 ms a search", async () => {
    const { ctx } = await corpusContext();
    const { db } = ctx.deps;
    const all = searchChats(db, "the", { limit: 100 });
    expect(all.total).toBeGreaterThan(60);
    const paged = [0, 20, 40].flatMap((offset) => searchChats(db, "the", { offset }).hits.map((h) => h.id));
    expect(paged).toEqual(all.hits.slice(0, 60).map((h) => h.id));
    expect(searchChats(db, "the", { offset: 10_000 }).hits).toEqual([]);

    const queries = ["the", "rust borrow", '"last boot"', "bike source:gemini", "want me to -rust", "source:code"];
    for (const q of queries) searchChats(db, q);
    for (const q of queries) {
      const times = Array.from({ length: 5 }, () => {
        const start = performance.now();
        searchChats(db, q);
        return performance.now() - start;
      });
      expect(times.sort((a, b) => a - b)[2], q).toBeLessThan(100);
    }
  });
});

describe("reading a chat", () => {
  it("comes in pages that add up to the whole", async () => {
    const { db } = (await everything()).deps;
    const whole = readChat(db, C(2));
    expect(whole?.messages.length).toBe(6);
    expect(whole?.next).toBeNull();
    for (const maxChars of [1, 50, 300, 700]) {
      let text = "";
      let at: { from: number; char: number } | null = { from: 0, char: 0 };
      let pages = 0;
      while (at) {
        const p = readChat(db, C(2), { ...at, maxChars });
        text += p?.messages.map((m) => m.text).join("");
        at = p?.next ?? null;
        if (++pages > 5000) throw new Error("never ends");
      }
      expect(text).toBe(whole?.messages.map((m) => m.text).join(""));
    }
    expect(readChat(db, C(2), { from: 2, limit: 2 })).toMatchObject({ messages: [{ seq: 2 }, { seq: 3 }], next: { from: 4, char: 0 } });
    expect(readChat(db, C(2), { from: 99 })).toMatchObject({ messages: [], next: null });
    expect(readChat(db, "nope")).toBeNull();
  });

  it("finds a chat by its short ID when only one fits", async () => {
    const { db } = (await everything()).deps;
    expect(resolveChatId(db, C(2))).toBe(C(2));
    expect(resolveChatId(db, C(2).slice(10))).toBe(C(2));
    expect(resolveChatId(db, "5e551000")).toBe("claude_code:5e551000-0000-4000-8000-000000000001");
    expect(resolveChatId(db, "c1000000")).toBeNull();
    expect(resolveChatId(db, "%%%%%%%")).toBeNull();
  });

  it("turns into Markdown that says who spoke", async () => {
    const { db } = (await everything()).deps;
    const md = chatToMarkdown(readChat(db, C(4))!);
    expect(md).toContain("# Home lab: Proxmox vs bare metal");
    expect(md).toContain("project Home Lab (inferred)");
    expect(md).toContain("**You:** I want snapshots.");
    expect(md).toContain("[Attached: rack.jpg, Image]");
    expect(chatToMarkdown(readChat(db, "gemini:5a17c0de00000002")!)).toContain("**Gemini:**");
    expect(chatToMarkdown(readChat(db, "claude_code:5e552000-0000-4000-8000-000000000002")!)).toContain("**Another agent:** Background");
    expect(chatToMarkdown(readChat(db, C(6))!)).toContain("no longer in the source since 2026-12-01");
  });
});

describe("stats", () => {
  it("count every chat and message once, and know the export's age", async () => {
    const { deps } = await everything();
    const s = stats(deps.db);
    expect(s.sources.map((x) => [x.source, x.chats, x.gone])).toEqual([["claude_ai", 11, 1], ["gemini", 6, 0], ["claude_code", 2, 0]]);
    for (const x of s.sources) {
      const months = s.months.filter((m) => m.source === x.source);
      expect(months.reduce((n, m) => n + m.chats, 0)).toBe(x.chats);
      expect(months.reduce((n, m) => n + m.messages, 0)).toBe(x.messages);
    }
    expect(exportAgeDays(deps.db, deps.now())).toBe(45);
    expect(exportAgeDays(tempContext().deps.db, deps.now())).toBeNull();
  });
});

describe("ch search, show and stats", () => {
  it("print results, one chat, and counts", async () => {
    const data = tempDir();
    (await everything(data)).close = () => {};
    const s = await ch("search", "nail polish", "--data", data);
    expect(s).toMatchObject({ code: 0, err: "" });
    expect(s.out).toContain("Sourdough starter smells like nail polish");
    expect(s.out).toContain("1 to 1 of 1");
    for (const mark of [MARK_START, MARK_END]) expect(s.out).not.toContain(mark);
    expect((await ch("search", "rust", "--source", "gemini", "--since", "2025-01-01", "--data", data)).out).toContain("how do I learn Rust fast");
    expect((await ch("search", "zebra-quartz", "--data", data)).out).toBe("Nothing found.");
    expect(await ch("search", "x", "--since", "soon", "--data", data)).toMatchObject({ code: 2 });
    expect(await ch("search", "x", "--limit", "0", "--data", data)).toMatchObject({ code: 2 });
    expect((await ch("search", "after:soon rust", "--data", data)).err).toContain("needs a date");
    expect((await ch("show", C(2), "--from", "4", "--data", data)).out).toContain("ferry times");
    expect(await ch("show", "nope", "--data", data)).toMatchObject({ code: 1, err: "no chat has that ID" });
    expect((await ch("stats", "--data", data)).out).toContain("claude.ai: 11 chats");
  });
});
