import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConversations, parseProject } from "../src/import/claudeAi.ts";
import { type ParsedChat, Warnings } from "../src/import/types.ts";

const root = join(import.meta.dirname, "../../../fixtures");
const json = (...p: string[]) => JSON.parse(readFileSync(join(root, ...p), "utf8"));
const expected = json("expectations.json");
const parse = (...parts: string[]) => {
  const warnings = new Warnings();
  const parsed = parts.map((p) => parseConversations(json("claude-ai", p, "conversations.json"), warnings));
  return { chats: parsed.flatMap((p) => p.chats), seen: parsed.flatMap((p) => p.seen), warnings: warnings.list() };
};
const older = parse("export-2026-11-01/conversations-000");
const newer = parse("export-2026-12-01/conversations-000", "export-2026-12-01/conversations-001");
const chat = (n: number, from = newer) =>
  from.chats.find((c) => c.sourceId.endsWith(String(n).padStart(4, "0"))) as ParsedChat;
const texts = (c: ParsedChat, role: string) =>
  c.messages.filter((m) => m.role === role).map((m) => m.text).join("\n");

/** One made-up message; `parent` 0 is a root. */
const message = (n: number, parent: number, over: object = {}) => ({
  uuid: `m${n}`,
  parent_message_uuid: parent ? `m${parent}` : "00000000-0000-4000-8000-000000000000",
  sender: n % 2 ? "human" : "assistant",
  created_at: `2026-01-01T00:00:0${n}.000000Z`,
  content: [{ type: "text", text: `t${n}` }],
  attachments: [],
  files: [],
  ...over,
});
const one = (chat_messages: unknown[], over: object = {}) => {
  const warnings = new Warnings();
  const { chats, seen } = parseConversations(
    [{ uuid: "x", name: "X", summary: "", created_at: "2026-01-01T00:00:00Z", updated_at: "2020-01-01T00:00:00Z", chat_messages, ...over }],
    warnings,
  );
  return { chat: chats[0], seen, warnings: warnings.list() };
};

describe("claude.ai fixtures", () => {
  it("give the chats, titles, message counts and projects expected", () => {
    const gone = chat(6, older);
    for (const c of [...newer.chats, gone]) {
      const e = expected.chats[`claude_ai:${c.sourceId}`];
      expect(e, c.sourceId).toBeDefined();
      expect(c.title).toBe(e.title);
      expect(c.messages.length, c.sourceId).toBe(e.messages);
      expect(c.projectSourceId ? `claude_ai:${c.projectSourceId}` : null).toBe(e.project ?? null);
      if (e.url) expect(c.url).toBe(e.url);
      if (e.first_user_text_starts) expect(c.messages[0]?.text.startsWith(e.first_user_text_starts)).toBe(true);
      for (const s of e.assistant_text_contains ?? []) expect(texts(c, "assistant")).toContain(s);
      for (const s of e.assistant_text_excludes ?? []) expect(texts(c, "assistant")).not.toContain(s);
      const names = c.messages.flatMap((m) => m.attachments.map((a) => a.name));
      expect(names).toEqual(e.attachments ?? e.attachment_names ?? []);
    }
    expect(newer.chats.length).toBe(10);
    expect(older.chats.length).toBe(expected.imports.claude_ai[0].chats_new);
  });

  it("warn about exactly the empty chat and the dropped branch", () => {
    for (const [i, p] of [older, newer].entries()) {
      const counts = Object.fromEntries(p.warnings.map((w) => [w.code, w.count]));
      expect(counts).toEqual(expected.imports.claude_ai[i].warnings);
    }
    expect(newer.seen.length).toBe(newer.chats.length + 1);
  });

  it("never carry injected prompt text", () => {
    expect(JSON.stringify([older, newer])).not.toContain("quartz-lantern");
  });

  it("date a chat by its last message, not by its updated_at", () => {
    expect(chat(2).updatedAt).toBe("2026-11-14T16:02:12.000Z");
    expect(chat(8).updatedAt).toBe("2026-10-09T23:00:05.000Z");
    // the reply that never came doesn't count
    expect(chat(10).messages.at(-1)?.role).toBe("user");
    expect(chat(10).updatedAt).toBe("2026-10-20T03:05:00.000Z");
  });

  it("keep the text of attachments", () => {
    const a = chat(3).messages[0]?.attachments[0];
    expect(a).toMatchObject({ name: "main.rs", type: "text/x-rust", size: 96 });
    expect(a?.text).toContain("fn longest");
  });
});

