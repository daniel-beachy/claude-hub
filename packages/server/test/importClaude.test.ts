import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context } from "../src/context.ts";
import { openSource } from "../src/files.ts";
import { importPaths } from "../src/importCommand.ts";
import { ch, dump, expectations, fixtures, tempContext, tempDir, zippedExport } from "./helpers.ts";

const folder = (name: string) => join(fixtures, "claude-ai", name);
const C = (n: number) => `claude_ai:c1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const chat = (ctx: Context, n: number) => ctx.deps.db.get<any>("SELECT * FROM chat WHERE id = ?", [C(n)]);
const counts = (r: any) => ({ chats_new: r.chatsNew, chats_updated: r.chatsUpdated, chats_gone: r.chatsGone });
/** Everything but the run bookkeeping. */
const content = (ctx: Context) =>
  JSON.stringify([
    ctx.deps.db.all("SELECT * FROM project ORDER BY id"),
    ctx.deps.db.all("SELECT id, title, content_hash, updated_at, project_id, project_link, gone_at FROM chat ORDER BY id"),
    ctx.deps.db.all("SELECT * FROM message ORDER BY rid"),
    ctx.deps.db.all("SELECT * FROM attachment ORDER BY id"),
    ctx.deps.db.all("SELECT rowid, * FROM message_fts ORDER BY rowid"),
  ]);

describe("importing claude.ai exports", () => {
  for (const form of ["folders", "ZIPs"]) {
    it(`gives the expected counts in order, from ${form}`, async () => {
      const ctx = tempContext();
      for (const step of expectations.imports.claude_ai) {
        const name = step.inputs[0].split("/")[1];
        const path = form === "folders" && !step.omit ? folder(name) : await zippedExport(name, step.omit);
        const before = content(ctx);
        const [r] = await importPaths(ctx, [path]);
        const { chats_new, chats_updated, chats_gone } = step;
        expect(counts(r)).toEqual({ chats_new, chats_updated, chats_gone });
        if (step.warnings) {
          expect(Object.fromEntries((r?.warnings ?? []).map((w) => [w.code, w.count]))).toEqual(step.warnings);
        }
        if (chats_new + chats_updated + chats_gone === 0) expect(content(ctx)).toBe(before);
      }
    });
  }

  it("stores chats, projects, attachments and links as expected", async () => {
    const ctx = tempContext();
    await importPaths(ctx, [folder("export-2026-11-01"), folder("export-2026-12-01")]);
    const { db } = ctx.deps;
    for (const [id, e] of Object.entries<any>(expectations.chats)) {
      if (!id.startsWith("claude_ai:")) continue;
      const c = db.get<any>("SELECT * FROM chat WHERE id = ?", [id]);
      expect(c, id).toMatchObject({ title: e.title, message_count: e.messages, project_id: e.project ?? null });
      expect(c.project_link).toBe(e.project_inferred ? "inferred" : null);
      expect(c.gone_at !== null, id).toBe(e.gone_after_second_export ?? false);
      expect(db.get("SELECT count(*) n FROM message WHERE chat_id = ?", [id])).toEqual({ n: e.messages });
    }
    for (const [id, e] of Object.entries<any>(expectations.projects)) {
      const p = db.get<any>("SELECT * FROM project WHERE id = ?", [id]);
      expect(p.name).toBe(e.name);
      expect(p.instructions.startsWith(e.instructions_starts)).toBe(true);
    }
    expect(db.all("SELECT file_name FROM attachment ORDER BY id").map((r: any) => r.file_name)).toEqual(["main.rs", "Pasted text"]);
    expect(db.get("SELECT (SELECT count(*) FROM message) = (SELECT count(*) FROM message_fts) ok")).toEqual({ ok: 1 });
    expect(chat(ctx, 2).first_run).not.toBe(chat(ctx, 2).last_seen_run);
  });

  it("puts injected prompt text in no table, and private files in no table either", async () => {
    const ctx = tempContext();
    await importPaths(ctx, [folder("export-2026-12-01")]);
    const all = dump(ctx);
    expect(all).toContain("Larkspur");
    for (const word of ["quartz-lantern", "ip_address", "@example.com"]) expect(all).not.toContain(word);
  });

  it("doesn't turn the clock back when an older export comes second", async () => {
    const inOrder = tempContext();
    await importPaths(inOrder, [folder("export-2026-11-01")]);
    await importPaths(inOrder, [folder("export-2026-12-01")]);
    const reversed = tempContext();
    await importPaths(reversed, [folder("export-2026-12-01")]);
    const [r] = await importPaths(reversed, [folder("export-2026-11-01")]);
    expect(counts(r)).toEqual({ chats_new: 1, chats_updated: 0, chats_gone: 0 });
    expect(chat(reversed, 2).message_count).toBe(6);
    expect(chat(reversed, 6).gone_at).toBe(chat(inOrder, 6).gone_at);
    expect(chat(reversed, 12).gone_at).toBeNull();
  });

  it("brings a gone chat back when a later export has it again", async () => {
    const ctx = tempContext();
    await importPaths(ctx, [folder("export-2026-11-01"), folder("export-2026-12-01")]);
    expect(chat(ctx, 6).gone_at).toBe("2026-12-01T09:00:00.000Z");
    const later = join(tempDir(), "later");
    cpSync(folder("export-2026-11-01"), later, { recursive: true });
    const manifest = readdirSync(later).find((n) => n.startsWith("manifest-")) as string;
    const text = readFileSync(join(later, manifest), "utf8").replace("2026-11-01T", "2027-01-05T");
    writeFileSync(join(later, manifest), text);
    await importPaths(ctx, [later]);
    expect(chat(ctx, 6).gone_at).toBeNull();
    expect(chat(ctx, 12).gone_at).toBe("2027-01-05T09:00:00.000Z");
  });

  it("takes loose ZIPs without a manifest, and marks nothing gone", async () => {
    const ctx = tempContext();
    await importPaths(ctx, [folder("export-2026-11-01")]);
    const zips = await zippedExport("export-2026-12-01");
    const [r, ...more] = await importPaths(ctx, [join(zips, "conversations-000.zip"), join(zips, "conversations-001.zip")]);
    expect(more).toEqual([]);
    expect(counts(r)).toEqual({ chats_new: 2, chats_updated: 1, chats_gone: 0 });
    // Handing over a folder's files one by one is the same as handing over the folder.
    const all = await importPaths(ctx, readdirSync(zips).map((n) => join(zips, n)));
    expect(all.length).toBe(1);
    expect(counts(all[0])).toEqual({ chats_new: 0, chats_updated: 0, chats_gone: 1 });
  });

  it("uses the owner's project map over a guess", async () => {
    const ctx = tempContext();
    const bike = "b0000000-0000-4000-8000-000000000001";
    writeFileSync(ctx.paths.projectMap, JSON.stringify({ [C(12).split(":")[1] as string]: bike }));
    await importPaths(ctx, [folder("export-2026-12-01")]);
    expect(chat(ctx, 12)).toMatchObject({ project_id: `claude_ai:${bike}`, project_link: "owner" });
    writeFileSync(ctx.paths.projectMap, "{oops");
    await expect(importPaths(ctx, [folder("export-2026-12-01")])).rejects.toThrow(/project-map.json isn't valid JSON/);
  });

  it("changes nothing when a file can't be read, and doesn't quote it", async () => {
    const ctx = tempContext();
    const zips = await zippedExport("export-2026-12-01");
    writeFileSync(join(zips, "conversations-001.zip"), "not a zip");
    await expect(importPaths(ctx, [zips])).rejects.toThrow("conversations-001.zip can't be opened; download it again");
    const unzipped = join(tempDir(), "x");
    cpSync(folder("export-2026-12-01"), unzipped, { recursive: true });
    writeFileSync(join(unzipped, "conversations-001", "conversations.json"), '[{"name": "secret thing" oops');
    const failure = await importPaths(ctx, [unzipped]).catch((e: Error) => e.message);
    expect(failure).toBe("a file in conversations-001.zip isn't valid JSON; download it again");
    expect(ctx.deps.db.get("SELECT (SELECT count(*) FROM chat) + (SELECT count(*) FROM import_run) n")).toEqual({ n: 0 });
    expect(readdirSync(ctx.paths.raw)).toEqual([]);
  });

  it("refuses two exports in one folder, and a manifest pointing elsewhere", async () => {
    const ctx = tempContext();
    const zips = await zippedExport("export-2026-12-01");
    const manifest = readdirSync(zips).find((n) => n.startsWith("manifest-")) as string;
    cpSync(join(zips, manifest), join(zips, "manifest-other.json"));
    await expect(importPaths(ctx, [zips])).rejects.toThrow(/more than one claude.ai export/);
    rmSync(join(zips, manifest));
    writeFileSync(join(zips, "manifest-other.json"), JSON.stringify({ data_files: [{ filename: "../conversations-000.zip" }] }));
    await expect(importPaths(ctx, [zips])).rejects.toThrow(/odd file name/);
  });
});

describe("raw copies", () => {
  it("keep every part once, whole, and the manifest without its links", async () => {
    const ctx = tempContext();
    const zips = await zippedExport("export-2026-12-01");
    await importPaths(ctx, [zips]);
    await importPaths(ctx, [zips]);
    await importPaths(ctx, [folder("export-2026-12-01")]);
    const base = join(ctx.paths.raw, "claude-ai");
    expect(readdirSync(base)).toEqual(["2026-12-01"]);
    const kept = readdirSync(join(base, "2026-12-01"));
    expect(kept.length).toBe(10);
    expect(kept.filter((n) => n.endsWith(".zip")).sort()).toEqual(readdirSync(zips).filter((n) => n.endsWith(".zip")).sort());
    const manifest = readFileSync(join(base, "2026-12-01", kept.find((n) => n.startsWith("manifest-")) as string), "utf8");
    expect(manifest).toContain("conversations-001.zip");
    expect(manifest).not.toMatch(/https?:|export_url/);
    expect(readFileSync(join(base, "2026-12-01", "feedback-000.zip"))).toEqual(readFileSync(join(zips, "feedback-000.zip")));
    const source = await openSource(join(base, "2026-12-01", "projects-000.zip"));
    expect(source.files.map((f) => f.path)).toEqual(readdirSync(join(folder("export-2026-12-01"), "projects-000", "projects")).map((n) => `projects/${n}`));
    source.close();
  });

  it("keep both of two different files with the same name", async () => {
    const ctx = tempContext();
    const a = await zippedExport("export-2026-11-01");
    const b = await zippedExport("export-2026-12-01");
    await importPaths(ctx, [join(a, "conversations-000.zip")]);
    await importPaths(ctx, [join(b, "conversations-000.zip")]);
    expect(readdirSync(join(ctx.paths.raw, "claude-ai", "no-manifest")).length).toBe(2);
  });
});

describe("ch", () => {
  it("imports, says what it did, and fails clearly", async () => {
    const data = tempDir();
    const ok = await ch("import", folder("export-2026-11-01"), "--data", data);
    expect(ok).toMatchObject({ code: 0, err: "" });
    expect(ok.out).toContain("claude_ai (2026-11-01): 9 new, 0 updated, 0 gone; 31 new messages");
    expect(existsSync(join(data, "hub.sqlite"))).toBe(true);
    expect(await ch("import", "--data", data)).toMatchObject({ code: 2 });
    expect(await ch("import", join(data, "nope"), "--data", data)).toMatchObject({ code: 1 });
    expect((await ch("import", fixtures, "--data", data)).err).toMatch(/isn't an export Claude Hub knows/);
    expect(await ch("constructor")).toMatchObject({ code: 2 });
    expect((await ch("help")).out).toContain("ch import");
  });

  it("shape prints keys, types and counts, and no value from the files", async () => {
    // Give a file and a folder telling names, and an object keyed by data.
    const dir = join(tempDir(), "shapes");
    cpSync(folder("export-2026-12-01"), dir, { recursive: true });
    mkdirSync(join(dir, "Divorce papers"));
    renameSync(join(dir, "frames-000"), join(dir, "Divorce papers", "frames-000"));
    writeFileSync(join(dir, "Divorce papers", "lookup.json"), JSON.stringify({ "Rivera, Sam": 1, "b0000000-1": { sam: 2 } }));
    const { out, code } = await ch("shape", dir);
    expect(code).toBe(0);
    expect(out).toContain("[].chat_messages[].content[].type  string×");
    expect(out).toContain("<key>  number×1");
    expect(out).toContain("<name>/frames-000/artifacts/artifacts.json");
    expect(out).not.toMatch(/Divorce|Rivera|b0000000/);
    expect(out).not.toMatch(/\.input\./);

    const keys = new Set<string>();
    const values = new Set<string>();
    const collect = (v: unknown): void => {
      if (typeof v === "string") values.add(v);
      else if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          collect(x);
        }
      }
    };
    for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (f.endsWith(".json")) collect(JSON.parse(readFileSync(join(dir, f), "utf8")));
    }
    expect(values.size).toBeGreaterThan(150);
    const words = new Set(out.split(/[^\w-]+/));
    // Part names such as conversations-000 are file names, which shape does print.
    const known = /^(conversations|projects|memories|feedback|reflections|frames|light_metadata|claude_code_cloud)$/;
    for (const v of values) {
      if (keys.has(v) || known.test(v) || v === "") continue;
      if (/^[\w-]+$/.test(v)) expect(words.has(v), v).toBe(false);
      else expect(out.includes(v), v).toBe(false);
    }
  });
});
