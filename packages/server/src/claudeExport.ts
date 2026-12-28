import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  type ImportResult,
  isoTime,
  isRecord,
  list,
  type ParsedChat,
  type ParsedProject,
  parseConversations,
  parseProject,
  storeImport,
  str,
  Warnings,
} from "@claude-hub/core";
import { type Context, readJsonFile } from "./context.ts";
import { copySafely, type FileSource, openSource, sha256File, writeSafely, writeZip } from "./files.ts";

export const MANIFEST = /^manifest-.*\.json$/i;
/** The name claude.ai gives it. A watched folder can hold the "manifest-….json" of other programs too. */
export const MANIFEST_WITH_ID = /^manifest-[0-9a-f]{8}-.*\.json$/i;
const COPY = /( \(\d+\)|-\d)\.json$/i;
// One folder around them is fine: that's what re-zipping an unzipped part gives.
const PROJECT = /^([^/]+\/)?projects\/[^/]+\.json$/;
const CONVERSATIONS = /^([^/]+\/)?conversations\.json$/;
/** What the parts we don't import hold, to know them by their contents. */
const OTHER = /^(memories|claude_code_cloud|reflections|artifacts)\/|^(users|login_history)\.json$/;

export const isClaudePart = (source: FileSource) =>
  source.files.some((f) => CONVERSATIONS.test(f.path) || PROJECT.test(f.path) || OTHER.test(f.path));

export interface Part {
  /** File name in the export, like conversations-000.zip. */
  name: string;
  location: string;
}

export interface ClaudeExport {
  manifest: { text: string; createdAt: string | null; id: string } | null;
  parts: Part[];
  /** Files the manifest lists that aren't there. */
  missing: { name: string; category: string }[];
}

/** Find an export in a folder: its manifest and the parts it lists, as ZIPs or unzipped folders. */
export async function findClaudeExport(dir: string, pattern = MANIFEST): Promise<ClaudeExport | null> {
  const names = (await readdir(dir)).sort();
  // The same manifest downloaded twice is "… (1).json" or "…-2.json".
  const isCopy = (n: string) => COPY.test(n) && names.includes(n.replace(COPY, ".json"));
  const manifests = names.filter((n) => pattern.test(n) && !isCopy(n));
  if (manifests.length === 0) return null;
  if (manifests.length > 1) {
    throw new Error("this folder holds more than one claude.ai export (several manifests); put each in its own folder");
  }
  const text = await readFile(join(dir, String(manifests[0])), "utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("the export's manifest isn't valid JSON");
  }
  if (!isRecord(json) || !Array.isArray(json.data_files)) throw new Error("the export's manifest lists no files");
  const parts: Part[] = [];
  const missing: ClaudeExport["missing"] = [];
  for (const f of json.data_files.filter(isRecord)) {
    const name = str(f.filename);
    // Only plain names: a path here could point outside the folder.
    if (!name || name !== basename(name) || name.startsWith(".")) throw new Error("the export's manifest lists an odd file name");
    const found = [name, name.replace(/\.zip$/i, "")].find((n) => names.includes(n));
    if (found) parts.push({ name, location: join(dir, found) });
    else missing.push({ name, category: str(f.category) || name.replace(/-\d+\.zip$/i, "") });
  }
  return {
    manifest: { text, createdAt: isoTime(json.created_at), id: /^manifest-([0-9a-f]{8})/i.exec(String(manifests[0]))?.[1] ?? "" },
    parts,
    missing,
  };
}

export const loosePart = (location: string): Part => ({
  name: `${basename(location).replace(/\.(zip|json)$/i, "")}.zip`,
  location,
});

