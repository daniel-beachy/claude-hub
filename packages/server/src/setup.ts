import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type InstructionsFile, isRecord, list, pathsIn, type SetupSources, STORES } from "@claude-hub/core";
import { loadConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { openSource } from "./files.ts";

const FILES = /^(CLAUDE|AGENTS)(\.local)?\.md$/;
/** Folders that hold other people's code, or copies. */
const SKIP = /^(\..*|node_modules|vendor|third_party|dist|build|out|target|coverage|fixtures|venv|80 private)$/i;
const DEPTH = 4;

/** Read everything the Setup inventory compares. Nothing is written, here or anywhere else. */
export async function readSetup(ctx: Context): Promise<SetupSources> {
  const config = loadConfig(ctx.paths);
  const problems: string[] = [];

  const folders = config.setup.folders ?? [join(homedir(), "projects"), ...STORES.map((s) => config.notes[s]).filter((f) => f !== undefined)];
  const paths = new Set<string>();
  const own = join(homedir(), ".claude", "CLAUDE.md");
  if (!config.setup.folders && existsSync(own)) paths.add(own);
  for (const folder of folders) {
    if (!(await findFiles(folder, DEPTH, paths))) problems.push(`The folder ${folder} can't be read, so its CLAUDE.md files aren't listed.`);
  }
  const files: InstructionsFile[] = [];
  for (const path of [...paths].sort()) {
    const file = await readInstructions(path).catch(() => null);
    if (file) files.push(file);
    else problems.push(`${path} can't be read.`);
  }

  const memories = await fromExport(ctx, "memories", /^([^/]+\/)?memories\/[^/]+\.json$/, problems);
  const cloud = await fromExport(ctx, "claude_code_cloud", /^([^/]+\/)?claude_code_cloud\/(routines|routine_runs)\.json$/, problems);
  const rows = (name: string) =>
    [...(cloud?.files ?? [])].filter(([path]) => path.endsWith(`/${name}.json`)).flatMap(([, json]) => (isRecord(json) ? list(json.claude_code_cloud) : []));
  return {
    files,
    memories: memories && { exportedAt: memories.exportedAt, files: [...memories.files.values()] },
    routines: cloud && { exportedAt: cloud.exportedAt, routines: rows("routines"), runs: rows("routine_runs") },
    projectNotes: config.setup.projectNotes,
    savedInstructions: config.setup.savedInstructions,
    problems,
  };
}

/** False if the folder itself can't be read. Links aren't followed. */
async function findFiles(folder: string, depth: number, found: Set<string>): Promise<boolean> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => null);
  if (!entries) return false;
  for (const e of entries) {
    const path = join(folder, e.name);
    if (e.isFile() && FILES.test(e.name)) found.add(path);
    else if (e.isDirectory() && depth > 0 && !SKIP.test(e.name)) await findFiles(path, depth - 1, found);
  }
  return true;
}

async function readInstructions(path: string): Promise<InstructionsFile> {
  const text = await readFile(path, "utf8");
  const dir = dirname(path);
  const { imports, paths } = pathsIn(text);
  const at = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p.startsWith("/") ? p : join(dir, p));
  const missing = imports.filter((p) => !existsSync(at(p))).map((p) => `@${p}`);
  for (const p of paths) {
    // Outside the home folder it could be another computer's; a relative one counts only if its
    // first folder is here, or else it's a path somewhere else.
    const known = /^[~/]/.test(p) ? at(p).startsWith(`${homedir()}/`) : existsSync(join(dir, String(p.split("/")[0])));
    if (known && !existsSync(at(p))) missing.push(p);
  }
  return { path, chars: text.length, changedAt: (await stat(path)).mtime.toISOString(), missing };
}

/** Some JSON files of one category, from the newest claude.ai export in raw/ that has it. */
async function fromExport(ctx: Context, category: string, wanted: RegExp, problems: string[]) {
  const runs = ctx.deps.db.all<{ input: string; exported_at: string }>(
    "SELECT DISTINCT input, exported_at FROM import_run WHERE source = 'claude_ai' AND exported_at IS NOT NULL ORDER BY exported_at DESC",
  );
  for (const run of runs) {
    const dir = join(ctx.paths.raw, "claude-ai", basename(run.input));
    const parts = (await readdir(dir).catch(() => [])).filter((n) => n.startsWith(`${category}-`) && n.endsWith(".zip")).sort();
    if (parts.length === 0) continue;
    const files = new Map<string, unknown>();
    try {
      for (const part of parts) {
        const source = await openSource(join(dir, part));
        try {
          for (const f of source.files) if (wanted.test(f.path)) files.set(`${part}/${f.path}`, JSON.parse((await source.read(f.path)).toString("utf8")));
        } finally {
          source.close();
        }
      }
      return { exportedAt: run.exported_at, files };
    } catch {
      problems.push(`The ${category} file of the export ${run.input} can't be read.`);
    }
  }
  return null;
}
