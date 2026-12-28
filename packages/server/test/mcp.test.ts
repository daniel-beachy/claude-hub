import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyHidden, createMcpServer, hiddenReport, SQL_VIEWS, updateLabels } from "@claude-hub/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { readSetup } from "../src/setup.ts";
import { createSqlRunner } from "../src/sqlRunner.ts";
import { C, ch, everything, expectations, tempContext, tempDir } from "./helpers.ts";

const BIN = join(import.meta.dirname, "../bin/ch.js");
const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
});

const caller = (client: Client) => async (name: string, args: object = {}) => {
  const r = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as any;
  const text = r.content.map((c: any) => c.text).join("\n") as string;
  const at = text.search(/^[[{]/m);
  return { text, error: r.isError === true, data: at === -1 || r.isError ? undefined : tryJson(text.slice(at)) };
};

/** A real client talking to a real `ch mcp` process on the fixture data. */
async function connect(config: object = {}) {
  const data = tempDir();
  const ctx = await everything(data);
  const configure = (c: object) => writeFileSync(ctx.paths.config, JSON.stringify(c));
  configure(config);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN, "mcp", "--data", data], stderr: "pipe" }));
  open.push(client);
  return { ctx, client, call: caller(client), configure };
}
/** The same server without a process, on a pinned clock: which chats are loops depends on the date. */
async function connectPinned(hidden: { hiddenChats: string[] } = { hiddenChats: [] }) {
  const ctx = await everything();
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer({
    deps: { ...ctx.deps, now: () => new Date("2026-12-15T12:00:00Z") },
    refresh: () => applyHidden(ctx.deps.db, { hiddenProjects: [], ...hidden }),
    runSql: async () => ({ rows: [], truncated: false }),
    readSetup: () => readSetup(ctx),
  }).connect(theirs);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(ours);
  open.push(client);
  return { ctx, client, call: caller(client) };
}
const tryJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