export async function importClaudeExport(ctx: Context, found: ClaudeExport): Promise<ImportResult> {
  const warnings = new Warnings();
  const chats = new Map<string, ParsedChat>();
  const seen = new Set<string>();
  const projects: ParsedProject[] = [];

  for (const m of found.missing) warnings.add("MISSING_PART", m.name);
  // Read everything before writing anything: a file that can't be read fails the whole import.
  for (const part of found.parts) {
    const source = await openPart(part);
    try {
      for (const f of source.files) {
        if (CONVERSATIONS.test(f.path)) {
          const parsed = parseConversations(await readJson(source, f.path, part), warnings);
          for (const id of parsed.seen) seen.add(id);
          for (const c of parsed.chats) chats.set(c.sourceId, c);
        } else if (PROJECT.test(f.path)) {
          const p = parseProject(await readJson(source, f.path, part), warnings);
          if (p) projects.push(p);
        }
      }
    } finally {
      source.close();
    }
  }

  const projectMap = Object.fromEntries(
    Object.entries(readJsonFile(ctx.paths.projectMap)).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const raw = await keepRaw(ctx, found);
  const hasChats = found.parts.some((p) => p.name.startsWith("conversations"));
  return storeImport(ctx.deps, {
    source: "claude_ai",
    input: raw.name,
    inputSha256: raw.sha256,
    exportedAt: found.manifest?.createdAt ?? null,
    complete:
      found.manifest?.createdAt != null && hasChats && !found.missing.some((m) => m.category === "conversations"),
    projects,
    chats: [...chats.values()],
    seen: [...seen],
    projectMap,
    warnings,
  });
}

async function openPart(part: Part): Promise<FileSource> {
  try {
    return await openSource(part.location);
  } catch {
    throw new Error(`${part.name} can't be opened; download it again`);
  }
}

async function readJson(source: FileSource, path: string, part: Part): Promise<unknown> {
  // JSON.parse quotes the text it chokes on, so its message must not get out.
  let text: string;
  try {
    text = (await source.read(path)).toString("utf8");
  } catch {
    throw new Error(`a file in ${part.name} can't be read; download it again`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`a file in ${part.name} isn't valid JSON; download it again`);
  }
}

/** The folder in raw/ that holds, or would hold, an export: its day, or its day and a hash when two share one. */
export async function rawFolder(ctx: Context, manifest: NonNullable<ClaudeExport["manifest"]>) {
  const base = join(ctx.paths.raw, "claude-ai");
  const text = withoutLinks(manifest.text);
  const day = manifest.createdAt?.slice(0, 10) ?? "undated";
  const id = createHash("sha256").update(text).digest("hex").slice(0, 8);
  const file = `manifest-${manifest.id || id}.json`;
  const inDay = join(base, day, file);
  const same = existsSync(inDay) && (await readFile(inDay, "utf8")) === text;
  const name = same || !existsSync(join(base, day)) ? day : `${day}-${id}`;
  return { name, dir: join(base, name), file, text };
}

/** Copy the export into raw/claude-ai/<date>/, once. Its private download links are left out. */
async function keepRaw(ctx: Context, found: ClaudeExport): Promise<{ name: string; sha256: string }> {
  const { manifest } = found;
  let name = "no-manifest";
  let dir = join(ctx.paths.raw, "claude-ai", name);
  if (manifest) {
    const raw = await rawFolder(ctx, manifest);
    name = raw.name;
    dir = raw.dir;
    await writeSafely(join(dir, raw.file), (tmp) => writeFile(tmp, raw.text, { mode: 0o600 }));
  }
  const hashes: string[] = [];
  for (const part of found.parts) {
    hashes.push(await keepPart(part, join(dir, part.name)));
  }
  return { name, sha256: createHash("sha256").update(hashes.sort().join("\n")).digest("hex") };
}

async function keepPart(part: Part, target: string): Promise<string> {
  const source = await openPart(part);
  const staged = join(dirname(target), `.${basename(target)}.new`);
  try {
    // A browser may have unzipped the part; raw/ always holds ZIPs.
    if (source.isZip) await copySafely(source.location, staged);
    else await writeZip(staged, source);
  } finally {
    source.close();
  }
  const sha = await sha256File(staged);
  // Never overwrite: a different file of the same name is kept beside it.
  const taken = existsSync(target) && (await sha256File(target)) !== sha;
  await rename(staged, taken ? target.replace(/\.zip$/i, `-${sha.slice(0, 12)}.zip`) : target);
  return sha;
}

function withoutLinks(text: string): string {
  const manifest = JSON.parse(text) as Record<string, unknown>;
  const drop = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(drop)
      : isRecord(v)
        ? Object.fromEntries(Object.entries(v).filter(([, x]) => !/https?:\/\//i.test(str(x))).map(([k, x]) => [k, drop(x)]))
        : v;
  return `${JSON.stringify({ ...(drop(manifest) as object), data_files: list(manifest.data_files).map(drop) }, null, 2)}\n`;
}
