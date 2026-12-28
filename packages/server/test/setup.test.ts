import { cpSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyHidden, pathsIn, setupInventory } from "@claude-hub/core";
import { describe, expect, it } from "vitest";
import { importPaths } from "../src/importCommand.ts";
import { indexNotes } from "../src/indexNotes.ts";
import { readSetup } from "../src/setup.ts";
import { ch, fixtures, tempContext, tempDir } from "./helpers.ts";

const NOW = new Date("2026-12-15T12:00:00Z");
const HOMELAB = "b0000000-0000-4000-8000-000000000002";

async function setup(config: object = {}) {
  const ctx = tempContext(tempDir(), () => NOW);
  const dir = tempDir();
  cpSync(join(fixtures, "setup"), dir, { recursive: true });
  const old = new Date("2026-09-02T08:00:00Z");
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) utimesSync(join(f.parentPath, f.name), old, old);
  await importPaths(ctx, ["export-2026-11-01", "export-2026-12-01"].map((e) => join(fixtures, "claude-ai", e)));
  await indexNotes(ctx, { brain: join(dir, "brain"), vault: join(dir, "vault") });
  writeFileSync(
    ctx.paths.config,
    JSON.stringify({ setup: { folders: [join(dir, "projects")], projectNotes: "vault:Projects", savedInstructions: "brain:claude-projects", ...config } }),
  );
  const inventory = async (visibleOnly = false) => setupInventory(ctx.deps.db, await readSetup(ctx), { now: NOW, visibleOnly });
  return { ctx, dir, inventory };
}

