import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { areaOf, clusterQuestions, DEFAULT_AREAS, insights, labelChat, listLabels, mainQuestion, ruleLabels, unsavedIdeas, updateLabels } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { C, ch, corpusContext, everything, expectations, tempDir } from "./helpers.ts";

const messages = (...texts: string[]) => texts.map((text, i) => ({ id: `m${i}`, role: i % 2 ? ("assistant" as const) : ("user" as const), text }));
const kinds = (...texts: string[]) => ruleLabels(null, messages(...texts), DEFAULT_AREAS).map((l) => [l.kind, l.value]);

describe("rule labels", () => {
  it("match the fixtures: the decision, and one recurring question asked in three places", async () => {
    const { db, ...rest } = (await everything()).deps;
    const r = updateLabels({ db, ...rest });
    const clusters = new Map<string, Set<string>>();
    for (const [id, e] of Object.entries<any>(expectations.chats)) {
      const have = db.all<any>("SELECT kind, value FROM label WHERE chat_id = ?", [id]);
      for (const want of e.labels ?? []) {
        const found = have.find((l) => l.kind === want.kind && (!want.value_contains || l.value.includes(want.value_contains)));
        expect(found, `${id} ${want.kind}`).toBeDefined();
        if (want.cluster) clusters.set(want.cluster, (clusters.get(want.cluster) ?? new Set()).add(found.value));
      }
      if (!e.labels?.some((l: any) => l.kind === "question")) expect(have.filter((l) => l.kind === "question"), id).toEqual([]);
      if (!e.labels?.some((l: any) => l.kind === "decision")) expect(have.filter((l) => l.kind === "decision"), id).toEqual([]);
    }
    expect(r.clusters).toBe(1);
    expect([...(clusters.get("learn-rust") ?? [])]).toEqual(["how do I learn Rust fast"]);
    expect(db.get("SELECT value FROM label WHERE kind = 'area' AND chat_id = ?", [C(1)])).toEqual({ value: "cooking" });
  });

  it("tell a decision from a question, and list advice only when nothing was decided", () => {
    expect(kinds("Which one?", "I'd recommend the blue one.", "I'm going with the blue one.")).toEqual([["decision", "I'm going with the blue one."]]);
    expect(kinds("Which one?", "Both work.\n\n**I'd recommend the blue one.** It lasts.")).toEqual([["advice", "I'd recommend the blue one."]]);
    expect(kinds("Should I say I'm going with it?", "Up to you.")).toEqual([]);
    expect(kinds("I had an idea: a widget that shows tides. Thoughts?", "Nice.")).toEqual([["idea", "I had an idea: a widget that shows tides."]]);
  });

  it("need more than one passing word to place a chat", () => {
    expect(areaOf(null, "my flight was fine", DEFAULT_AREAS)).toBeNull();
    expect(areaOf("Flight to Port Wren", "", DEFAULT_AREAS)?.area).toBe("travel");
    expect(areaOf(null, "taxation and loaned", DEFAULT_AREAS)).toBeNull();
    expect(areaOf("A (b", "x", { odd: ["(b", " "], none: [] })?.area).toBe("odd");
  });
});

