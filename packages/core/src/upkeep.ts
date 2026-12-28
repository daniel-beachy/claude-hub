import type { SqlDriver } from "./db/driver.ts";

/** What the last `ch sync` left for the owner to know. */
export interface SyncStatus {
  at: string;
  /** Things that wait for him, like a file still to download. */
  notices: string[];
  /** Steps that failed; the others ran. */
  failed: string[];
}

export interface BackupStatus {
  at: string;
  file: string;
  chats: number;
  messages: number;
}

interface Settings {
  code_scanned_at: string;
  last_sync: SyncStatus;
  last_backup: BackupStatus;
  /** Files in the watched folder already dealt with, by path. */
  sync_seen: Record<string, string>;
}

export function getSetting<K extends keyof Settings>(db: SqlDriver, key: K): Settings[K] | null {
  const row = db.get<{ value: string }>("SELECT value FROM setting WHERE key = ?", [key]);
  return row ? JSON.parse(row.value) : null;
}

export function setSetting<K extends keyof Settings>(db: SqlDriver, key: K, value: Settings[K]): void {
  db.run("INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, JSON.stringify(value)]);
}

/** Backups run daily, so a few days without one means something's wrong. */
export const BACKUP_STALE_DAYS = 3;

export interface Upkeep {
  sync: SyncStatus | null;
  backup: (BackupStatus & { ageDays: number; stale: boolean }) | null;
}

export function upkeep(db: SqlDriver, now: Date): Upkeep {
  const backup = getSetting(db, "last_backup");
  const ageDays = backup ? Math.max(0, Math.floor((now.getTime() - Date.parse(backup.at)) / 86_400_000)) : 0;
  return {
    sync: getSetting(db, "last_sync"),
    backup: backup && { ...backup, ageDays, stale: ageDays > BACKUP_STALE_DAYS },
  };
}
