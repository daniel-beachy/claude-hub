import { listLoops, type RuleCode, scoreChat, updateLoops } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { C, ch, corpusContext, everything, expectations, tempDir } from "./helpers.ts";

const at = (iso: string) => () => new Date(iso);
/** The fixtures with "now" set to two weeks after the last export. */
async function fixtureLoops(now = "2026-12-15T12:00:00Z") {
  const ctx = await everything();
  const deps = { ...ctx.deps, now: at(now) };
  return { db: ctx.deps.db, deps, update: updateLoops(deps) };
}
const talk = (...texts: string[]) => texts.map((text, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text }));
const reasons = (messages: ReturnType<typeof talk>, extra: RuleCode[] = []) => scoreChat(messages, "claude_ai", 10, extra);

describe("open loop rules", () => {
  it("flag exactly the fixtures that are loops, for the reasons expected", async () => {
    const { db, update } = await fixtureLoops();
    const { loops } = listLoops(db, { statuses: ["candidate"], limit: 100 });
    const flagged = new Map(loops.map((l) => [l.chatId, l]));
    for (const [id, e] of Object.entries<any>(expectations.chats)) {
      expect(flagged.has(id), `${id} ${e.title}`).toBe(e.expect_loop);
      for (const s of e.signals ?? []) expect(flagged.get(id)?.reasons, id).toContain(s);
    }
    expect(update.candidates).toBe(loops.length);
    expect(loops.map((l) => l.score)).toEqual(loops.map((l) => l.score).toSorted((a, b) => b - a));
  });

  it("tell a deferral from words that only look like one", () => {
    for (const t of ["I'll test a restore tomorrow.", "Let me check and get back to you", "Remind me to book it", "Tomorrow maybe", "I’ll think about it"]) {
      expect(reasons(talk("a", "b", t, "ok")).reasons, t).toContain("DEFERRED");
    }
    for (const t of ["remind me what vlan 20 was for", "What's the weather tomorrow?", "It broke later in the day", "Why did it come back to life?"]) {
      expect(reasons(talk("a", "b", t, "ok")).reasons, t).not.toContain("DEFERRED");
    }
  });

  it("read the reply's ending", () => {
    expect(reasons(talk("a", "b", "c", "Text.\n\nWant me to write it up?")).reasons).toEqual(["ENDS_WITH_OFFER"]);
    expect(reasons(talk("a", "b", "Is it worth it?", "Maybe. What did they quote?")).reasons).toEqual(["ENDS_WITH_OFFER", "OPEN_QUESTION"]);
    expect(reasons(talk("a", "b", "c", "Should I say more? No.\n\nIt is done.")).reasons).toEqual([]);
    expect(reasons(talk("a", "b", "c", "1. x\n2. y\n3. z")).reasons).toEqual(["PLAN_UNSTARTED"]);
    expect(reasons(talk("a", "b", "c", "```\n1. x\n2. y\n3. z\n```")).reasons).toEqual([]);
  });

  it("let thanks close a chat, unless the owner asks on", () => {
    expect(reasons(talk("a", "b", "Perfect, thanks!", "Want me to do more?")).score).toBeLessThan(0);
    expect(reasons(talk("a", "b", "Thanks! And how do I test it?")).reasons).toEqual(["LAST_FROM_USER"]);
  });

  it("count supporting signals only beside a real one, and let old chats fade", () => {
    expect(reasons(talk("a", "b"), ["NO_FOLLOW_UP", "NOT_SAVED"])).toEqual({ score: 0, reasons: [] });
    const open = talk("a", "b", "c");
    const [fresh, old] = [30, 540].map((age) => scoreChat(open, "claude_ai", age).score);
    expect(fresh).toBe(3);
    expect(old).toBeLessThan(2.2);
    expect(old).toBeGreaterThan(2);
    expect(scoreChat(talk("only"), "claude_ai", 1).score).toBe(0);
  });
});

describe("updating loops", () => {
  it("gives the same answer twice, and skips chats that are too new or too old", async () => {
    const { db, deps, update } = await fixtureLoops();
    const before = db.all("SELECT * FROM loop ORDER BY chat_id");
    expect(updateLoops(deps)).toMatchObject({ added: 0, removed: 0, candidates: update.candidates });
    expect(db.all("SELECT * FROM loop ORDER BY chat_id")).toEqual(before);

    expect((await fixtureLoops("2029-01-01T00:00:00Z")).update).toMatchObject({ checked: 0, candidates: 0 });
    // An hour after the homelab session ended with "tomorrow", it isn't a loop yet.
    const early = await fixtureLoops("2026-12-01T06:00:00Z");
    expect(early.db.get("SELECT 1 FROM loop WHERE chat_id LIKE 'claude_code:%'")).toBeUndefined();
  });

  it("never touches the owner's decision, and asks again when a judged chat goes on", async () => {
    const { db, deps } = await fixtureLoops();
    db.run("UPDATE loop SET status = 'dropped', decided_by = 'owner', decided_at = '2026-12-14T00:00:00.000Z' WHERE chat_id = ?", [C(4)]);
    db.run("UPDATE loop SET status = 'open', summary = 's', judged_by = 'claude', judged_at = '2026-12-14T00:00:00.000Z' WHERE chat_id IN (?, ?)", [C(2), C(10)]);
    updateLoops(deps);
    const status = (n: number) => db.get<any>("SELECT status, summary FROM loop WHERE chat_id = ?", [C(n)]);
    expect([status(4)?.status, status(2)?.status, status(10)?.status]).toEqual(["dropped", "open", "open"]);

    // c2 goes on and stays open-ended; c10 goes on and ends well.
    const later = { ...deps, now: at("2026-12-25T00:00:00Z") };
    const say = (n: number, seq: number, text: string) => {
      db.run("INSERT INTO message (id, chat_id, seq, role, created_at, text, char_count) VALUES (?, ?, ?, 'user', '2026-12-20T00:00:00.000Z', ?, 1)", [`${C(n)}:x`, C(n), seq, text]);
      db.run("UPDATE chat SET updated_at = '2026-12-20T00:00:00.000Z', message_count = message_count + 1 WHERE id = ?", [C(n)]);
    };
    say(2, 6, "Still waiting for the timetable, let me check again next week.");
    say(10, 3, "All set, thanks.");
    updateLoops(later);
    expect(status(2)).toEqual({ status: "candidate", summary: null });
    expect(status(10)).toBeUndefined();
    expect(status(4)?.status).toBe("dropped");
  });

  it("handles 300 chats quickly and flags a minority", async () => {
    const { ctx } = await corpusContext();
    const start = performance.now();
    const u = updateLoops({ ...ctx.deps, now: at("2026-12-15T00:00:00Z") });
    expect(performance.now() - start).toBeLessThan(2000);
    expect(u.candidates).toBeGreaterThan(20);
    expect(u.candidates).toBeLessThan(150);
  });
});

describe("ch loops", () => {
  it("lists what's hanging, in words", async () => {
    const data = tempDir();
    await everything(data);
    const r = await ch("loops", "--data", data);
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(r.out).toContain("Bike trip packing list  [candidate,");
    expect(r.out).toContain("the owner put it off");
    expect(await ch("loops", "--status", "lost", "--data", data)).toMatchObject({ code: 2 });
  });
});
