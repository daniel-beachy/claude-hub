import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { writeCorpus } from "../../../scripts/gen-fixtures.ts";
import { main } from "../src/cli.ts";
import { type Context, openContext } from "../src/context.ts";
import { openSource, writeZip } from "../src/files.ts";
import { importPaths } from "../src/importCommand.ts";
import { indexNotes } from "../src/indexNotes.ts";
import { scanCode } from "../src/scanCode.ts";

export const fixtures = join(import.meta.dirname, "../../../fixtures");
export const readFixture = (...p: string[]) => JSON.parse(readFileSync(join(fixtures, ...p), "utf8"));
export const expectations = readFixture("expectations.json");

const dirs: string[] = [];
const contexts: Context[] = [];
afterEach(() => {
  for (const c of contexts.splice(0)) c.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ch-test-"));
  dirs.push(dir);
  return dir;
}

/** A context on a temp data folder, closed after the test. */
export function tempContext(data = tempDir(), now?: () => Date): Context {
  const ctx = openContext({ data, now });
  contexts.push(ctx);
  return ctx;
}

/** Run a `ch` command and collect what it prints. */
export async function ch(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** An export fixture as the browser would save it: a manifest and real ZIPs. */
export async function zippedExport(name: string, omit: string[] = []): Promise<string> {
  const from = join(fixtures, "claude-ai", name);
  const to = join(tempDir(), name);
  mkdirSync(to);
  for (const entry of readdirSync(from)) {
    if (omit.includes(entry)) continue;
    if (statSync(join(from, entry)).isDirectory()) await writeZip(join(to, `${entry}.zip`), await openSource(join(from, entry)));
    else cpSync(join(from, entry), join(to, entry));
  }
  return to;
}

/** Every row of every ordinary table and index, as one string. */
export function dump(ctx: Context): string {
  const tables = ctx.deps.db.all<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  return tables.map((t) => JSON.stringify([t.name, ctx.deps.db.all(`SELECT * FROM "${t.name}"`)])).join("\n");
}

/** Import a generated corpus of about 300 chats into a fresh context. */
export async function corpusContext(seed = 1, count = 300) {
  const dir = tempDir();
  const chats = writeCorpus(dir, seed, count);
  const ctx = tempContext();
  const results = await importPaths(ctx, [join(dir, "claude-ai"), join(dir, "gemini")]);
  const scan = await scanCode(ctx, { root: join(dir, "claude-code", "projects") });
  return { ctx, chats, results: [...results, ...(scan.imported ? [scan.imported] : [])] };
}

/** Every fixture, imported and indexed. */
export async function everything(data?: string): Promise<Context> {
  const ctx = tempContext(data, () => new Date("2027-01-15T12:00:00Z"));
  await importPaths(ctx, ["export-2026-11-01", "export-2026-12-01"].map((e) => join(fixtures, "claude-ai", e)));
  await importPaths(ctx, [join(fixtures, "gemini")]);
  const code = join(fixtures, "claude-code");
  await scanCode(ctx, { root: join(code, "projects"), appSessions: join(code, "app-sessions") });
  await indexNotes(ctx, { brain: join(fixtures, "notes", "brain"), vault: join(fixtures, "notes", "vault") });
  return ctx;
}

export const C = (n: number) => `claude_ai:c1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
