import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_AREAS, type HiddenConfig, isRecord, STORES } from "@claude-hub/core";
import { readJsonFile } from "./context.ts";
import type { NoteRoots } from "./indexNotes.ts";
import type { DataPaths } from "./paths.ts";

/** What the owner can set in `config.json`. Everything has a default. */
export interface Config extends HiddenConfig {
  takeout: {
    /** Keep only Gemini's part of a Google Takeout, or all of it (PLAN §12.5). */
    keep: "gemini" | "whole";
  };
  /** Folders of Markdown notes: `{"brain": "~/brain", "vault": "…"}`. */
  notes: NoteRoots;
  /** Folder where the browser puts downloads; `ch sync` looks here for new exports. */
  downloads: string;
  /** Where `ch backup` writes. Null means iCloud Drive. */
  backupFolder: string | null;
  /** Areas of life and the words that point to them: `{"finances": ["tax", "loan"]}`. Replaces the built-in list. */
  areas: Record<string, string[]>;
}

export function loadConfig(paths: DataPaths): Config {
  const raw = readJsonFile(paths.config);
  const takeout = isRecord(raw.takeout) ? raw.takeout : {};
  const keep = takeout.keep ?? "gemini";
  // Guessing here could copy the owner's whole Google history into a backup.
  if (keep !== "gemini" && keep !== "whole") throw new Error('config.json: takeout.keep must be "gemini" or "whole"');
  const notes: NoteRoots = {};
  if (raw.notes !== undefined && !isRecord(raw.notes)) throw new Error('config.json: notes must look like {"brain": "~/brain"}');
  for (const store of STORES) {
    const root = folder(raw.notes?.[store], `notes.${store}`);
    if (root) notes[store] = root;
  }
  return {
    takeout: { keep },
    notes,
    downloads: folder(raw.downloads, "downloads") ?? join(homedir(), "Downloads"),
    backupFolder: folder(raw.backupFolder, "backupFolder"),
    areas: loadAreas(raw.areas),
    hiddenProjects: textList(raw.hiddenProjects, "hiddenProjects"),
    hiddenChats: textList(raw.hiddenChats, "hiddenChats"),
  };
}

function folder(value: unknown, name: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") throw new Error(`config.json: ${name} must be a folder`);
  return expandHome(value);
}

function loadAreas(value: unknown): Record<string, string[]> {
  if (value === undefined) return DEFAULT_AREAS;
  if (!isRecord(value)) throw new Error('config.json: areas must look like {"finances": ["tax", "loan"]}');
  return Object.fromEntries(Object.entries(value).map(([area, words]) => [area, textList(words, `areas.${area}`)]));
}

function textList(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new Error(`config.json: ${name} must be a list of texts`);
  return value;
}

export const expandHome = (path: string) => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path));
