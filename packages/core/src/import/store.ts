import { createHash } from "node:crypto";
import type { SqlDriver } from "../db/driver.ts";
import type { CoreDeps } from "../deps.ts";
import type { Source } from "../sources.ts";
import type { ParsedChat, ParsedProject, Warning, Warnings } from "./types.ts";

export interface ImportBatch {
  source: Source;
  /** Raw file or folder name, or "scan". */
  input: string;
  inputSha256?: string | null;
  /** When the source made this export; null if it doesn't say. */
  exportedAt?: string | null;
  /** True only if the batch holds every chat there is, so a missing one is gone. */
  complete: boolean;
  projects?: ParsedProject[];
  chats: ParsedChat[];
  /** Every chat ID the source listed, including ones too empty to import. */
  seen: string[];
  /** The owner's own chat → project choices, by source ID. They win over inferred ones. */
  projectMap?: Record<string, string>;
  warnings: Warnings;
}

export interface ImportResult {
  runId: string;
  source: Source;
  input: string;
  chatsNew: number;
  chatsUpdated: number;
  chatsGone: number;
  messagesNew: number;
  warnings: Warning[];
}

interface StoredChat {
  id: string;
  content_hash: string;
  updated_at: string;
  exported_at: string | null;
}

/** Write one parsed export to the database: all of it, or nothing if anything fails. */
export function storeImport(deps: CoreDeps, batch: ImportBatch): ImportResult {
  const { db } = deps;
  const { source } = batch;
  const runId = deps.newId();
  const startedAt = deps.now().toISOString();
  const exportedAt = batch.exportedAt ?? null;
  const result = { runId, source, input: batch.input, chatsNew: 0, chatsUpdated: 0, chatsGone: 0, messagesNew: 0 };

  db.transaction(() => {
    db.run(
      "INSERT INTO import_run (id, source, input, input_sha256, exported_at, complete, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [runId, source, batch.input, batch.inputSha256 ?? null, exportedAt, batch.complete ? 1 : 0, startedAt],
    );
    for (const p of batch.projects ?? []) saveProject(db, source, p);
    const projects = new Set(
      db.all<{ source_id: string }>("SELECT source_id FROM project WHERE source = ?", [source]).map((r) => r.source_id),
    );
    // Importing an old export after a newer one must not turn the clock back.
    const newerFullExport = exportedAt
      ? db.get<{ at: string }>(
          "SELECT max(exported_at) at FROM import_run WHERE source = ? AND complete = 1 AND exported_at > ?",
          [source, exportedAt],
        )?.at
      : undefined;
    const stored = new Map(
      db
        .all<StoredChat>(
          `SELECT c.id, c.content_hash, c.updated_at, r.exported_at
           FROM chat c JOIN import_run r ON r.id = c.last_seen_run WHERE c.source = ?`,
          [source],
        )
        .map((c) => [c.id, c]),
    );

    for (const chat of batch.chats) {
      const id = `${source}:${chat.sourceId}`;
      const before = stored.get(id);
      const hash = contentHash(chat);
      if (before && isOlder(chat, exportedAt, before)) continue;

      const owner = batch.projectMap?.[chat.sourceId];
      const link = owner && projects.has(owner) ? "owner" : "inferred";
      const project = link === "owner" ? owner : chat.projectSourceId;
      const projectId = project && projects.has(project) ? `${source}:${project}` : null;
      if (project && !projectId) batch.warnings.add("UNKNOWN_PROJECT", id);

      const fields: Record<string, string | number | null> = {
        title: chat.title,
        summary: chat.summary ?? null,
        content_hash: hash,
        created_at: chat.createdAt,
        updated_at: chat.updatedAt,
        message_count: chat.messages.length,
        char_count: chat.messages.reduce((n, m) => n + m.text.length, 0),
        grouping: chat.grouping ?? "source",
        scheduled: chat.scheduled ? 1 : 0,
        cwd: chat.cwd ?? null,
        git_branch: chat.gitBranch ?? null,
        url: chat.url ?? null,
        archived: chat.archived ? 1 : 0,
        last_seen_run: runId,
        gone_at: before ? null : (newerFullExport ?? null),
      };
      // A later export can leave out the clue to a chat's project; keep what we knew.
      if (projectId) Object.assign(fields, { project_id: projectId, project_link: link });

      if (!before) {
        insert(db, "chat", { id, source, source_id: chat.sourceId, first_run: runId, ...fields });
        result.chatsNew++;
        result.messagesNew += writeMessages(db, id, chat);
      } else {
        const names = Object.keys(fields);
        db.run(`UPDATE chat SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE id = ?`, [
          ...Object.values(fields),
          id,
        ]);
        if (before.content_hash !== hash) {
          result.chatsUpdated++;
          result.messagesNew += writeMessages(db, id, chat);
        }
      }
    }

    if (batch.complete) {
      const seen = new Set(batch.seen.map((s) => `${source}:${s}`));
      const goneAt = exportedAt ?? startedAt;
      for (const c of stored.values()) {
        if (seen.has(c.id) || (c.exported_at ?? "") > goneAt) continue;
        result.chatsGone += db.run("UPDATE chat SET gone_at = ? WHERE id = ? AND gone_at IS NULL", [goneAt, c.id]).changes;
      }
    }

    db.run(
      `UPDATE import_run SET finished_at = ?, chats_new = ?, chats_updated = ?, chats_gone = ?, messages_new = ?, warnings = ?
       WHERE id = ?`,
      [
        deps.now().toISOString(),
        result.chatsNew,
        result.chatsUpdated,
        result.chatsGone,
        result.messagesNew,
        JSON.stringify(batch.warnings.list()),
        runId,
      ],
    );
  });
  return { ...result, warnings: batch.warnings.list() };
}

