import { existsSync, readFileSync } from "node:fs";
import { type CoreDeps, coreDeps, migrate } from "@claude-hub/core";
import { openNodeDatabase } from "./nodeDriver.ts";
import { type DataPaths, dataPaths, ensureDataDirs } from "./paths.ts";

export interface Context {
  paths: DataPaths;
  deps: CoreDeps;
  close(): void;
}

/** Open the data folder: make it if needed, and bring the database up to date. */
export function openContext(options: { data?: string; now?: () => Date } = {}): Context {
  const paths = dataPaths(options.data);
  ensureDataDirs(paths);
  const { driver, close } = openNodeDatabase(paths.db);
  try {
    migrate(driver, { now: options.now });
  } catch (err) {
    close();
    throw err;
  }
  return { paths, deps: coreDeps(driver, options.now), close };
}

/** A JSON settings file the owner may write by hand. Missing is fine; broken is an error he should see. */
export function readJsonFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} isn't valid JSON`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${path} must hold a JSON object`);
  return value as Record<string, unknown>;
}
