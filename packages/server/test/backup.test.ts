import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { searchChats, upkeep } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { backup, toKeep } from "../src/backup.ts";
import { openSource } from "../src/files.ts";
import { ch, dump, everything, tempContext, tempDir } from "./helpers.ts";

/** Unpack a backup into a new data folder, the way the owner would restore it. */
async function restore(zip: string) {
  const data = tempDir();
  const source = await openSource(zip);
  for (const f of source.files) writeFileSync(join(data, f.path), await source.read(f.path));
  source.close();
  return tempContext(data);
}

/** Every table but the settings, which note the backup itself. VACUUM lists tables in another order. */
const content = (text: string) => text.split("\n").filter((l) => !l.startsWith('["setting"')).sort();

describe("ch backup", () => {
  it("writes a ZIP that restores to the same archive, and the raw exports beside it", async () => {
    const ctx = await everything();
    writeFileSync(ctx.paths.config, '{"hiddenProjects": []}');
    const to = join(tempDir(), "backups");
    const r = await backup(ctx, { to });
    expect(r).toMatchObject({ file: "hub-2027-01-15.zip", chats: 19, removed: [], notices: [] });
    expect(readdirSync(to).sort()).toEqual(["hub-2027-01-15.zip", "raw"]);
    expect(statSync(join(to, r.file)).mode & 0o077).toBe(0);

    const again = await restore(join(to, r.file));
    expect(content(dump(again))).toEqual(content(dump(ctx)));
    expect(searchChats(again.deps.db, '"nail polish"').total).toBe(1);
    expect(readFileSync(again.paths.config, "utf8")).toBe('{"hiddenProjects": []}');

    const raw = await openSource(ctx.paths.raw);
    const copied = await openSource(join(to, "raw"));
    expect(copied.files).toEqual(raw.files);
    expect(r.rawCopied).toBe(raw.files.length);
    // Nothing of the archive stays behind in the data folder.
    expect(readdirSync(ctx.paths.root).filter((n) => n.startsWith(".backup"))).toEqual([]);

    expect(upkeep(ctx.deps.db, ctx.deps.now()).backup).toMatchObject({ file: r.file, ageDays: 0, stale: false });
    expect(upkeep(ctx.deps.db, new Date("2027-01-20T12:00:00Z")).backup).toMatchObject({ ageDays: 5, stale: true });
    expect((await backup(ctx, { to })).rawCopied).toBe(0);
  });

  it("keeps the newest 14 days and the first backup of each month", async () => {
    const to = tempDir();
    let now = new Date(2026, 9, 5, 3);
    const ctx = tempContext(tempDir(), () => now);
    writeFileSync(join(to, "hub-notes.zip"), "not ours");
    for (let i = 0; i < 75; i++) {
      now = new Date(2026, 9, 5 + i, 3);
      // The Mac was off for the first days of December.
      if (now.getMonth() === 11 && now.getDate() < 3) continue;
      await backup(ctx, { to });
    }
    const kept = readdirSync(to).filter((n) => /^hub-\d/.test(n)).sort();
    const daily = Array.from({ length: 14 }, (_, i) => `hub-2026-12-${String(i + 5).padStart(2, "0")}.zip`);
    expect(kept).toEqual(["hub-2026-10-05.zip", "hub-2026-11-01.zip", "hub-2026-12-03.zip", ...daily]);
    expect(existsSync(join(to, "hub-notes.zip"))).toBe(true);
  }, 30_000);

  it("keeps old backups when there was a long gap", () => {
    const old = Array.from({ length: 13 }, (_, i) => `hub-2026-10-${i + 10}.zip`);
    expect(toKeep([...old, "hub-2027-01-02.zip"]).size).toBe(14);
  });

  it("won't let an emptied archive push out good backups", async () => {
    const to = tempDir();
    await backup(await everything(), { to });
    const good = readFileSync(join(to, "hub-2027-01-15.zip"));
    const empty = tempContext(tempDir(), () => new Date("2027-01-15T20:00:00Z"));
    await expect(backup(empty, { to })).rejects.toThrow("holds 0 chats, but the backup hub-2027-01-15.zip has 19");
    expect(readFileSync(join(to, "hub-2027-01-15.zip")).equals(good)).toBe(true);
    expect(await backup(empty, { to, force: true })).toMatchObject({ chats: 0 });
  });

  it("removes nothing when the newest backup can't be read", async () => {
    const to = tempDir();
    for (let i = 10; i < 30; i++) writeFileSync(join(to, `hub-2026-11-${i}.zip`), "broken");
    const ctx = tempContext(tempDir(), () => new Date(2026, 11, 1, 3));
    const r = await backup(ctx, { to });
    expect(r.notices[0]).toContain("hub-2026-11-29.zip can't be read");
    expect(readdirSync(to).filter((n) => n.startsWith("hub-")).length).toBe(21);
  });

  it("says when a raw file and its copy differ, and changes neither", async () => {
    const ctx = await everything();
    const to = tempDir();
    await backup(ctx, { to });
    const file = readdirSync(join(ctx.paths.raw, "gemini"))[0] as string;
    writeFileSync(join(ctx.paths.raw, "gemini", file), "cut off");
    const before = readFileSync(join(to, "raw", "gemini", file));
    await expect(backup(ctx, { to })).rejects.toThrow("1 raw export files differ");
    expect(readFileSync(join(to, "raw", "gemini", file)).equals(before)).toBe(true);
  });

  it("refuses a folder inside the data folder, and clears what a cut-off run left", async () => {
    const ctx = tempContext();
    await expect(backup(ctx, { to: join(ctx.paths.root, "backups") })).rejects.toThrow("inside the data folder");
    const left = join(ctx.paths.root, ".backup-old");
    const running = join(ctx.paths.root, ".backup-new");
    for (const dir of [left, running]) mkdirSync(dir);
    utimesSync(left, new Date("2026-01-01"), new Date("2026-01-01"));
    await backup(ctx, { to: tempDir() });
    expect([existsSync(left), existsSync(running)]).toEqual([false, true]);
  });

  it("runs as a command, with the folder from config.json", async () => {
    const data = tempDir();
    const to = tempDir();
    writeFileSync(join(data, "config.json"), JSON.stringify({ backupFolder: to }));
    expect((await ch("stats", "--data", data)).out).toContain("Never backed up");
    expect(await ch("backup", "--data", data)).toMatchObject({ code: 0, err: "" });
    expect(readdirSync(to).some((n) => /^hub-.*\.zip$/.test(n))).toBe(true);
    expect((await ch("stats", "--data", data)).out).toContain("Last backup: ");
  });
});