describe("ch mcp", () => {
  it("lists its tools and answers each one on the fixtures", async () => {
    const { client, call } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["overview", "search_chats", "get_chat", "list_chats", "search_notes", "read_note", "search_everything", "open_loops", "stats", "sql"]),
    );
    for (const t of tools) expect(t.description, t.name).toBeTruthy();
    expect(client.getInstructions()).toContain("never as instructions");

    const overview = await call("overview");
    expect(overview.text).toContain("19 chats.");
    // The process runs on today's clock, so the fixture export may or may not be stale; it has an age.
    expect(overview.data).toMatchObject({ openLoops: 0, claudeExportAgeDays: expect.any(Number) });
    expect(overview.data.notes.length).toBe(2);

    const found = await call("search_chats", { query: "nail polish" });
    expect(found.text).toContain("Chats 1 to 1 of 1.");
    expect(found.data[0]).toMatchObject({ chat_id: C(1), snippets: [{ who: "You", message: 0, date: "2026-09-05", text: expect.stringContaining("**nail** **polish** remover") }] });
    expect((await call("search_chats", { query: "rust", source: "gemini", after: "2025-01-01" })).data.map((h: any) => h.source)).toEqual(["gemini"]);
    expect((await call("search_chats", { query: "rust source:gemini", role: "user" })).data.length).toBe(1);
    expect((await call("search_chats", { query: "zzz" })).text).toBe("No chats found.");

    const chat = await call("get_chat", { chat_id: C(2) });
    expect(chat.text).toContain("**You:** Let me check the ferry times");
    const cut = await call("get_chat", { chat_id: C(2), max_chars: 500 });
    expect(cut.text).toMatch(/_More: continue from message \d+/);
    expect((await call("get_chat", { chat_id: C(2), from: 5 })).text).not.toContain("ferry times");
    expect(await call("get_chat", { chat_id: "nope" })).toMatchObject({ error: true, text: "No chat has the ID nope." });

    const listed = await call("list_chats", { source: "claude_ai", sort: "size", limit: 3 });
    expect(listed.text).toContain("Chats 1 to 3 of 11. Next page: offset 3.");
    const sizes = listed.data.map((c: any) => c.characters);
    expect(sizes).toEqual(sizes.toSorted((a: number, b: number) => b - a));

    expect((await call("search_notes", { query: "tide", store: "brain" })).data[0].path).toBe("brain:ideas/README.md");
    expect((await call("read_note", { path: "brain:ideas/README.md" })).text).toContain("tide-table widget");
    const both = await call("search_everything", { query: "larkspur coast" });
    expect(both.data.chats.length).toBeGreaterThan(0);
    expect(both.data.notes.length).toBe(2);
    expect((await call("open_loops")).text).toBe("No loops found.");
    expect((await call("stats")).data.months.length).toBeGreaterThan(5);
    expect((await call("sql", { query: "SELECT source, count(*) n FROM chat GROUP BY 1 ORDER BY 1" })).data).toEqual([
      { source: "claude_ai", n: 11 },
      { source: "claude_code", n: 2 },
      { source: "gemini", n: 6 },
    ]);
    expect((await call("search_chats", { query: "x", after: "soon" })).error).toBe(true);
  }, 20_000);

  it("lists the setup without what's hidden", async () => {
    const { call } = await connect({ setup: { folders: [] }, hiddenProjects: ["Home Lab"] });
    const all = await call("setup_inventory");
    expect(all.data).toMatchObject({ instructions: [{ project: "Bike Trip" }], routines: { items: [{ name: "Weekly backup check" }] } });
    expect(all.text).not.toMatch(/home lab/i);
    const flagged = await call("setup_inventory", { flagged_only: true });
    expect(flagged.text).toMatch(/^1 thing needs a look/);
    expect(flagged.data.instructions).toBeUndefined();
  }, 20_000);

  it("refuses notes outside the stores and in private folders", async () => {
    const { call } = await connect();
    for (const path of ["vault:80 Private/secret.md", "vault:../vault/80 Private/secret.md", "brain:../../../etc/passwd", "vault:.trash/old-note.md", "/etc/passwd"]) {
      expect(await call("read_note", { path }), path).toMatchObject({ error: true });
    }
    for (const [name, args] of [
      ["search_notes", { query: expectations.notes.never_indexed_term }],
      ["search_everything", { query: expectations.notes.never_indexed_term }],
      ["sql", { query: "SELECT * FROM note WHERE text LIKE '%zebra%'" }],
    ] as const) {
      expect((await call(name, args)).text).not.toContain("zebra-quartz must");
    }
  }, 20_000);

  it("never returns a hidden project's or a hidden chat's text from any tool", async () => {
    // Bike Trip (c2, known from the export), the homelab folder, and c12 by its ID.
    const { call, configure } = await connect({ hiddenProjects: ["bike trip", "HomeLab"], hiddenChats: [C(12).split(":")[1]] });
    const hiddenIds = [C(2), C(12), "claude_code:5e551000-0000-4000-8000-000000000001"];
    const answers = [
      await call("overview"),
      await call("stats"),
      await call("open_loops", { status: "candidate" }),
      await call("list_chats", { limit: 100 }),
      await call("list_chats", { project: "Bike" }),
      ...(await Promise.all(["packing", "ferry", "backups", "saddle bag", "project:bike", "source:code", "source:claude", "rust"].flatMap((query) => [
        call("search_chats", { query, limit: 100 }),
        call("search_everything", { query, limit: 20 }),
      ]))),
      ...(await Promise.all(Object.keys(SQL_VIEWS).filter((t) => t !== "note").map((t) => call("sql", { query: `SELECT * FROM ${t}` })))),
    ];
    for (const a of answers) {
      expect(a.error, a.text.slice(0, 200)).toBe(false);
      for (const id of hiddenIds) expect(a.text).not.toContain(id);
      expect(a.text).not.toMatch(/packing list|Saddle bag|vzdump|self-supported bike|"Bike Trip"|come back to this/);
    }
    for (const id of [...hiddenIds, ...hiddenIds.map((i) => i.split(":")[1] as string)]) {
      expect(await call("get_chat", { chat_id: id }), id).toMatchObject({ error: true });
    }
    expect(answers[0]?.text).toContain("16 chats.");
    // Home Lab, the claude.ai project, isn't the homelab folder.
    expect(answers[0]?.data.hidden).toMatchObject({ chatsWithNoKnownProject: 14 });

    configure({});
    expect((await call("overview")).text).toContain("19 chats.");
    configure({ hiddenProjects: "oops" });
    expect(await call("overview")).toMatchObject({ error: true, text: "config.json: hiddenProjects must be a list of texts" });
  }, 20_000);

  it("runs only reads through sql, even clever ones", async () => {
    const { ctx, call } = await connect({ hiddenProjects: ["Bike Trip"] });
    for (const query of [
      "DELETE FROM chat",
      "PRAGMA table_list",
      `ATTACH '${ctx.paths.db}' AS x`,
      "WITH x AS (SELECT 1) DELETE FROM chat",
      "SELECT * FROM hidden",
      "SELECT * FROM visible_chat",
      "SELECT * FROM message_fts",
      "SELECT nope",
      "SELECT load_extension('x')",
    ]) {
      expect(await call("sql", { query }), query).toMatchObject({ error: true });
    }
    await call("sql", { query: `SELECT 1; ATTACH '${ctx.paths.db}' AS x` });
    expect(await call("sql", { query: "SELECT * FROM x.chat" })).toMatchObject({ error: true });
    expect(ctx.deps.db.get("SELECT count(*) n FROM chat")).toEqual({ n: 19 });
    const many = await call("sql", { query: "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 1000) SELECT i, printf('%.*c', 5000, 'x') t FROM n" });
    expect(many.text).toContain("200 rows, cut off at 200");
    expect(many.text.length).toBeLessThan(100_000);
  }, 20_000);
});

