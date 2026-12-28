import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { type BackupStatus, isRecord, localDay, type SqlDriver, setSetting } from "@claude-hub/core";
import { loadConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { copySafely, openSource, sha256File, writeZip } from "./files.ts";
import { openNodeDatabase } from "./nodeDriver.ts";
import { icloudDrive } from "./paths.ts";

export interface BackupResult extends BackupStatus {
  folder: string;
  /** Raw export files copied this time. */
  rawCopied: number;
  /** Old backups removed. */
  removed: string[];
  notices: string[];
}

const NAME = /^hub-(\d{4}-\d\d-\d\d)\.zip$/;
const DAILY = 14;
/** Tables whose rows are counted before and after, to know the copy is whole. */
const COUNTED = ["chat", "message", "attachment", "message_fts", "note", "loop", "label", "project", "import_run"] as const;
type Counts = Record<(typeof COUNTED)[number], number>;

/**
 * Write `hub-<day>.zip`, with the database and settings, to the backup folder;
 * copy raw exports it doesn't have yet into `raw/` there; then clear out old
 * days. The ZIP is made and checked in the data folder first, so a bad one
 * never replaces a good one.
 */
export async function backup(ctx: Context, options: { to?: string; force?: boolean } = {}): Promise<BackupResult> {
  const { paths, deps } = ctx;
  const folder = options.to ? resolve(options.to) : backupFolder(ctx);
  const inside = relative(paths.root, folder);
  if (inside === "" || !(inside.startsWith("..") || isAbsolute(inside))) {
    throw new Error("the backup folder is inside the data folder; choose another place");
  }
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await clearLeftovers(paths.root, deps.now());

  const at = deps.now();
  const file = `hub-${localDay(at)}.zip`;
  const notices: string[] = [];
  const work = await mkdtemp(join(paths.root, ".backup-"));
  try {
    const contents = join(work, "contents");
    await mkdir(contents);
    const counts = snapshot(deps.db, join(contents, "hub.sqlite"));

    const before = await newestBackup(folder, work);
    if (before.unreadable) notices.push(`${before.unreadable} can't be read, so no old backups were removed`);
    // An emptied or wrong data folder must not push out the backups that could repair it.
    if (!options.force && before.chats > counts.chat) {
      throw new Error(
        `the archive holds ${counts.chat} chats, but the backup ${before.file} has ${before.chats}; nothing was written. If that's right, run it with --force`,
      );
    }

    for (const from of [paths.config, paths.projectMap]) {
      if (existsSync(from)) await copyFile(from, join(contents, relative(paths.root, from)));
    }
    const status: BackupStatus = { at: at.toISOString(), file, chats: counts.chat, messages: counts.message };
    await writeFile(join(contents, "backup.json"), `${JSON.stringify({ ...status, counts }, null, 2)}\n`);
    const zip = join(work, file);
    await writeZip(zip, await openSource(contents));
    await check(zip, work, counts);

    const target = join(folder, file);
    await copySafely(zip, target);
    if ((await sha256File(target)) !== (await sha256File(zip))) throw new Error("the backup didn't arrive whole in the backup folder; run it again");

    const raw = await copyRaw(paths.raw, join(folder, "raw"));
    if (raw.different > 0) {
      throw new Error(`the archive was backed up, but ${raw.different} raw export files differ from their backup copies; neither was changed`);
    }
    const removed = before.unreadable ? [] : await prune(folder);
    setSetting(deps.db, "last_backup", status);
    return { ...status, folder, rawCopied: raw.copied, removed, notices };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function backupFolder(ctx: Context): string {
  const { backupFolder } = loadConfig(ctx.paths);
  if (backupFolder) return backupFolder;
  // Making this folder where there's no iCloud Drive would look like a backup and not be one.
  if (!existsSync(icloudDrive())) throw new Error("iCloud Drive isn't on this computer; set backupFolder in config.json, or give --to <folder>");
  return join(icloudDrive(), "Backups", "claude-hub");
}

function count(db: SqlDriver): Counts {
  return Object.fromEntries(COUNTED.map((t) => [t, db.get<{ n: number }>(`SELECT count(*) n FROM ${t}`)?.n ?? 0])) as Counts;
}

/** A whole copy of the live database. Something may be writing to it meanwhile, so its counts must fall between before and after. */
function snapshot(db: SqlDriver, to: string): Counts {
  const before = count(db);
  db.run("VACUUM INTO ?", [to]);
  const after = count(db);
  const counts = inspect(to);
  for (const t of COUNTED) {
    if (counts[t] < Math.min(before[t], after[t]) || counts[t] > Math.max(before[t], after[t])) {
      throw new Error(`the copy of the database doesn't match (${t}: ${counts[t]} of ${after[t]}); nothing was written`);
    }
  }
  return counts;
}

function inspect(path: string): Counts {
  const { driver, close } = openNodeDatabase(path, { readOnly: true });
  try {
    const result = driver.get<{ integrity_check: string }>("PRAGMA integrity_check(1)")?.integrity_check;
    if (result !== "ok") throw new Error("the copy of the database is damaged; nothing was written");
    return count(driver);
  } finally {
    close();
  }
}

/** Unpack the ZIP again and count what's in it. */
async function check(zip: string, work: string, counts: Counts): Promise<void> {
  const out = join(work, "check.sqlite");
  await unpack(zip, "hub.sqlite", out);
  const found = inspect(out);
  if (COUNTED.some((t) => found[t] !== counts[t])) throw new Error("the backup doesn't hold everything; nothing was written");
}

async function unpack(zip: string, path: string, to: string): Promise<void> {
  const source = await openSource(zip);
  try {
    await pipeline(await source.stream(path), createWriteStream(to, { mode: 0o600 }));
  } finally {
    source.close();
  }
}

async function listBackups(folder: string): Promise<string[]> {
  return (await readdir(folder)).filter((n) => NAME.test(n)).sort();
}

/** How many chats the newest backup holds. iCloud may have to download it first, which can fail. */
async function newestBackup(folder: string, work: string): Promise<{ file: string; chats: number; unreadable?: string }> {
  const file = (await listBackups(folder)).at(-1);
  if (!file) return { file: "", chats: 0 };
  try {
    // A copy, so a file iCloud fetches bit by bit is read once.
    const copy = join(work, `previous-${randomBytes(4).toString("hex")}.zip`);
    await copyFile(join(folder, file), copy);
    const source = await openSource(copy);
    try {
      const json: unknown = JSON.parse((await source.read("backup.json")).toString("utf8"));
      if (!isRecord(json) || typeof json.chats !== "number") throw new Error("not a backup");
      return { file, chats: json.chats };
    } finally {
      source.close();
      await rm(copy, { force: true });
    }
  } catch {
    return { file, chats: 0, unreadable: file };
  }
}

/** Raw files never change once written, so one that's there under its name and size is backed up. */
async function copyRaw(from: string, to: string): Promise<{ copied: number; different: number }> {
  const result = { copied: 0, different: 0 };
  const source = await openSource(from);
  for (const f of source.files) {
    // Names with a dot are half-written files of an import that's running.
    if (f.path.split("/").some((part) => part.startsWith("."))) continue;
    const target = join(to, ...f.path.split("/"));
    const there = await stat(target).catch(() => null);
    if (there) {
      if (there.size !== f.size) result.different++;
      continue;
    }
    const original = join(from, ...f.path.split("/"));
    await copySafely(original, target);
    await chmod(target, 0o600);
    if ((await sha256File(target)) !== (await sha256File(original))) {
      await rm(target, { force: true });
      throw new Error("a raw export file didn't arrive whole in the backup folder; run it again");
    }
    result.copied++;
  }
  return result;
}

/** Which backups to keep: the newest 14 days there are, and the first of every month. */
export function toKeep(files: string[]): Set<string> {
  const sorted = files.filter((n) => NAME.test(n)).sort();
  const keep = new Set(sorted.slice(-DAILY));
  const months = new Set<string>();
  for (const name of sorted) {
    const month = name.slice(0, "hub-YYYY-MM".length);
    if (!months.has(month)) keep.add(name);
    months.add(month);
  }
  return keep;
}

async function prune(folder: string): Promise<string[]> {
  const files = await listBackups(folder);
  const keep = toKeep(files);
  const removed = files.filter((n) => !keep.has(n));
  for (const name of removed) await rm(join(folder, name), { force: true });
  return removed;
}

/** A run that was cut off leaves a copy of the archive behind. */
async function clearLeftovers(root: string, now: Date): Promise<void> {
  for (const name of await readdir(root)) {
    if (!name.startsWith(".backup-")) continue;
    const path = join(root, name);
    const info = await stat(path).catch(() => null);
    if (info && now.getTime() - info.mtimeMs > 86_400_000) await rm(path, { recursive: true, force: true });
  }
}