describe("the setup inventory", () => {
  it("lists every CLAUDE.md with its age, and what it points to that isn't there", async () => {
    const { dir, inventory } = await setup();
    mkdirSync(join(dir, "projects", "homelab", "node_modules", "x"), { recursive: true });
    writeFileSync(join(dir, "projects", "homelab", "node_modules", "x", "CLAUDE.md"), "someone else's");
    mkdirSync(join(dir, "projects", "long"));
    writeFileSync(join(dir, "projects", "long", "AGENTS.md"), "word ".repeat(9000));
    const { files, problems } = await inventory();
    expect(problems).toEqual([]);
    expect(files.map((f) => [f.path.slice(dir.length + 1), f.flags])).toEqual([
      ["projects/homelab/CLAUDE.md", ["Points to docs/network.md, which isn't there", "Points to ~/no-such-folder/homelab-notes.md, which isn't there"]],
      ["projects/larkspur-map/CLAUDE.md", ["Points to @AGENTS.md, which isn't there"]],
      ["projects/long/AGENTS.md", ["Very long: 45,000 characters, read at the start of every session"]],
    ]);
    expect(files[0]?.changedAt).toBe("2026-09-02T08:00:00.000Z");
  });

  it("compares project notes with their dates, and claude.ai instructions with the saved copies", async () => {
    const { ctx, dir, inventory } = await setup();
    const i = await inventory();
    expect(i.projectNotes).toEqual([
      { path: "vault:Projects/Home Lab.md", title: "Home Lab", status: "building", updated: "2026-09-01", flags: ["Not updated for 105 days, though its status isn't one for a project at rest"] },
      { path: "vault:Projects/Tide Table.md", title: "Tide Table", status: "done", updated: "2026-08-01", flags: ["Changed 32 days after the date it gives"] },
    ]);
    // The rewrapped copy is the same; the other says 60 km where the project says 80.
    expect(i.instructions).toMatchObject([
      { project: "Bike Trip", savedCopy: "brain:claude-projects/bike-trip.md", flags: ["Differs from the saved copy (1 of 1 lines)"] },
      { project: "Home Lab", savedCopy: "brain:claude-projects/home-lab.md", flags: [] },
    ]);
    rmSync(join(dir, "brain", "claude-projects", "home-lab.md"));
    await indexNotes(ctx, { brain: join(dir, "brain") });
    expect((await inventory()).instructions.find((p) => p.project === "Home Lab")).toMatchObject({ savedCopy: null, flags: ["No saved copy"] });
  });

  it("reads memories and routines from the newest export that has them", async () => {
    const { ctx, inventory } = await setup();
    const i = await inventory();
    expect(i.memories).toEqual({
      exportedAt: "2026-12-01T09:00:00.000Z",
      files: [{ path: `/projects/${HOMELAB}/overview.md`, project: "Home Lab", changedAt: "2026-10-01T03:00:00.000Z", flags: [] }],
      projects: [{ id: HOMELAB, project: "Home Lab", chars: 49, flags: [] }],
    });
    expect(i.routines).toEqual({
      exportedAt: "2026-12-01T09:00:00.000Z",
      items: [{ id: "trig_made_up_01", name: "Weekly backup check", schedule: "0 9 * * 1", enabled: true, lastRun: "2026-10-05T09:00:04.000Z", lastStatus: "succeeded", flags: ["Is on, but had not run for 56 days"] }],
    });
    expect(i.flagged).toBe(6);
    for (const n of readdirSync(join(ctx.paths.raw, "claude-ai", "2026-12-01"))) if (/^(memories|claude_code)/.test(n)) rmSync(join(ctx.paths.raw, "claude-ai", "2026-12-01", n));
    expect((await inventory()).memories?.exportedAt).toBe("2026-11-01T09:00:00.000Z");
    rmSync(ctx.paths.raw, { recursive: true });
    expect(await inventory()).toMatchObject({ memories: null, routines: null });
  });

  it("flags memories that are old or belong to nothing, and routines that failed", () => {
    const { deps } = tempContext();
    const i = setupInventory(
      deps.db,
      {
        files: [],
        memories: { exportedAt: null, files: [{ memory_files: [{ path: "/projects/x/a.md", updated_at: "2026-01-01T00:00:00Z" }, { path: "/b.md", updated_at: "2026-12-01T00:00:00Z" }, 7] }, null] },
        routines: {
          exportedAt: "2026-12-10T00:00:00Z",
          routines: [
            { routine_id: "a", name: "A", enabled: true, schedule: { cron: "0 9 * * *" }, created_at: "2026-10-01T00:00:00Z" },
            { routine_id: "b", name: "B", enabled: true, schedule: { cron: "0 9 * * *" } },
            { routine_id: "c", enabled: false, schedule: { run_once_at: "2026-10-01T00:00:00Z" } },
          ],
          runs: [{ routine_id: "b", started_at: "2026-12-08T00:00:00Z", status: "succeeded" }, { routine_id: "b", started_at: "2026-12-09T00:00:00Z", status: "failed" }],
        },
        projectNotes: null,
        savedInstructions: null,
        problems: [],
      },
      { now: NOW },
    );
    expect(i.memories?.files.map((f) => f.flags)).toEqual([["Belongs to a project that isn't in the export", "Not updated for 348 days"], []]);
    expect(i.routines?.items.map((r) => [r.name, r.flags])).toEqual([["A", ["Is on, but never ran in 70 days"]], ["B", ["Its last run didn't succeed"]], ["Unnamed routine", []]]);
    expect(i.projectNotes).toBeNull();
  });

  it("says nothing about hidden projects to other sessions", async () => {
    const { ctx, inventory } = await setup();
    for (const hiddenProjects of [["Home Lab", "homelab"], [HOMELAB, "HOMELAB", "home lab"]]) {
      applyHidden(ctx.deps.db, { hiddenProjects, hiddenChats: [] });
      const text = JSON.stringify({ ...(await inventory(true)), routines: null });
      expect(text).not.toMatch(/home ?lab/i);
      expect(text).not.toContain(HOMELAB);
      expect(text).toContain("Bike Trip");
      expect(JSON.stringify(await inventory())).toContain("Home Lab");
    }
  });

  it("goes on without folders that aren't there, and refuses a config it doesn't understand", async () => {
    const { ctx } = await setup({ folders: [join(tempDir(), "gone")] });
    expect(await readSetup(ctx)).toMatchObject({ files: [], problems: [expect.stringContaining("can't be read")] });
    writeFileSync(ctx.paths.config, '{"setup": {"projectNotes": "/Users/sam/vault"}}');
    expect(await ch("stats", "--data", ctx.paths.root)).toMatchObject({ code: 1, err: expect.stringContaining("setup.projectNotes must look like") });
  });
});

describe("paths in an instructions file", () => {
  it("are told from commands, patterns and links", () => {
    const text = "See `docs/a.md`, `docs/b.ts:12`, `~/x/`, `src/`, `a.md`, `x/*.md`, `/tmp/{n}.json`, `node a/b.js --x`, `https://a.b/c.md`, me@example.com\n@AGENTS.md\n- @docs/more.md\n@types/node is a package\n```\n`docs/no.md`\n```";
    expect(pathsIn(text)).toEqual({ imports: ["AGENTS.md", "docs/more.md"], paths: ["docs/a.md", "docs/b.ts", "~/x/"] });
  });
});