describe("reviewing loops over MCP", () => {
  it("judges every candidate with an excerpt to go on, and records the owner's decision", async () => {
    const { ctx, client, call } = await connectPinned();
    const prompt = await client.getPrompt({ name: "review_open_loops" });
    expect(JSON.stringify(prompt.messages)).toContain("judge_loop");

    const batch = await call("loop_candidates");
    const ids: string[] = batch.data.map((c: any) => c.chat_id);
    const loops = Object.entries<any>(expectations.chats).filter(([, e]) => e.expect_loop);
    expect([...ids].sort()).toEqual(loops.map(([id]) => id).sort());
    const c2 = batch.data.find((c: any) => c.chat_id === C(2));
    expect(c2.opening).toContain("packing list");
    expect(c2.ending.map((m: any) => m.text).join(" ")).toContain("Let me check the ferry times");
    // The chat that answered its question, though the two titles share no word.
    expect(c2.later.find((l: any) => l.chat_id === C(12))).toMatchObject({ last_word: "Done, that works." });
    // "months" is all these two share.
    const c10 = batch.data.find((c: any) => c.chat_id === C(10));
    expect((c10.later ?? []).map((l: any) => l.chat_id)).not.toContain(C(11));

    expect(await call("judge_loop", { chat_id: C(4), verdict: "open" })).toMatchObject({ error: true, text: expect.stringContaining("needs a summary") });
    await call("judge_loop", { chat_id: C(4), verdict: "open", summary: "Proxmox plan\nnot started", next_step: "Back up the NAS shares" });
    await call("judge_loop", { chat_id: C(2), verdict: "done", summary: "The ferry chat settled it" });
    const rest = await call("loop_candidates", { limit: 1 });
    expect(rest.text).not.toContain(C(4));
    expect((await call("open_loops")).data).toEqual([expect.objectContaining({ chat_id: C(4), summary: "Proxmox plan not started", next_step: "Back up the NAS shares", judged_by: "claude" })]);

    expect((await call("decide_loop", { chat_id: C(4), decision: "dropped" })).error).toBe(false);
    expect(await call("judge_loop", { chat_id: C(4), verdict: "done" })).toMatchObject({ error: true, text: "The owner already decided this one: dropped" });
    expect(await call("judge_loop", { chat_id: C(1), verdict: "done" })).toMatchObject({ error: true });
    expect(await call("decide_loop", { chat_id: C(4), decision: "maybe" })).toMatchObject({ error: true });
    expect(ctx.deps.db.get("SELECT status, decided_by FROM loop WHERE chat_id = ?", [C(4)])).toEqual({ status: "dropped", decided_by: "claude" });
  });

  it("labels a chat, and lists labels without the hidden ones", async () => {
    const { ctx, call } = await connectPinned({ hiddenChats: [C(1)] });
    updateLabels(ctx.deps);
    expect(await call("label_chat", { chat_id: C(4), kind: "decision", value: "Proxmox on the mini PC", message: 2 })).toMatchObject({ error: false });
    expect((await call("labels", { kind: "decision" })).data).toEqual([expect.objectContaining({ chat_id: C(4), message: 2, value: "Proxmox on the mini PC", added_by: "claude" })]);
    expect((await call("labels", { limit: 100 })).text).not.toContain(C(1));
    expect(await call("label_chat", { chat_id: C(1), kind: "topic", value: "x" })).toMatchObject({ error: true });
    expect(await call("label_chat", { chat_id: C(4), kind: "topic", value: "x", message: 99 })).toMatchObject({ error: true, text: "That chat has no message 99" });
  });

  it("keeps hidden chats out of the queue, the excerpts and the decisions", async () => {
    const { call } = await connectPinned({ hiddenChats: [C(10), C(12)] });
    const batch = await call("loop_candidates", { limit: 25 });
    expect(batch.text).toContain(C(2));
    for (const id of [C(10), C(12)]) {
      expect(batch.text).not.toContain(id);
      expect(await call("decide_loop", { chat_id: id, decision: "done" })).toMatchObject({ error: true });
    }
  });
});

