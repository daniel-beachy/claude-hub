import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { ImportResult } from "@claude-hub/core";
import { type ClaudeExport, findClaudeExport, importClaudeExport, isClaudePart, loosePart, MANIFEST } from "./claudeExport.ts";
import type { Context } from "./context.ts";
import { openSource } from "./files.ts";
import { importTakeout, isTakeout } from "./takeout.ts";

/** Import whatever the paths hold, telling sources apart by contents, not by name. */
export async function importPaths(ctx: Context, paths: string[]): Promise<ImportResult[]> {
  const exports = new Map<string, ClaudeExport>();
  const loose = new Set<string>();
  const takeouts = new Set<string>();

  for (const given of paths.map((p) => resolve(p))) {
    const info = await stat(given).catch(() => null);
    if (!info) throw new Error(`nothing found at ${given}`);
    const dir = info.isDirectory() ? given : MANIFEST.test(basename(given)) ? dirname(given) : null;
    const found = dir ? await findClaudeExport(dir) : null;
    if (dir && found) {
      exports.set(dir, found);
      continue;
    }
    if (await isTakeout(given)) {
      takeouts.add(given);
      continue;
    }
    const parts = await claudeParts(given);
    if (parts.length === 0) throw new Error(`${basename(given)} isn't an export Claude Hub knows`);
    for (const p of parts) loose.add(p);
  }

  const listed = new Set([...exports.values()].flatMap((e) => e.parts.map((p) => p.location)));
  const unlisted = [...loose].filter((p) => !listed.has(p));
  const results: ImportResult[] = [];
  // Oldest first, so that chats build up in the order they were exported.
  for (const e of [...exports.values()].sort((a, b) => ((a.manifest?.createdAt ?? "") < (b.manifest?.createdAt ?? "") ? -1 : 1))) {
    results.push(await importClaudeExport(ctx, e));
  }
  if (unlisted.length > 0) {
    results.push(await importClaudeExport(ctx, { manifest: null, parts: unlisted.map(loosePart), missing: [] }));
  }
  for (const path of [...takeouts].sort()) results.push(await importTakeout(ctx, path));
  return results;
}

/** The claude.ai parts at a path: itself, or the ZIPs and unzipped parts directly inside it. */
async function claudeParts(path: string): Promise<string[]> {
  if (!(await stat(path)).isDirectory()) return (await isPart(path)) ? [path] : [];
  const entries = await readdir(path, { withFileTypes: true });
  // Look only at the names a part has at its top, so pointing at a big folder doesn't read all of it.
  if (entries.some((e) => e.name === "conversations.json" || e.name === "projects")) return (await isPart(path)) ? [path] : [];
  const parts: string[] = [];
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const inside = join(path, e.name);
    if (e.isDirectory()) {
      const names = await readdir(inside);
      if (!names.includes("conversations.json") && !names.includes("projects")) continue;
    } else if (!/\.zip$/i.test(e.name)) continue;
    if (await isPart(inside).catch(() => false)) parts.push(inside);
  }
  return parts;
}

async function isPart(path: string): Promise<boolean> {
  const source = await openSource(path).catch(() => {
    throw new Error(`${basename(path)} can't be opened`);
  });
  try {
    return isClaudePart(source);
  } finally {
    source.close();
  }
}