describe("claude.ai parser", () => {
  it("follows the newest leaf through a branch in the middle", () => {
    const { chat, warnings } = one([message(1, 0), message(2, 1), message(3, 2), message(4, 3), message(5, 2), message(6, 5)]);
    expect(chat?.messages.map((m) => m.text)).toEqual(["t1", "t2", "t5", "t6"]);
    expect(warnings).toEqual([{ code: "BRANCH_DROPPED", count: 2, example_id: "x" }]);
  });

  it("treats an unknown parent as a root, and survives a parent loop", () => {
    expect(one([message(1, 99), message(2, 1)]).chat?.messages.length).toBe(2);
    expect(one([message(1, 2), message(2, 1)]).chat?.messages.length).toBe(2);
  });

  it("keeps source order when there are no parent IDs", () => {
    const bare = [1, 2, 3].map((n) => message(n, 0, { parent_message_uuid: undefined }));
    expect(one(bare).chat?.messages.map((m) => m.text)).toEqual(["t1", "t2", "t3"]);
  });

  it("joins messages in a row from the same sender", () => {
    const { chat } = one([message(1, 0), message(2, 1, { sender: "human" }), message(4, 2)]);
    expect(chat?.messages.map((m) => [m.role, m.text])).toEqual([["user", "t1\n\nt2"], ["assistant", "t4"]]);
  });

  it("keeps the thread when a message in the middle is unusable", () => {
    const { chat, warnings } = one([message(1, 0), message(2, 1, { sender: "robot" }), message(3, 2), message(4, 3)]);
    expect(chat?.messages.map((m) => m.text)).toEqual(["t1\n\nt3", "t4"]);
    expect(warnings.map((w) => w.code)).toEqual(["BAD_MESSAGE"]);
  });

  it("reads the flat text only when there are no blocks, without its placeholders", () => {
    const flat = "Before\n\n```\nThis block is not supported on your current device yet.\n```\n\nAfter";
    const { chat } = one([message(1, 0, { content: undefined, text: flat })]);
    expect(chat?.messages[0]?.text).toMatch(/^Before\s+After$/);
    expect(one([message(1, 0, { content: [], text: flat })]).chat).toBeUndefined();
  });

  it("names nameless files by kind", () => {
    const content = [{ type: "document", file_uuid: "f1", title: "Lease.pdf" }, { type: "image", file_uuid: "f2" }];
    const files = [{ file_uuid: "f1", file_name: "" }, { file_uuid: "f2", file_name: "" }];
    const { chat } = one([message(1, 0, { content, files })]);
    expect(chat?.messages[0]?.attachments.map((a) => a.name)).toEqual(["Lease.pdf", "Image"]);
  });

  it("doesn't guess a project from two expanded ones, or from other prompts", () => {
    const listing = (...ids: number[]) =>
      ids.map((i) => `/projects/b0000000-0000-4000-8000-00000000000${i}/a.md — x`).join("\n");
    const block = (prompt: string, injection_source = "memory_block_head") => ({
      content: [{ type: "injected_prompt_block", prompt, injection_source }, { type: "text", text: "hi" }],
    });
    expect(one([message(1, 0, block(listing(1)))]).chat?.projectSourceId).toMatch(/1$/);
    expect(one([message(1, 0, block(listing(1, 2)))]).chat?.projectSourceId).toBeNull();
    expect(one([message(1, 0, block(listing(1), "date_note"))]).chat?.projectSourceId).toBeNull();
  });

  it("skips broken records with a warning, and refuses a file that isn't a list", () => {
    const warnings = new Warnings();
    expect(parseConversations([null, 5, {}, { uuid: "y" }], warnings)).toEqual({ chats: [], seen: ["y"] });
    expect(warnings.list().map((w) => [w.code, w.count])).toEqual([["BAD_CHAT", 3], ["EMPTY_CHAT", 1]]);
    expect(() => parseConversations({}, warnings)).toThrow(/isn't a list/);
  });

  it("reads projects, with a stand-in for a blank name", () => {
    const w = new Warnings();
    const p = parseProject(json("claude-ai/export-2026-12-01/projects-000/projects/b0000000-0000-4000-8000-000000000001.json"), w);
    expect(p?.name).toBe("Bike Trip");
    expect(p?.instructions).toMatch(/^Help me plan a self-supported/);
    expect(parseProject({ uuid: "p", name: "" }, w)?.name).toBe("(untitled project)");
    expect(parseProject([], w)).toBeNull();
  });
});