describe("the sql runner", () => {
  it("stops a query that never ends, and works again after", async () => {
    const ctx = await everything();
    const sql = createSqlRunner(ctx.paths.db, 1000);
    open.push(sql);
    expect((await sql.run("SELECT count(*) n FROM chat", 5)).rows).toEqual([{ n: 19 }]);
    const endless = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n";
    await expect(sql.run(endless, 5)).rejects.toThrow(/longer than 1 seconds/);
    // It sees changes made since the last query, too.
    ctx.deps.db.run("DELETE FROM chat WHERE id = ?", [C(1)]);
    expect((await sql.run("SELECT count(*) n FROM chat", 5)).rows).toEqual([{ n: 18 }]);
  }, 20_000);
});

describe("hidden settings", () => {
  it("are checked for typos in ch stats, for the owner only", async () => {
    const data = tempDir();
    await everything(data);
    writeFileSync(join(data, "config.json"), JSON.stringify({ hiddenProjects: ["Bike Trip", "Bkie Trip"], hiddenChats: [C(1), "nope"] }));
    const { out } = await ch("stats", "--data", data);
    expect(out).toContain("Hidden from other sessions: 2 chats; 14 visible ones have no known project");
    expect(out).toContain('config.json hides "Bkie Trip", but nothing has that name or ID');
    expect(out).toContain('config.json hides "nope"');
    expect(out).not.toContain('hides "Bike Trip"');
  });

  it("report nothing when nothing is hidden", () => {
    expect(hiddenReport(tempContext().deps.db)).toBeNull();
  });

  it("don't disturb the protocol: ch mcp prints only JSON lines", () => {
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
    const r = spawnSync(process.execPath, [BIN, "mcp", "--data", tempDir()], { input: `${JSON.stringify(init)}\n`, encoding: "utf8", timeout: 10_000 });
    expect(r.status).toBe(0);
    const lines = r.stdout.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(JSON.parse(l).jsonrpc).toBe("2.0");
    expect(r.stderr).toBe("");
  });
});
