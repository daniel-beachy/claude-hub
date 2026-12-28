import { isRecord } from "@claude-hub/core";
import { readJsonFile } from "./context.ts";
import type { DataPaths } from "./paths.ts";

/** What the owner can set in `config.json`. Everything has a default. */
export interface Config {
  takeout: {
    /** Keep only Gemini's part of a Google Takeout, or all of it (PLAN §12.5). */
    keep: "gemini" | "whole";
  };
}

export function loadConfig(paths: DataPaths): Config {
  const raw = readJsonFile(paths.config);
  const takeout = isRecord(raw.takeout) ? raw.takeout : {};
  const keep = takeout.keep ?? "gemini";
  // Guessing here could copy the owner's whole Google history into a backup.
  if (keep !== "gemini" && keep !== "whole") throw new Error('config.json: takeout.keep must be "gemini" or "whole"');
  return { takeout: { keep } };
}
