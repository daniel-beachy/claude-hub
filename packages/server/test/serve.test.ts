import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { labelChat, updateLabels, updateLoops } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { buildServerApp } from "../src/serve.ts";
import { C, everything, tempDir } from "./helpers.ts";

const PORT = 5230;
async function app(options: { dist?: string } = { dist: tempDir() }) {
  const ctx = await everything();
  writeFileSync(ctx.paths.config, '{"setup": {"folders": []}}');
  const server = buildServerApp(ctx, PORT, options);
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const res = await server.request(path, { headers: { host: `127.0.0.1:${PORT}`, ...headers } });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : undefined };
  };
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await server.request(path, { method: "POST", body: JSON.stringify(body), headers: { host: `127.0.0.1:${PORT}`, "content-type": "application/json", ...headers } });
    return { status: res.status, json: await res.json() };
  };
  return { ctx, get, post };
}

describe("the API", () => {
  it("answers every route", async () => {
    const { get } = await app();
    expect((await get("/api/health")).json).toEqual({ ok: true });
    const search = await get(`/api/search?q=${encodeURIComponent('"nail polish"')}`);
    expect(search.json).toMatchObject({ total: 1, hits: [{ id: C(1), matches: 1 }] });
    expect((await get("/api/search?q=rust&limit=1&offset=1")).json).toMatchObject({ offset: 1, hits: [{}] });
    expect((await get("/api/search")).json).toMatchObject({ total: 0, hits: [] });
    const chat = await get(`/api/chats/${encodeURIComponent(C(2))}`);
    expect(chat.json.chat).toMatchObject({ id: C(2), title: "Bike trip packing list", project: { name: "Bike Trip", link: "inferred" } });
    expect(chat.json.messages.length).toBe(6);
    expect((await get(`/api/chats/${encodeURIComponent(C(2))}?from=4`)).json.messages.length).toBe(2);
    expect((await get("/api/stats")).json.sources.length).toBe(3);
    const imports = (await get("/api/imports")).json;
    expect(imports).toMatchObject({ claudeExportAgeDays: 45, staleAfterDays: 30, hidden: null, upkeep: { sync: null, backup: null } });
    expect(imports.runs.length).toBe(4);
    expect(imports.runs[0].source).toBe("claude_code");
    for (const r of imports.runs) for (const w of r.warnings) expect(w.text).not.toBe(w.code);
    expect((await get("/api/setup")).json).toMatchObject({ routines: { items: [{ name: "Weekly backup check" }] }, projectNotes: null });
    expect((await get("/api/stats")).headers.get("cache-control")).toBe("no-store");
  });

  it("lists loops, records decisions, and takes them back", async () => {
    const { ctx, get, post } = await app();
    updateLoops({ ...ctx.deps, now: () => new Date("2026-12-15T12:00:00Z") });
    const waiting = (await get("/api/loops?status=candidate")).json;
    expect(waiting.counts).toMatchObject({ open: 0, candidate: waiting.total });
    expect(waiting.loops[0].why[0]).toBeTruthy();
    const path = `/api/loops/${encodeURIComponent(C(4))}`;
    expect(await post(path, { decision: "done" })).toMatchObject({ status: 200, json: { loop: { status: "done" } } });
    expect((await get("/api/loops?status=done,dropped")).json.loops.map((l: any) => l.chatId)).toEqual([C(4)]);
    expect((await post(path, { decision: null })).json.loop).toMatchObject({ status: "candidate", decidedAt: null });
    // A chat the rules missed can be kept by hand, and let go again.
    const other = `/api/loops/${encodeURIComponent(C(1))}`;
    expect((await get(other)).json).toEqual({ loop: null });
    expect((await post(other, { decision: "keep" })).json.loop.status).toBe("keep");
    expect((await get("/api/loops")).json.loops.map((l: any) => l.chatId)).toEqual([C(1)]);
    expect((await post(other, { decision: null })).json).toEqual({ loop: null });

    expect((await post(path, { decision: "maybe" })).status).toBe(400);
    expect((await post(path, 5)).status).toBe(400);
    expect((await post("/api/loops/nope", { decision: "done" })).status).toBe(400);
    expect((await get("/api/loops?status=lost")).status).toBe(400);
    expect((await post(path, { decision: "done" }, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("shows a chat's labels and takes the owner's word on its subject", async () => {
    const { ctx, get, post } = await app();
    updateLabels(ctx.deps);
    const path = `/api/chats/${encodeURIComponent(C(4))}/labels`;
    const before = (await get(path)).json;
    expect(before.labels.map((l: any) => [l.kind, l.by])).toEqual(expect.arrayContaining([["area", "rules"], ["decision", "rules"]]));
    expect(before.areas).toContain("cooking");
    const area = (r: { json: any }) => r.json.labels.filter((l: any) => l.kind === "area").map((l: any) => [l.value, l.by]);
    labelChat(ctx.deps, C(4), { kind: "area", value: "gadgets", by: "claude" });
    // Another way to write a subject that's there already is that subject.
    expect(area(await post(path, { kind: "area", value: " Cooking " }))).toEqual([["cooking", "owner"]]);
    expect(() => labelChat(ctx.deps, C(4), { kind: "area", value: "gadgets", by: "claude" })).toThrow("The owner put this chat under cooking");
    updateLabels(ctx.deps);
    expect(area(await get(path))).toEqual([["cooking", "owner"]]);
    expect((await post(path, { kind: "saved", value: "In a note" })).json.labels.map((l: any) => l.kind)).toContain("saved");
    for (const bad of [{ kind: "area", value: "  " }, { kind: "area" }, { kind: "decision", value: "x" }, 5]) expect((await post(path, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await get("/api/chats/nope/labels")).status).toBe(404);
    expect((await post(path, { kind: "area", value: "x" }, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("says what's wrong with a bad request", async () => {
    const { get } = await app();
    expect(await get("/api/chats/nope")).toMatchObject({ status: 404, json: { error: "There's no chat with that ID" } });
    expect(await get("/api/search?q=x&offset=-1")).toMatchObject({ status: 400, json: { error: "offset must be a whole number" } });
    expect(await get("/api/nope")).toMatchObject({ status: 404 });
    expect((await get("/api/search?q=%22NEAR(")).status).toBe(200);
  });

  it("doesn't tell the log or the page what went wrong inside", async () => {
    const { ctx, get } = await app();
    ctx.deps.db.exec("DROP VIEW visible_chat; DROP TABLE label; ALTER TABLE chat RENAME TO secretname");
    const r = await get("/api/stats");
    expect(r).toMatchObject({ status: 500, json: { error: "Something went wrong" } });
  });

  it("answers this computer's own pages only", async () => {
    const { get } = await app();
    const refused: Record<string, string>[] = [{ host: "evil.example" }, { host: "127.0.0.1:80" }, { host: "" }, { origin: "https://evil.example" }, { origin: "null" }, { origin: `https://127.0.0.1:${PORT}` }];
    for (const headers of refused) {
      expect((await get("/api/stats", headers)).status, JSON.stringify(headers)).toBe(403);
      expect((await get("/", headers)).status, JSON.stringify(headers)).toBe(403);
    }
    const allowed: Record<string, string>[] = [{ host: `localhost:${PORT}` }, { origin: `http://127.0.0.1:${PORT}` }, { host: "127.0.0.1:5231", origin: "http://127.0.0.1:5231" }];
    for (const headers of allowed) {
      expect((await get("/api/stats", headers)).status, JSON.stringify(headers)).toBe(200);
    }
  });
});

describe("the dashboard's files", () => {
  it("are served with every page path, and nothing outside the folder", async () => {
    const dist = tempDir();
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<p>dashboard</p>");
    writeFileSync(join(dist, "assets", "a.js"), "1");
    const { get } = await app({ dist });
    for (const path of ["/", "/imports", `/chat/${encodeURIComponent(C(1))}`]) expect((await get(path)).text, path).toBe("<p>dashboard</p>");
    const asset = await get("/assets/a.js");
    expect(asset).toMatchObject({ status: 200, text: "1" });
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await get("/")).headers.get("content-security-policy")).toContain("default-src 'self'");
    expect((await get("/..%2f..%2f..%2fetc%2fpasswd")).text).not.toContain("root:");
    expect((await get("/api/nope")).status).toBe(404);
  });

  it("have a stand-in until they're built", async () => {
    const { get } = await app();
    expect(await get("/")).toMatchObject({ status: 503, text: expect.stringContaining("npm run build") });
  });
});

describe("ch serve", () => {
  it("serves until it's stopped, and says when the port is taken", async () => {
    const bin = join(import.meta.dirname, "../bin/ch.js");
    const port = 20_000 + (process.pid % 20_000);
    const start = () => spawn(process.execPath, [bin, "serve", "--port", String(port), "--data", tempDir()], { stdio: "pipe" });
    const server = start();
    try {
      await new Promise((resolve) => server.stdout.once("data", resolve));
      expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
      const second = start();
      let err = "";
      second.stderr.on("data", (d) => (err += d));
      expect(await new Promise((resolve) => second.once("exit", resolve))).toBe(1);
      expect(err).toContain("already in use");
    } finally {
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill("SIGTERM");
      expect(await exited).toBe(0);
    }
  }, 15_000);
});
