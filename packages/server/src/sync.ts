import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { getSetting, type ImportResult, type SyncStatus, setSetting, updateLabels, updateLoops } from "@claude-hub/core";
import { type ClaudeExport, findClaudeExport, importClaudeExport, isClaudePart, type Part, rawFolder } from "./claudeExport.ts";
import { loadConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { openSource } from "./files.ts";
import { indexNotes, type NoteIndexResult } from "./indexNotes.ts";
import { type ScanResult, scanCode } from "./scanCode.ts";
import { importTakeout, isTakeout } from "./takeout.ts";

export interface SyncOptions {
  codeRoot: string;
  appSessions?: string;
  /** The folder to watch; config.json's `downloads` by default. */
  downloads?: string;
}

export interface SyncResult extends SyncStatus {
  scan: ScanResult | null;
  imports: ImportResult[];
  notes: NoteIndexResult[];
}

/** An export's download links stop working after a day, so what's missing after two won't come. */
const WAIT_DAYS = 2;
const DAY = 86_400_000;
/** The full name claude.ai gives a manifest: Downloads can hold other programs' "manifest-….json". */
const EXPORT_MANIFEST = /^manifest-[0-9a-f]{8}-[0-9a-f-]{27}-.*\.json$/i;
const PART_NAME = /^(conversations|projects)-\d+/i;

/** Everything that can run by itself. A step that fails is reported and the rest still run. */
export async function sync(ctx: Context, options: SyncOptions): Promise<SyncResult> {
  const { deps } = ctx;
  const config = loadConfig(ctx.paths);
  const result: SyncResult = { at: deps.now().toISOString(), scan: null, imports: [], notes: [], notices: [], failed: [] };
  const step = async (what: string, run: () => unknown) => {
    try {
      await run();
    } catch (err) {
      result.failed.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  await step("Claude Code", async () => {
    if (!existsSync(options.codeRoot)) result.notices.push("There's no folder of Claude Code sessions here, so none were read.");
    else result.scan = await scanCode(ctx, { root: options.codeRoot, appSessions: options.appSessions });
  });
  await step("Downloads", () => importDownloads(ctx, options.downloads ?? config.downloads, result, step));
  await step("Notes", async () => {
    result.notes = await indexNotes(ctx, config.notes);
  });
  await step("Open loops", () => updateLoops(deps));
  await step("Labels", () => updateLabels(deps, config.areas));

  const { at, notices, failed } = result;
  setSetting(deps.db, "last_sync", { at, notices, failed });
  return result;
}

/** Find exports in the watched folder or one folder down, and import what isn't in the archive yet. */
async function importDownloads(
  ctx: Context,
  folder: string,
  result: SyncResult,
  step: (what: string, run: () => unknown) => Promise<void>,
): Promise<void> {
  const top = await readdir(folder, { withFileTypes: true }).catch(() => {
    throw new Error(`the folder ${folder} can't be read; it may not exist, or this program may not be allowed to look there`);
  });
  const below = top.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => join(folder, e.name));

  const found: { dir: string; export: ClaudeExport }[] = [];
  const zips: string[] = [];
  const folders: string[] = [];
  for (const dir of [folder, ...below]) {
    const names = await readdir(dir).catch(() => null);
    if (!names) continue;
    if (dir !== folder) folders.push(dir);
    const listed = new Set<string>();
    if (names.some((n) => EXPORT_MANIFEST.test(n))) {
      await step(basename(dir), async () => {
        const e = await findClaudeExport(dir);
        if (!e) return;
        found.push({ dir, export: e });
        for (const p of e.parts) listed.add(p.location);
      });
    }
    zips.push(...names.filter((n) => /\.zip$/i.test(n) && !n.startsWith(".")).map((n) => join(dir, n)).filter((p) => !listed.has(p)));
  }

  // Oldest first, so that chats build up in the order they were exported.
  found.sort((a, b) => ((a.export.manifest?.createdAt ?? "") < (b.export.manifest?.createdAt ?? "") ? -1 : 1));
  for (const { dir, export: e } of found) {
    await step(basename(dir), async () => {
      const ready = await readyExport(ctx, dir, e, result.notices);
      if (ready) result.imports.push(await importClaudeExport(ctx, ready));
    });
  }

  // Everything else is told apart by contents. A file is looked into once, until it changes.
  const before = getSetting(ctx.deps.db, "sync_seen") ?? {};
  const seen: Record<string, string> = {};
  for (const path of [...zips, ...folders].sort()) {
    await step(basename(path), async () => {
      const info = await stat(path).catch(() => null);
      if (!info) return;
      const state = `${info.size}:${Math.floor(info.mtimeMs)}`;
      if (before[path] === state || (await handled(ctx, path, info.isFile(), result))) seen[path] = state;
    });
  }
  setSetting(ctx.deps.db, "sync_seen", seen);
}

/** Import a Takeout; pass over anything else. False means look at it again next time. */
async function handled(ctx: Context, path: string, isFile: boolean, result: SyncResult): Promise<boolean> {
  const name = basename(path);
  if (isFile) {
    const source = await openSource(path).catch(() => null);
    if (!source) {
      if (/^takeout-/i.test(name)) result.notices.push(`${name} can't be opened. If its download is finished, download it again.`);
      return false;
    }
    try {
      if (PART_NAME.test(name) && isClaudePart(source) && !(await isKept(ctx, path))) {
        result.notices.push(`${name} is part of a claude.ai export, but its manifest isn't with it. Download the manifest into the same folder too, or run ch import on the file.`);
        return false;
      }
    } finally {
      source.close();
    }
  }
  if (await isTakeout(path)) result.imports.push(await importTakeout(ctx, path));
  return true;
}

/** Is a ZIP of this name and size already in raw/? */
async function isKept(ctx: Context, path: string): Promise<boolean> {
  const { size } = await stat(path);
  const entries = await readdir(join(ctx.paths.raw, "claude-ai"), { recursive: true, withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.name === basename(path) && (await stat(join(e.parentPath, e.name))).size === size) return true;
  }
  return false;
}

/** The export if it should be imported now; null if it's in the archive already or files are still to come. */
async function readyExport(ctx: Context, dir: string, e: ClaudeExport, notices: string[]): Promise<ClaudeExport | null> {
  const { manifest } = e;
  if (!manifest) return null;
  const raw = await rawFolder(ctx, manifest);
  const imported = ctx.deps.db.get("SELECT 1 FROM import_run WHERE source = 'claude_ai' AND input = ? LIMIT 1", [raw.name]) !== undefined;
  const kept = new Set(await readdir(raw.dir).catch(() => []));

  const parts: Part[] = [];
  const missing = [...e.missing];
  let fresh = false;
  for (const part of e.parts) {
    if (await belongs(part, manifest.createdAt)) {
      parts.push(part);
      fresh ||= !kept.has(part.name);
    } else missing.push({ name: part.name, category: part.name.replace(/-\d+\.zip$/i, "") });
  }
  // A file that came in earlier may have been cleared out of Downloads since.
  const waiting = missing.filter((m) => {
    if (!kept.has(m.name)) return true;
    parts.push({ name: m.name, location: join(raw.dir, m.name) });
    return false;
  });
  const old = ctx.deps.now().getTime() - Date.parse(manifest.createdAt ?? "") > WAIT_DAYS * DAY;
  if (waiting.length === 0 || old) {
    if (parts.length > 0 && (fresh || !imported)) return { manifest, parts, missing: waiting };
    if (imported || waiting.length === 0) return null;
  }
  const names = waiting.map((m) => m.name);
  const some = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
  const advice = old
    ? "Its links have expired, so make a new export, or run ch import on the files if the browser unzipped them."
    : "If the browser unzipped a file, download it again and keep the ZIP.";
  notices.push(`The claude.ai export in ${basename(dir)} waits for ${some}. ${advice}`);
  return null;
}

/** A whole ZIP, and not one of the same name left from an earlier export. */
async function belongs(part: Part, createdAt: string | null): Promise<boolean> {
  const { mtimeMs } = await stat(part.location);
  if (createdAt && mtimeMs < Date.parse(createdAt) - DAY) return false;
  const source = await openSource(part.location).catch(() => null); // cut off or still downloading
  source?.close();
  return source !== null;
}
