import { cpSync, mkdirSync, readdirSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { importRuns, listLoops, upkeep } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { openSource, writeZip } from "../src/files.ts";
import { sync } from "../src/sync.ts";
import { ch, fixtures, tempContext, tempDir, zippedExport } from "./helpers.ts";

const code = { codeRoot: join(fixtures, "claude-code", "projects"), appSessions: join(fixtures, "claude-code", "app-sessions") };

/** Downloads with things in it that aren't exports. */
async function busyDownloads(): Promise<string> {
  const dir = tempDir();
  const photos = tempDir();
  writeFileSync(join(photos, "beach.txt"), "x");
  mkdirSync(join(photos, "projects"));
  writeFileSync(join(photos, "projects", "plan.txt"), "x");
  await writeZip(join(dir, "photos.zip"), await openSource(photos));
  writeFileSync(join(dir, "broken.zip"), "not a ZIP");
  writeFileSync(join(dir, "manifest-app.json"), "{}");
  writeFileSync(join(dir, "taxes.pdf"), "x");
  mkdirSync(join(dir, "some-app"));
  writeFileSync(join(dir, "some-app", "manifest-v3.json"), "nope");
  return dir;
}

function setup(now = "2026-12-01T12:00:00Z") {
  const clock = { now: new Date(now) };
  const ctx = tempContext(tempDir(), () => clock.now);
  writeFileSync(ctx.paths.config, JSON.stringify({ notes: { brain: join(fixtures, "notes", "brain"), vault: join(fixtures, "notes", "vault") } }));
  const count = (source: string) => ctx.deps.db.get<{ n: number }>("SELECT count(*) n FROM chat WHERE source = ?", [source])?.n;
  return { ctx, clock, count };
}

describe("ch sync", () => {
  it("does it all, passes over what isn't an export, and does nothing the second time", async () => {
    const { ctx, count } = setup();
    const downloads = await busyDownloads();
    const takeout = "takeout-20261128T030405Z-1-001.zip";
    await writeZip(join(downloads, takeout), await openSource(join(fixtures, "gemini")));
    // One export straight in Downloads, one in a folder of its own.
    cpSync(await zippedExport("export-2026-11-01"), downloads, { recursive: true });
    renameSync(await zippedExport("export-2026-12-01"), join(downloads, "claude export"));

    const r = await sync(ctx, { ...code, downloads });
    expect(r).toMatchObject({ failed: [], notices: [] });
    expect(r.imports.map((i) => i.input)).toEqual(["2026-11-01", "2026-12-01", takeout]);
    expect(count("claude_ai")).toBe(11);
    expect(count("gemini")).toBe(6);
    expect(count("claude_code")).toBe(2);
    expect(r.notes.map((n) => n.store)).toEqual(["brain", "vault"]);
    expect(listLoops(ctx.deps.db, { statuses: ["candidate"] }).total).toBeGreaterThan(0);
    expect(ctx.deps.db.get("SELECT 1 FROM label LIMIT 1")).toBeTruthy();
    expect(upkeep(ctx.deps.db, ctx.deps.now()).sync).toEqual({ at: "2026-12-01T12:00:00.000Z", notices: [], failed: [] });

    const runs = importRuns(ctx.deps.db).length;
    const again = await sync(ctx, { ...code, downloads });
    expect(again).toMatchObject({ imports: [], failed: [], notices: [], scan: { imported: null } });
    expect(importRuns(ctx.deps.db).length).toBe(runs);
  });

  it("waits for a missing file with a notice, then imports the whole", async () => {
    const { ctx, count } = setup();
    const downloads = tempDir();
    const whole = await zippedExport("export-2026-12-01");
    const dir = join(downloads, "export");
    cpSync(whole, dir, { recursive: true });
    rmSync(join(dir, "conversations-001.zip"));
    truncateSync(join(dir, "projects-000.zip"), 40); // still downloading

    const first = await sync(ctx, { ...code, downloads });
    expect(first.imports).toEqual([]);
    expect(first.notices).toEqual([expect.stringMatching(/in export waits for (conversations-001|projects-000)\.zip, (conversations-001|projects-000)\.zip\./)]);
    expect(count("claude_ai")).toBe(0);

    for (const f of ["conversations-001.zip", "projects-000.zip"]) cpSync(join(whole, f), join(dir, f));
    const second = await sync(ctx, { ...code, downloads });
    expect(second).toMatchObject({ notices: [], failed: [], imports: [{ input: "2026-12-01", warnings: expect.not.arrayContaining([expect.objectContaining({ code: "MISSING_PART" })]) }] });
    // Clearing out Downloads, but not the manifest, starts nothing again.
    for (const n of readdirSync(dir)) if (n.endsWith(".zip")) rmSync(join(dir, n));
    expect(await sync(ctx, { ...code, downloads })).toMatchObject({ notices: [], failed: [], imports: [] });
  });

  it("imports what's there once the links have expired, and marks nothing gone", async () => {
    const { ctx, clock, count } = setup();
    const downloads = tempDir();
    cpSync(await zippedExport("export-2026-11-01"), join(downloads, "a"), { recursive: true });
    await sync(ctx, { ...code, downloads });
    const dir = join(downloads, "b");
    const whole = await zippedExport("export-2026-12-01");
    cpSync(whole, dir, { recursive: true });
    rmSync(join(dir, "conversations-001.zip"));
    expect((await sync(ctx, { ...code, downloads })).notices.length).toBe(1);
    clock.now = new Date("2026-12-04T12:00:00Z");
    const r = await sync(ctx, { ...code, downloads });
    expect(r.imports).toMatchObject([{ input: "2026-12-01", chatsGone: 0 }]);
    expect(r.imports[0]?.warnings).toContainEqual(expect.objectContaining({ code: "MISSING_PART", count: 1 }));
    expect(await sync(ctx, { ...code, downloads })).toMatchObject({ imports: [], notices: [] });
    // The file turns up after all, while the others have been cleared out.
    for (const n of readdirSync(dir)) if (n.endsWith(".zip")) rmSync(join(dir, n));
    cpSync(join(whole, "conversations-001.zip"), join(dir, "conversations-001.zip"));
    const last = await sync(ctx, { ...code, downloads });
    expect(last.imports).toMatchObject([{ chatsGone: 1 }]);
    expect(count("claude_ai")).toBe(11);
  });

  it("doesn't take an older export's ZIP for the new one's", async () => {
    const { ctx } = setup();
    const downloads = tempDir();
    cpSync(await zippedExport("export-2026-12-01"), downloads, { recursive: true });
    const old = new Date("2026-11-01T10:00:00Z");
    utimesSync(join(downloads, "conversations-000.zip"), old, old);
    const r = await sync(ctx, { ...code, downloads });
    expect(r.imports).toEqual([]);
    expect(r.notices[0]).toContain("waits for conversations-000.zip.");
  });

  it("asks for the manifest when only ZIPs were downloaded", async () => {
    const { ctx } = setup();
    const downloads = tempDir();
    const from = await zippedExport("export-2026-12-01");
    cpSync(join(from, "conversations-000.zip"), join(downloads, "conversations-000.zip"));
    expect((await sync(ctx, { ...code, downloads })).notices).toEqual([expect.stringContaining("manifest isn't with it")]);
    // Once the file came in by hand there's nothing left to say.
    await ch("import", join(downloads, "conversations-000.zip"), "--data", ctx.paths.root);
    expect((await sync(ctx, { ...code, downloads })).notices).toEqual([]);
  });

  it("reads an unzipped Takeout and one that was still downloading", async () => {
    const { ctx, count } = setup();
    const downloads = tempDir();
    writeFileSync(join(downloads, "takeout-20261128T030405Z-1-001.zip"), "PK, half a file");
    expect((await sync(ctx, { ...code, downloads })).notices).toEqual([expect.stringContaining("can't be opened")]);
    rmSync(join(downloads, "takeout-20261128T030405Z-1-001.zip"));
    cpSync(join(fixtures, "gemini", "Takeout"), join(downloads, "Takeout"), { recursive: true });
    expect((await sync(ctx, { ...code, downloads })).imports).toMatchObject([{ source: "gemini", chatsNew: 6 }]);
    expect((await sync(ctx, { ...code, downloads })).imports).toEqual([]);
    expect(count("gemini")).toBe(6);
  });

  it("goes on when a step fails, and says which", async () => {
    const { ctx, count } = setup();
    writeFileSync(ctx.paths.config, JSON.stringify({ notes: { brain: join(tempDir(), "gone") } }));
    const downloads = tempDir();
    const dir = join(downloads, "bad");
    mkdirSync(dir);
    writeFileSync(join(dir, "manifest-0e000000-0000-4000-8000-000000000003-1-0a0a0a0a-2026-12-01-09-00-00.json"), "{");
    cpSync(await zippedExport("export-2026-11-01"), join(downloads, "good"), { recursive: true });
    const r = await sync(ctx, { ...code, downloads });
    expect(r.failed).toEqual(["bad: the export's manifest isn't valid JSON", expect.stringContaining("Notes: the brain folder can't be read")]);
    expect(count("claude_ai")).toBeGreaterThan(0);
    expect(listLoops(ctx.deps.db, { statuses: ["candidate"] }).total).toBeGreaterThan(0);

    const missing = await sync(ctx, { codeRoot: join(downloads, "none"), downloads: join(downloads, "none") });
    expect(missing.notices).toEqual([expect.stringContaining("no folder of Claude Code sessions")]);
    expect(missing.failed[0]).toContain("Downloads: the folder");
    const args = ["sync", "--data", ctx.paths.root, "--root", code.codeRoot, "--app-sessions", code.appSessions];
    expect(await ch(...args, "--downloads", join(downloads, "none"))).toMatchObject({ code: 1, err: expect.stringContaining("Failed: Downloads") });
  });
});
