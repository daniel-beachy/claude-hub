import { cpSync, mkdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isAllowedNote, MARK_START, noteTitle, readNote, searchNotes } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { indexNotes } from "../src/indexNotes.ts";
import { ch, dump, expectations, fixtures, readFixture, tempContext, tempDir } from "./helpers.ts";

const SECRET = expectations.notes.never_indexed_term;
function stores() {
  const dir = tempDir();
  cpSync(join(fixtures, "notes"), dir, { recursive: true });
  return { brain: join(dir, "brain"), vault: join(dir, "vault") };
}

describe("the notes index", () => {
  it("holds exactly the notes expected, and nothing private", async () => {
    const ctx = tempContext();
    await indexNotes(ctx, stores());
    const { db } = ctx.deps;
    expect(db.all<any>("SELECT path FROM note ORDER BY path").map((n) => n.path)).toEqual(expectations.notes.indexed);
    expect(dump(ctx)).not.toContain(SECRET);
    for (const c of readFixture("search-cases.json")) {
      if (c.notes_results !== undefined) expect(searchNotes(db, c.query).total).toBe(c.notes_results);
    }
    expect(db.get("SELECT title FROM note WHERE store = 'vault'")).toEqual({ title: "Larkspur Coast bike trip" });
  });

  it("keeps out private folders in any spelling, and links that lead to them", async () => {
    const ctx = tempContext();
    const s = stores();
    symlinkSync(join(s.vault, "80 Private"), join(s.vault, "20 Areas", "shortcut"));
    symlinkSync(join(s.vault, "80 Private", "secret.md"), join(s.brain, "innocent.md"));
    renameSync(join(s.vault, "80 Private"), join(s.vault, "80 PRIVATE"));
    mkdirSync(join(s.vault, "80 private"));
    writeFileSync(join(s.vault, "80 private", "b.md"), SECRET);
    await indexNotes(ctx, s);
    expect(dump(ctx)).not.toContain(SECRET);
    expect(ctx.deps.db.get("SELECT count(*) n FROM note")).toEqual({ n: 3 });
  });

  it("reads only what changed, and drops what's gone or became private", async () => {
    const ctx = tempContext();
    const s = stores();
    const { db } = ctx.deps;
    await indexNotes(ctx, s);
    expect((await indexNotes(ctx, s)).map((r) => [r.notes, r.read, r.removed])).toEqual([[2, 0, 0], [1, 0, 0]]);
    const note = join(s.brain, "hobbies", "sourdough.md");
    writeFileSync(note, "# Bread\n\nSpelt is nutty.");
    utimesSync(note, new Date("2027-01-01"), new Date("2027-01-01"));
    expect((await indexNotes(ctx, s))[0]).toMatchObject({ read: 1, removed: 0 });
    expect(searchNotes(db, "acetone").total).toBe(0);
    expect(searchNotes(db, "spelt").hits[0]).toMatchObject({ path: "brain:hobbies/sourdough.md", title: "Bread" });

    writeFileSync(join(s.vault, "keep.md"), "stays");
    renameSync(join(s.vault, "20 Areas"), join(s.vault, "80 Private", "20 Areas"));
    expect((await indexNotes(ctx, { vault: s.vault }))[0]).toMatchObject({ read: 1, removed: 1 });
    expect(searchNotes(db, "saltmarsh").total).toBe(0);
    // The brain wasn't given this time, so its notes stay.
    expect(searchNotes(db, "spelt").total).toBe(1);
  });

  it("changes nothing when a folder is empty or missing", async () => {
    const ctx = tempContext();
    const s = stores();
    await indexNotes(ctx, s);
    await expect(indexNotes(ctx, { brain: tempDir() })).rejects.toThrow(/nothing was changed/);
    rmSync(s.vault, { recursive: true });
    await expect(indexNotes(ctx, s)).rejects.toThrow(/vault folder can't be read/);
    expect(ctx.deps.db.get("SELECT count(*) n FROM note")).toEqual({ n: 3 });
  });

  it("searches with snippets, filters and hostile input", async () => {
    const ctx = tempContext();
    await indexNotes(ctx, stores());
    const { db } = ctx.deps;
    const r = searchNotes(db, "larkspur coast");
    expect(r.total).toBe(2);
    expect(r.hits[0]?.path).toMatch(/^vault:/); // it's in the title there
    expect(r.hits.every((h) => h.snippet.length > 0)).toBe(true);
    expect(searchNotes(db, "tide").hits[0]?.snippet).toContain(`${MARK_START}tide`);
    expect(searchNotes(db, "larkspur", { store: "brain" }).total).toBe(1);
    expect(searchNotes(db, "larkspur after:2001-01-01").total).toBe(2);
    expect(searchNotes(db, "larkspur before:2001-01-01").total).toBe(0);
    for (const q of ['"', "NEAR(", "title:x", "*", "-a", "source:brain"]) expect(() => searchNotes(db, q)).not.toThrow();
  });

  it("reads a note by its path, and refuses every other path", async () => {
    const ctx = tempContext();
    await indexNotes(ctx, stores());
    const { db } = ctx.deps;
    expect(readNote(db, "brain:ideas/README.md")?.text).toContain("tide-table");
    for (const bad of [
      "vault:80 Private/secret.md",
      "vault:20 Areas/../80 Private/secret.md",
      "vault:../brain/ideas/README.md",
      "brain:/etc/passwd",
      "brain:../../secret.md",
      "vault:.trash/old-note.md",
      "ideas/README.md",
      "",
    ]) {
      expect(readNote(db, bad), bad).toBeNull();
    }
  });

  it("allows Markdown outside hidden and private folders only", () => {
    for (const ok of ["a.md", "80 Private notes/a.md", "x/80 Private/a.md", "ä/b.MD"]) expect(isAllowedNote("vault", ok), ok).toBe(true);
    expect(isAllowedNote("brain", "80 Private/a.md")).toBe(true);
    for (const no of ["a.txt", ".git/a.md", "x/.hidden/a.md", "80 private /a.md", "80 PRIVATE/x/a.md", "a//b.md", "node_modules/x/a.md"]) {
      expect(isAllowedNote("vault", no), no).toBe(false);
    }
  });

  it("titles a note by its first heading, past front matter and code", () => {
    expect(noteTitle("x/My note.md", "---\ntitle: a\n# no\n---\n```sh\n# comment\n```\n## Sub\n# Real one #\n")).toBe("Real one");
    expect(noteTitle("x/My note.md", "no heading")).toBe("My note");
  });

  it("takes its folders from config.json or the command line", async () => {
    const data = tempDir();
    const s = stores();
    expect(await ch("index-notes", "--data", data)).toMatchObject({ code: 2 });
    writeFileSync(join(data, "config.json"), JSON.stringify({ notes: { brain: s.brain } }));
    expect((await ch("index-notes", "--data", data)).out).toBe("brain: 2 notes, 2 new or changed, 0 removed");
    expect((await ch("index-notes", "--vault", s.vault, "--data", data)).out).toContain("vault: 1 notes, 1 new");
    writeFileSync(join(data, "config.json"), JSON.stringify({ notes: { brain: 5 } }));
    expect((await ch("index-notes", "--data", data)).err).toContain("notes.brain must be a folder");
  });
});
