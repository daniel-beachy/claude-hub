import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  type ImportResult,
  isoTime,
  type ParsedChat,
  parseGeminiActivity,
  parseGeminiWorkspace,
  storeImport,
  Warnings,
} from "@claude-hub/core";
import { loadConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { copySafely, type FileSource, openSource, sha256File, writeZip } from "./files.ts";

const ACTIVITY = /(^|\/)Gemini Apps\/MyActivity\.html$/;
const WORKSPACE = /(^|\/)Gemini in Workspace\/Conversation History\/conversation_(\d+)\.txt$/;
/** The only files read or kept. The rest of a Takeout is the owner's other Google data. */
const GEMINI = /(^|\/)(My Activity\/Gemini Apps|Gemini in Workspace)\//;
const NAMES = ["Takeout", "My Activity", "Gemini in Workspace"];

/** Is this a Takeout with Gemini in it: a ZIP, or the folder holding (or called) "Takeout"? */
export async function isTakeout(path: string): Promise<boolean> {
  // Look at names first, so pointing at a big folder doesn't read all of it.
  if ((await stat(path)).isDirectory() && !(await readdir(path)).some((n) => NAMES.includes(n))) return false;
  const source = await openSource(path).catch(() => {
    throw new Error(`${basename(path)} can't be opened`);
  });
  try {
    return source.files.some((f) => GEMINI.test(f.path));
  } finally {
    source.close();
  }
}

export async function importTakeout(ctx: Context, path: string): Promise<ImportResult> {
  const keep = loadConfig(ctx.paths).takeout.keep;
  const source = await openSource(path);
  try {
    const warnings = new Warnings();
    const chats: ParsedChat[] = [];
    for (const f of source.files) {
      const number = WORKSPACE.exec(f.path)?.[2];
      if (ACTIVITY.test(f.path)) chats.push(...parseGeminiActivity(await text(source, f.path), warnings));
      else if (number) {
        const chat = parseGeminiWorkspace(await json(source, f.path), number, warnings);
        if (chat) chats.push(chat);
      }
    }
    const exportedAt = takeoutTime(basename(path));
    const kept = await keepRaw(ctx, source, keep, exportedAt);
    return storeImport(ctx.deps, {
      source: "gemini",
      input: basename(path),
      inputSha256: kept,
      exportedAt,
      // A Takeout can leave out deleted or expired activity, so a missing chat proves nothing.
      complete: false,
      chats,
      seen: chats.map((c) => c.sourceId),
      warnings,
    });
  } finally {
    source.close();
  }
}

async function text(source: FileSource, path: string): Promise<string> {
  try {
    return (await source.read(path)).toString("utf8");
  } catch {
    throw new Error("a Gemini file in this Takeout can't be read; download it again");
  }
}

async function json(source: FileSource, path: string): Promise<unknown> {
  const body = await text(source, path);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("a Gemini in Workspace chat isn't valid JSON");
  }
}

/** `takeout-20261222T030405Z-1-001.zip` says when it was made. */
function takeoutTime(name: string): string | null {
  const m = /takeout-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/i.exec(name);
  return m ? isoTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : null;
}

/**
 * Keep `raw/gemini/<date>-<hash>.zip`, once. Returns the hash of the ZIP that
 * came in (of the copy, when a folder came in).
 */
async function keepRaw(ctx: Context, source: FileSource, keep: "gemini" | "whole", exportedAt: string | null): Promise<string> {
  const dir = join(ctx.paths.raw, "gemini");
  const day = (exportedAt ?? ctx.deps.now().toISOString()).slice(0, 10);
  const paths = source.files.map((f) => f.path).filter((p) => keep === "whole" || GEMINI.test(p));
  const have = async (sha: string) =>
    (await readdir(dir).catch(() => [])).some((n) => n.endsWith(keepName(sha, keep)));

  if (source.isZip) {
    const sha = await sha256File(source.location);
    if (await have(sha)) return sha;
    const target = join(dir, `${day}-${keepName(sha, keep)}`);
    if (keep === "whole") await copySafely(source.location, target);
    else await writeZip(target, source, paths);
    return sha;
  }
  const staging = await mkdtemp(join(dirname(dir), ".takeout-"));
  try {
    const zip = join(staging, "takeout.zip");
    await writeZip(zip, source, paths);
    const sha = await sha256File(zip);
    if (!(await have(sha))) await copySafely(zip, join(dir, `${day}-${keepName(sha, keep)}`));
    return sha;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

const keepName = (sha: string, keep: "gemini" | "whole") => `${sha.slice(0, 12)}${keep === "whole" ? "-whole" : ""}.zip`;
