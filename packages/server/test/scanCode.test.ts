import { appendFileSync, cpSync, mkdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scanCode } from "../src/scanCode.ts";
import { ch, dump, expectations, fixtures, tempContext, tempDir } from "./helpers.ts";

const LAB = "5e551000-0000-4000-8000-000000000001";
const NOTES = "5e552000-0000-4000-8000-000000000002";

/** A copy of the fixtures to change, with a linked project folder and a subagent's transcript. */
function machine() {
  const dir = tempDir();
  cpSync(join(fixtures, "claude-code"), dir, { recursive: true });
  const root = join(dir, "projects");
  const lab = join(root, "-Users-sam-projects-homelab");
  symlinkSync(lab, join(root, "-Users-sam-lab"));
  mkdirSync(join(lab, LAB, "subagents"), { recursive: true });
  writeFileSync(join(lab, LAB, "subagents", "agent-1.jsonl"), "{}\n");
  writeFileSync(join(lab, "agent-2.jsonl"), "{}\n");
  return { root, appSessions: join(dir, "app-sessions"), lab: join(lab, `${LAB}.jsonl`), notes: join(root, "-Users-sam-notes", `${NOTES}.jsonl`) };
}

describe("scanning Claude Code sessions", () => {
  it("imports the expected messages, roles and titles, once each", async () => {
    const ctx = tempContext();
    const r = await scanCode(ctx, machine());
    expect(r).toMatchObject({ sessions: 2, read: 2 });
    expect(r.imported).toMatchObject({ chatsNew: 2, messagesNew: expectations.imports.claude_code.messages, warnings: [] });
    for (const id of [LAB, NOTES]) {
      const e = expectations.chats[`claude_code:${id}`];
      const chat = ctx.deps.db.get<any>("SELECT * FROM chat WHERE source_id = ?", [id]);
      expect(chat).toMatchObject({ title: e.title, cwd: e.cwd, message_count: e.messages });
      const messages = ctx.deps.db.all<any>("SELECT role, text FROM message WHERE chat_id = ? ORDER BY seq", [chat.id]);
      expect(messages.map((m) => m.role)).toEqual(e.roles);
      const text = messages.map((m) => m.text).join("\n");
      for (const s of e.text_excludes ?? []) expect(text).not.toContain(s);
      for (const s of e.assistant_text_contains ?? []) expect(text).toContain(s);
      if (e.first_user_text_starts) expect(text.startsWith(e.first_user_text_starts)).toBe(true);
    }
    expect(dump(ctx)).not.toMatch(/system-reminder|vzdump\.conf|Subagent:/);
  });

  it("reads nothing the second time, and only what changed after that", async () => {
    const ctx = tempContext();
    const m = machine();
    await scanCode(ctx, m);
    const before = dump(ctx).replace(/\["setting".*/, "");
    expect(await scanCode(ctx, m)).toEqual({ sessions: 2, read: 0, imported: null });
    expect(dump(ctx).replace(/\["setting".*/, "")).toBe(before);

    appendFileSync(m.lab, `${JSON.stringify({ type: "user", uuid: "n1", parentUuid: "a5", timestamp: "2026-12-02T05:00:00.000Z", message: { role: "user", content: "The restore worked." } })}\n`);
    const third = await scanCode(ctx, m);
    expect(third).toMatchObject({ read: 1, imported: { chatsNew: 0, chatsUpdated: 1, chatsGone: 0, messagesNew: 1 } });
  });

  it("notices a new title in the app, though the transcript didn't change", async () => {
    const ctx = tempContext();
    const m = machine();
    await scanCode(ctx, m);
    writeFileSync(join(m.appSessions, "local_x.json"), JSON.stringify({ cliSessionId: NOTES, title: "Renamed", isArchived: true }));
    rmSync(join(m.appSessions, "9a000000-0000-4000-8000-000000000001"), { recursive: true });
    expect((await scanCode(ctx, m)).read).toBe(1);
    expect(ctx.deps.db.get("SELECT title, archived FROM chat WHERE source_id = ?", [NOTES])).toEqual({ title: "Renamed", archived: 1 });
  });

  it("marks a session gone when its file is, and back when it returns", async () => {
    const ctx = tempContext();
    const m = machine();
    await scanCode(ctx, m);
    renameSync(m.notes, `${m.notes}.away`);
    expect((await scanCode(ctx, m)).imported).toMatchObject({ chatsGone: 1 });
    const gone = () => ctx.deps.db.get<any>("SELECT gone_at FROM chat WHERE source_id = ?", [NOTES])?.gone_at;
    expect(gone()).not.toBeNull();
    renameSync(`${m.notes}.away`, m.notes);
    expect((await scanCode(ctx, m)).read).toBe(1);
    expect(gone()).toBeNull();
  });

  it("changes nothing when every transcript seems to be gone", async () => {
    const ctx = tempContext();
    await scanCode(ctx, machine());
    await expect(scanCode(ctx, { root: tempDir() })).rejects.toThrow(/nothing was changed/);
    await expect(scanCode(ctx, { root: join(tempDir(), "no") })).rejects.toThrow(/no Claude Code transcripts folder/);
    expect(ctx.deps.db.get("SELECT count(*) n FROM chat WHERE gone_at IS NOT NULL")).toEqual({ n: 0 });
  });

  it("uses the newest of two files for one session", async () => {
    const ctx = tempContext();
    const m = machine();
    const other = join(m.root, "-Users-sam-worktree");
    mkdirSync(other);
    writeFileSync(join(other, `${LAB}.jsonl`), `${JSON.stringify({ type: "user", uuid: "x", parentUuid: null, timestamp: "2026-01-01T00:00:00Z", message: { content: "older copy" } })}\n`);
    utimesSync(join(other, `${LAB}.jsonl`), new Date("2026-01-01"), new Date("2026-01-01"));
    expect((await scanCode(ctx, m)).sessions).toBe(2);
    expect(dump(ctx)).not.toContain("older copy");
  });

  it("runs from the command line", async () => {
    const m = machine();
    const r = await ch("scan-code", "--root", m.root, "--app-sessions", m.appSessions, "--data", tempDir());
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(r.out).toContain("2 sessions, 2 new or changed");
  });
});
