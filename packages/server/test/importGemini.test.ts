import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSource, writeZip } from "../src/files.ts";
import { importPaths } from "../src/importCommand.ts";
import { ch, dump, expectations, fixtures, tempContext, tempDir } from "./helpers.ts";

const takeout = join(fixtures, "gemini");

/** The fixture as Google sends it: one ZIP, with the owner's other data beside Gemini's. */
async function takeoutZip(): Promise<string> {
  const dir = tempDir();
  cpSync(join(takeout, "Takeout"), join(dir, "in", "Takeout"), { recursive: true });
  mkdirSync(join(dir, "in", "Takeout", "My Activity", "Maps"), { recursive: true });
  writeFileSync(join(dir, "in", "Takeout", "My Activity", "Maps", "MyActivity.html"), "somewhere-private");
  const zip = join(dir, "takeout-20251222T030405Z-1-001.zip");
  await writeZip(zip, await openSource(join(dir, "in")));
  return zip;
}
const kept = async (path: string) => {
  const source = await openSource(path);
  source.close();
  return source.files.map((f) => f.path);
};

describe("importing a Gemini Takeout", () => {
  it("gives the expected counts from a folder and from a ZIP, and a second import changes nothing", async () => {
    for (const path of [takeout, join(takeout, "Takeout"), await takeoutZip()]) {
      const ctx = tempContext();
      const { db } = ctx.deps;
      const [r] = await importPaths(ctx, [path]);
      const e = expectations.imports.gemini;
      expect(r).toMatchObject({ source: "gemini", chatsNew: e.chats, messagesNew: e.messages });
      expect(Object.fromEntries((r?.warnings ?? []).map((w) => [w.code, w.count]))).toEqual(e.skipped_records);
      expect(db.get("SELECT count(*) n FROM chat WHERE scheduled = 1")).toEqual({ n: 1 });
      const before = JSON.stringify(db.all("SELECT * FROM message"));
      const [again] = await importPaths(ctx, [path]);
      expect(again).toMatchObject({ chatsNew: 0, chatsUpdated: 0, chatsGone: 0, messagesNew: 0 });
      expect(JSON.stringify(db.all("SELECT * FROM message"))).toBe(before);
      expect(readdirSync(join(ctx.paths.raw, "gemini")).length).toBe(1);
    }
  });

  it("keeps only Gemini's files, and records the original's name", async () => {
    const ctx = tempContext();
    const zip = await takeoutZip();
    await importPaths(ctx, [zip]);
    const [name = ""] = readdirSync(join(ctx.paths.raw, "gemini"));
    expect(name).toMatch(/^2025-12-22-[0-9a-f]{12}\.zip$/);
    const files = await kept(join(ctx.paths.raw, "gemini", name));
    expect(files.length).toBe(3);
    expect(files.join()).not.toContain("Maps");
    expect(dump(ctx)).not.toContain("somewhere-private");
    expect(ctx.deps.db.get("SELECT input, exported_at FROM import_run")).toEqual({
      input: "takeout-20251222T030405Z-1-001.zip",
      exported_at: "2025-12-22T03:04:05.000Z",
    });
  });

  it("keeps the whole ZIP when config says so, and refuses a setting it doesn't know", async () => {
    const ctx = tempContext();
    const zip = await takeoutZip();
    writeFileSync(ctx.paths.config, JSON.stringify({ takeout: { keep: "whole" } }));
    await importPaths(ctx, [zip]);
    const [name = ""] = readdirSync(join(ctx.paths.raw, "gemini"));
    expect(readFileSync(join(ctx.paths.raw, "gemini", name))).toEqual(readFileSync(zip));
    writeFileSync(ctx.paths.config, JSON.stringify({ takeout: { keep: "all" } }));
    await expect(importPaths(ctx, [zip])).rejects.toThrow(/takeout.keep/);
  });

  it("imports 9,000 records in under 30 seconds", async () => {
    const dir = join(tempDir(), "Takeout", "My Activity", "Gemini Apps");
    mkdirSync(dir, { recursive: true });
    const reply = `<h3>Steps</h3><ul>${"<li><strong>Feed</strong> the starter &amp; wait, then check it again tomorrow.</li>".repeat(60)}</ul><pre><code class="language-py">print(1 &lt; 2)</code></pre>`;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
    let html = "";
    for (let i = 8999; i >= 0; i--) {
      const time = `${months[Math.floor(i / 1500)]} ${1 + (Math.floor(i / 60) % 25)}, 2025, ${1 + (Math.floor(i / 60) % 11)}:${String(i % 60).padStart(2, "0")}:00\u202fAM PST`;
      const link = `https://gemini.google.com/app/${(i % 2500).toString(16).padStart(16, "0")}`;
      html += `<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid"><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">Prompted&nbsp;question ${i}<br>${time}<br>${reply}<br></div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div><div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption"><a href="${link}">${link}</a></div></div></div>`;
    }
    writeFileSync(join(dir, "MyActivity.html"), html);
    const ctx = tempContext();
    const start = performance.now();
    const [r] = await importPaths(ctx, [join(dir, "..", "..")]);
    expect(performance.now() - start).toBeLessThan(30_000);
    expect(r).toMatchObject({ chatsNew: 2500, messagesNew: 18000, warnings: [] });
  }, 60_000);

  it("never prints a value in its shape", async () => {
    const { out } = await ch("shape", takeout);
    expect(out).toContain("Gemini Apps/MyActivity.html");
    expect(out).toContain("div.outer-cell");
    expect(out).toContain("<name>.txt");
    expect(out).not.toMatch(/5a17c0de|ferry|vlan|route-notes|1756832400|Prompted/i);
  });
});