/** Is this copy of a chat from before the one we have? Without export dates, go by the last message. */
function isOlder(chat: ParsedChat, exportedAt: string | null, before: StoredChat): boolean {
  if (exportedAt && before.exported_at) return exportedAt < before.exported_at;
  return chat.updatedAt < before.updated_at;
}

/** Changes exactly when something a reader would see changes. */
function contentHash(chat: ParsedChat): string {
  const content = [chat.title, chat.messages.map((m) => [m.role, m.text, m.attachments.map((a) => [a.name, a.text])])];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** Replace a chat's messages, attachments and index rows. Returns how many messages weren't there before. */
function writeMessages(db: SqlDriver, chatId: string, chat: ParsedChat): number {
  const before = new Set(
    db.all<{ id: string }>("SELECT id FROM message WHERE chat_id = ?", [chatId]).map((r) => r.id),
  );
  db.run("DELETE FROM message WHERE chat_id = ?", [chatId]);
  let added = 0;
  const used = new Set<string>();
  chat.messages.forEach((m, seq) => {
    let id = `${chatId}:${m.sourceId}`;
    if (used.has(id)) id = `${id}#${seq}`;
    used.add(id);
    if (!before.has(id)) added++;
    const names = m.attachments.map((a) => a.name);
    const { lastInsertRowid } = insert(db, "message", {
      id,
      chat_id: chatId,
      seq,
      role: m.role,
      created_at: m.createdAt,
      text: m.text,
      char_count: m.text.length,
      attachment_names: names.length > 0 ? JSON.stringify(names) : null,
    });
    m.attachments.forEach((a, i) => {
      if (a.text === null) return; // a name alone lives on the message
      insert(db, "attachment", {
        id: `${id}:a${i}`,
        message_id: id,
        file_name: a.name,
        file_type: a.type,
        size: a.size,
        extracted_text: a.text,
      });
    });
    insert(db, "message_fts", {
      rowid: lastInsertRowid,
      text: m.text,
      title: chat.title,
      attachments: m.attachments.flatMap((a) => [a.name, a.text ?? ""]).join("\n") || null,
    });
  });
  return added;
}

function saveProject(db: SqlDriver, source: Source, p: ParsedProject): void {
  db.run(
    `INSERT INTO project (id, source, source_id, name, description, instructions, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
       instructions = excluded.instructions, created_at = excluded.created_at, updated_at = excluded.updated_at
     WHERE excluded.updated_at IS NULL OR project.updated_at IS NULL OR excluded.updated_at >= project.updated_at`,
    [`${source}:${p.sourceId}`, source, p.sourceId, p.name, p.description, p.instructions, p.createdAt, p.updatedAt],
  );
}

/** Table and column names come from this file only, never from data. */
function insert(db: SqlDriver, table: string, row: Record<string, string | number | null>) {
  const names = Object.keys(row);
  return db.run(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    Object.values(row),
  );
}
