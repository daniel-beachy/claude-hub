import { describe, expect, it } from "vitest";
import { type AppRecord, TranscriptParser } from "../src/import/claudeCode.ts";
import { Warnings } from "../src/import/types.ts";

type Line = Record<string, unknown>;
const line = (n: number, parent: number | string | null, type: string, text: unknown, over: Line = {}): Line => ({
  type,
  uuid: `l${n}`,
  parentUuid: typeof parent === "number" ? `l${parent}` : parent,
  timestamp: `2026-01-01T00:00:${String(n).padStart(2, "0")}.000Z`,
  message: { role: type, content: text },
  ...over,
});
const user = (n: number, parent: number | string | null, text: unknown, over?: Line) => line(n, parent, "user", text, over);
const claude = (n: number, parent: number | string | null, text: string, over?: Line) =>
  line(n, parent, "assistant", [{ type: "text", text }], over);
function parse(lines: (Line | string)[], app: AppRecord | null = null) {
  const warnings = new Warnings();
  const p = new TranscriptParser("s", warnings);
  for (const l of lines) p.add(typeof l === "string" ? l : JSON.stringify(l));
  const chat = p.finish(app);
  return {
    chat,
    said: chat?.messages.map((m) => `${m.role}: ${m.text}`),
    warnings: Object.fromEntries(warnings.list().map((w) => [w.code, w.count])),
  };
}

describe("Claude Code transcripts", () => {
  it("drop what a rewind left behind", () => {
    const r = parse([user(1, null, "a"), claude(2, 1, "b"), user(3, 2, "wrong"), claude(4, 3, "x"), user(5, 2, "right"), claude(6, 5, "c")]);
    expect(r.said).toEqual(["user: a", "assistant: b", "user: right", "assistant: c"]);
    expect(r.warnings).toEqual({ BRANCH_DROPPED: 2 });
  });

  it("drop the first prompt when it was edited", () => {
    expect(parse([user(1, null, "a"), claude(2, 1, "b"), user(3, null, "a2"), claude(4, 3, "b2")]).said).toEqual(["user: a2", "assistant: b2"]);
  });

  it("carry on across a compaction, whichever way it links back", () => {
    const boundary = (over: Line) => ({ type: "system", subtype: "compact_boundary", uuid: "cb", parentUuid: null, ...over });
    const summary = user(9, "cb", "Summary of it all", { isCompactSummary: true });
    for (const over of [{ logicalParentUuid: "l2" }, { logicalParentUuid: "lost" }, {}]) {
      const r = parse([user(1, null, "a"), claude(2, 1, "b"), boundary(over), summary, user(10, 9, "c"), claude(11, 10, "d")]);
      expect(r.said).toEqual(["user: a", "assistant: b", "user: c", "assistant: d"]);
      expect(r.warnings).toEqual({});
    }
  });

  it("carry on when a parent was never written", () => {
    expect(parse([user(1, null, "a"), claude(2, 1, "b"), user(3, "lost", "c")]).said).toEqual(["user: a", "assistant: b", "user: c"]);
  });

  it("aren't cut short by a side line or a command after the end", () => {
    const r = parse([
      user(1, null, "a"),
      claude(2, 1, "b"),
      claude(3, 1, "sub", { isSidechain: true }),
      user(4, 1, "<command-name>/model</command-name>", { isMeta: true }),
      { type: "system", uuid: "sys", parentUuid: "l1" },
    ]);
    expect(r.said).toEqual(["user: a", "assistant: b"]);
  });

  it("keep the words after a slash command, not the command's trimmings", () => {
    const command = (name: string, args: string) =>
      `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`;
    expect(parse([user(1, null, command("plan", "a garden shed"))]).said).toEqual(["user: /plan a garden shed"]);
    expect(parse([user(1, null, command("clear", ""))]).chat).toBeNull();
  });

  it("leave out what the harness wrote", () => {
    const r = parse([
      user(1, null, "real <system-reminder>\nnot this\n</system-reminder>question"),
      claude(2, 1, "API Error: 500", { isApiErrorMessage: true }),
      line(3, 2, "assistant", [{ type: "text", text: "No response requested." }], { message: { model: "<synthetic>", content: [{ type: "text", text: "No response requested." }] } }),
      user(4, 3, "[Request interrupted by user for tool use]"),
      user(5, 4, "<local-command-stdout>out</local-command-stdout>"),
    ]);
    expect(r.said).toEqual(["user: real question"]);
  });

  it("tell the owner's words from other agents'", () => {
    const r = parse([
      user(1, null, "hi", { origin: { kind: "human" } }),
      claude(2, 1, "hello"),
      user(3, 2, "keep going", { origin: { kind: "auto-continuation" } }),
      claude(4, 3, "ok"),
      user(5, 4, '<cross-session-message from="x">from a peer</cross-session-message>'),
      claude(6, 5, "ok"),
      user(7, 6, "<task-notification><task-id>t</task-id><summary>done</summary><result>long report</result></task-notification>"),
    ]);
    expect(r.said).toEqual(["user: hi", "assistant: hello", "agent: keep going", "assistant: ok", "agent: from a peer", "assistant: ok", "agent: done"]);
  });

  it("are scheduled only if nobody joined in", () => {
    const task = user(1, null, '<scheduled-task name="w" file="/x">Do the review</scheduled-task>');
    expect(parse([task, claude(2, 1, "done")]).chat).toMatchObject({ scheduled: true, title: "Do the review" });
    const cloud = user(1, null, "Do the review", { origin: { kind: "task-notification", subkind: "scheduled-trigger" } });
    expect(parse([cloud, claude(2, 1, "done")])).toMatchObject({ chat: { scheduled: true }, said: ["user: Do the review", "assistant: done"] });
    expect(parse([task, claude(2, 1, "done"), user(3, 2, "thanks")]).chat?.scheduled).toBe(false);
  });

  it("name images without keeping them, and skip tool results", () => {
    const r = parse([
      user(1, null, [{ type: "text", text: "look" }, { type: "image", source: { data: "AAAA" } }]),
      user(2, 1, [{ type: "tool_result", content: [{ type: "text", text: "output" }] }]),
    ]);
    expect(r.said).toEqual(["user: look"]);
    expect(r.chat?.messages[0]?.attachments.map((a) => a.name)).toEqual(["Image"]);
  });

  it("take the title from the transcript, then the app, then the first words", () => {
    const app = { title: "From the app", archived: true };
    const talk = [user(1, null, "the first words"), claude(2, 1, "b")];
    expect(parse([{ type: "custom-title", customTitle: "Old" }, ...talk, { type: "custom-title", customTitle: "New" }], app).chat?.title).toBe("New");
    expect(parse(talk, app).chat).toMatchObject({ title: "From the app", archived: true });
    expect(parse(talk).chat?.title).toBe("the first words");
  });

  it("allow half a last line, and count broken ones before it", () => {
    expect(parse([user(1, null, "a"), '{"type": "assis']).warnings).toEqual({});
    expect(parse(["oops", "[]", user(1, null, "a")]).warnings).toEqual({ BAD_LINE: 2 });
  });
});
