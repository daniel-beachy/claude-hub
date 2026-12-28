import { createReadStream } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  type AppRecord,
  type ImportResult,
  isRecord,
  type ParsedChat,
  storeImport,
  str,
  TranscriptParser,
  Warnings,
} from "@claude-hub/core";
import type { Context } from "./context.ts";

export const defaultCodeRoot = () => join(homedir(), ".claude", "projects");
export const defaultAppSessions = () =>
  join(homedir(), "Library", "Application Support", "Claude", "claude-code-sessions");

export interface ScanResult {
  /** Sessions found, and how many of them had to be read. */
  sessions: number;
  read: number;
  /** Null when nothing changed, so an hourly scan doesn't fill the import history. */
  imported: ImportResult | null;
}

interface Found {
  sessionId: string;
  path: string;
  mtimeMs: number;
  size: number;
}

export async function scanCode(ctx: Context, options: { root: string; appSessions?: string }): Promise<ScanResult> {
  const { db, now } = ctx.deps;
  const startedAt = now().toISOString();
  const found = await findTranscripts(options.root);
  const records = await readAppRecords(options.appSessions);
  const before = new Map(
    db
      .all<{ session_id: string; path: string; mtime_ms: number; size: number; app_record: string }>("SELECT * FROM code_session")
      .map((r) => [r.session_id, r]),
  );

  const warnings = new Warnings();
  const chats: ParsedChat[] = [];
  const changed: (Found & { appRecord: string })[] = [];
  for (const f of found.values()) {
    const app = records.get(f.sessionId) ?? null;
    const appRecord = JSON.stringify(app);
    const b = before.get(f.sessionId);
    if (b && b.path === f.path && b.mtime_ms === f.mtimeMs && b.size === f.size && b.app_record === appRecord) continue;
    const parser = new TranscriptParser(f.sessionId, warnings);
    for await (const line of createInterface({ input: createReadStream(f.path, "utf8"), crlfDelay: Number.POSITIVE_INFINITY })) {
      parser.add(line);
    }
    const chat = parser.finish(app);
    if (chat) chats.push(chat);
    changed.push({ ...f, appRecord });
  }

  const missing = [...before.keys()].filter((id) => !found.has(id));
  // Every transcript gone at once means a wrong or unmounted folder, not a clean-up.
  const vanished = found.size === 0 && before.size > 0;
  if (vanished) throw new Error("no transcripts found, though earlier scans had some; nothing was changed");

  let imported: ImportResult | null = null;
  if (changed.length > 0 || missing.length > 0) {
    imported = db.transaction(() => {
      const result = storeImport(ctx.deps, {
        source: "claude_code",
        input: "scan",
        exportedAt: startedAt,
        complete: true,
        chats,
        seen: [...found.keys()],
        warnings,
      });
      for (const c of changed) {
        db.run(
          `INSERT INTO code_session (session_id, path, mtime_ms, size, app_record) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (session_id) DO UPDATE SET path = excluded.path, mtime_ms = excluded.mtime_ms,
             size = excluded.size, app_record = excluded.app_record`,
          [c.sessionId, c.path, c.mtimeMs, c.size, c.appRecord],
        );
      }
      for (const id of missing) db.run("DELETE FROM code_session WHERE session_id = ?", [id]);
      return result;
    });
  }
  db.run("INSERT INTO setting (key, value) VALUES ('code_scanned_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [
    JSON.stringify(startedAt),
  ]);
  return { sessions: found.size, read: changed.length, imported };
}

/** `<root>/<project>/<session>.jsonl`. Project folders can be links to one another, so each real one is read once. */
async function findTranscripts(root: string): Promise<Map<string, Found>> {
  const names = await readdir(root).catch(() => {
    throw new Error(`no Claude Code transcripts folder at ${root}`);
  });
  const folders = new Set<string>();
  for (const name of names) {
    const real = await realpath(join(root, name)).catch(() => null);
    if (real && (await stat(real)).isDirectory()) folders.add(real);
  }
  const found = new Map<string, Found>();
  for (const folder of folders) {
    for (const name of await readdir(folder)) {
      // Deeper files, and ones named agent-…, are subagents' transcripts.
      const sessionId = /^([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(name)?.[1];
      if (!sessionId) continue;
      const path = await realpath(join(folder, name)).catch(() => null);
      const info = path ? await stat(path) : null;
      if (!path || !info?.isFile()) continue;
      const file = { sessionId, path, mtimeMs: Math.floor(info.mtimeMs), size: info.size };
      const other = found.get(sessionId);
      if (!other || file.mtimeMs > other.mtimeMs) found.set(sessionId, file);
    }
  }
  return found;
}

/** The desktop app's own records give titles. They're a bonus: missing or odd ones are ignored. */
async function readAppRecords(dir: string | undefined): Promise<Map<string, AppRecord>> {
  const records = new Map<string, AppRecord>();
  if (!dir) return records;
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isFile() || !/^local_.*\.json$/.test(e.name)) continue;
    try {
      const r: unknown = JSON.parse(await readFile(join(e.parentPath, e.name), "utf8"));
      if (isRecord(r) && str(r.cliSessionId)) {
        records.set(str(r.cliSessionId), { title: str(r.title).trim() || null, archived: r.isArchived === true });
      }
    } catch {
      // being written, or not ours
    }
  }
  return records;
}
