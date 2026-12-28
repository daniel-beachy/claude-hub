import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface DataPaths {
  root: string;
  db: string;
  raw: string;
  config: string;
  projectMap: string;
  logs: string;
}

/** Where backups go unless config.json says otherwise. */
export const icloudDrive = () => join(homedir(), "Library", "Mobile Documents", "com~apple~CloudDocs");

/** Real data lives outside the repo: `--data`, then $CLAUDE_HUB_DATA, then the default folder. */
export function dataPaths(folder?: string): DataPaths {
  const root = resolve(
    folder || process.env.CLAUDE_HUB_DATA || join(homedir(), "Library", "Application Support", "claude-hub"),
  );
  return {
    root,
    db: join(root, "hub.sqlite"),
    raw: join(root, "raw"),
    config: join(root, "config.json"),
    projectMap: join(root, "project-map.json"),
    logs: join(root, "logs"),
  };
}

export function ensureDataDirs(paths: DataPaths): void {
  for (const dir of [paths.root, paths.raw, paths.logs]) mkdirSync(dir, { recursive: true, mode: 0o700 });
}