describe("updating labels", () => {
  it("changes nothing the second time, and never overrides Claude or the owner", async () => {
    const { deps } = await everything();
    const { db } = deps;
    updateLabels(deps);
    const all = () => db.all("SELECT * FROM label ORDER BY id");
    const before = all();
    expect(updateLabels(deps)).toMatchObject({ added: 0, removed: 0 });
    expect(all()).toEqual(before);

    labelChat(deps, C(4), { kind: "decision", value: "Run Proxmox on the mini PC", seq: 2, by: "claude" });
    labelChat(deps, C(4), { kind: "area", value: "hobbies", by: "owner" });
    updateLabels(deps);
    const mine = db.all<any>("SELECT kind, value, added_by FROM label WHERE chat_id = ? AND kind IN ('decision', 'area') ORDER BY kind", [C(4)]);
    expect(mine).toEqual([
      { kind: "area", value: "hobbies", added_by: "owner" },
      { kind: "decision", value: "Run Proxmox on the mini PC", added_by: "claude" },
    ]);
    labelChat(deps, C(4), { kind: "area", value: "home lab", by: "owner" });
    expect(listLabels(db, { kind: "area", by: "owner" }).labels.map((l) => l.value)).toEqual(["home lab"]);
    expect(() => labelChat(deps, C(4), { kind: "topic", value: " ", by: "claude" })).toThrow(/needs a value/);
    expect(() => labelChat(deps, C(4), { kind: "topic", value: "x", seq: 99, by: "claude" })).toThrow(/no message 99/);
  });

  it("lists ideas until a note holds them or someone says where they went", async () => {
    const { deps } = await everything();
    const { db } = deps;
    const say = (n: number, text: string) => db.run("UPDATE message SET text = ? WHERE chat_id = ? AND seq = 0", [text, C(n)]);
    // The brain's idea list already has the first one.
    say(8, "I want to build a tide-table widget for the Larkspur Coast.");
    say(9, "I want to build a compost thermometer that sends alerts.");
    say(11, "What if I built a bread proofing timer?");
    updateLabels(deps);
    expect(unsavedIdeas(db).map((l) => l.chatId).sort()).toEqual([C(9), C(11)].sort());
    labelChat(deps, C(9), { kind: "saved", value: "project note", by: "claude" });
    expect(unsavedIdeas(db).map((l) => l.chatId)).toEqual([C(11)]);
  });

  it("handles 300 chats quickly, and sums up to every chat", async () => {
    const { ctx } = await corpusContext();
    const start = performance.now();
    const r = updateLabels(ctx.deps);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(r.clusters).toBeGreaterThan(3);
    const i = insights(ctx.deps.db);
    expect(i.areas.reduce((n, a) => n + a.chats, 0)).toBe(300);
    // About half of the generated subjects are on the built-in lists.
    expect(i.areas.filter((a) => a.area !== null).reduce((n, a) => n + a.chats, 0)).toBeGreaterThan(150);
    for (const q of i.questions) expect(q.chats.length).toBeGreaterThanOrEqual(3);
  });
});

describe("recurring questions", () => {
  const groups = (...texts: string[]) => clusterQuestions(texts.map((text) => ({ text }))).map((c) => c.members.map((m) => m.text));
  it("group different wordings, and keep different questions apart", () => {
    const same = ["How do I descale a kettle?", "best way to descale my kettle", "What's the easiest way to descale an old kettle?"];
    expect(groups(...same, "How do I fix a kettle?", "How do I descale fish?")).toEqual([same]);
    expect(groups("What is a VLAN?", "What is a NAS?", "What is a GPU?")).toEqual([]);
    expect(groups(same[0] as string, same[1] as string)).toEqual([]);
  });
  it("pick out the sentence that asks", () => {
    expect(mainQuestion("I dropped it. How do I fix it? Thanks.")).toBe("How do I fix it?");
    expect(mainQuestion("fix my code\nmore")).toBe("fix my code");
    expect(mainQuestion("")).toBeNull();
  });
});

describe("ch label", () => {
  it("uses the areas in config.json", async () => {
    const data = tempDir();
    const ctx = await everything(data);
    writeFileSync(join(data, "config.json"), JSON.stringify({ areas: { yeast: ["starter", "sourdough"] } }));
    expect((await ch("label", "--data", data)).out).toMatch(/^17 chats: \d+ labels added/);
    expect(ctx.deps.db.all("SELECT DISTINCT value FROM label WHERE kind = 'area'")).toEqual([{ value: "yeast" }]);
    writeFileSync(join(data, "config.json"), JSON.stringify({ areas: { yeast: "starter" } }));
    expect(await ch("label", "--data", data)).toMatchObject({ code: 1, err: "config.json: areas.yeast must be a list of texts" });
  });
});
