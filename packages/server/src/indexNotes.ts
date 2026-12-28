import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { isAllowedNote, noteTitle, STORES, type Store } from "@claude-hub/core";
import type { Context } from "./context.ts";

export interface NoteIndexResult {
  store: Store;
  notes: number;
  /** Notes read because they're new or changed. */
  read: number;
  removed: number;
  /** Too big to be a note someone wrote. */
  skipped: number;
}

export type NoteRoots = Partial<Record<Store, string>>;

const MAX_BYTES = 2_000_000;

/** Bring the note index up to date with the folders given. A store that isn't given keeps its notes. */
export async function indexNotes(ctx: Context, roots: NoteRoots): Promise<NoteIndexResult[]> {
  const results: NoteIndexResult[] = [];
  for (const store of STORES) {
    const root = roots[store];
    if (root) results.push(await indexStore(ctx, store, root));
  }
  return results;
}

async function indexStore({ deps: { db } }: Context, store: Store, root: string): Promise<NoteIndexResult> {
  const before = new Map(
    db.all<{ path: string; mtime: string }>("SELECT path, mtime FROM note WHERE store = ?", [store]).map((n) => [n.path, n.mtime]),
  );
  const result: NoteIndexResult = { store, notes: 0, read: 0, removed: 0, skipped: 0 };
  const changed: { path: string; title: string; mtime: string; text: string }[] = [];
  const present = new Set<string>();

  for (const path of await findNotes(store, root)) {
    const file = join(root, path);
    const info = await stat(file).catch(() => null); // gone since the listing
    if (!info) continue;
    if (info.size > MAX_BYTES) {
      result.skipped++;
      continue;
    }
    const id = `${store}:${path}`;
    present.add(id);
    const mtime = info.mtime.toISOString();
    if (before.get(id) === mtime) continue;
    const text = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
    changed.push({ path: id, title: noteTitle(path, text), mtime, text });
  }
  if (present.size === 0 && before.size > 0) {
    throw new Error(`no notes found in the ${store} folder, though there were some before; nothing was changed`);
  }

  const removed = [...before.keys()].filter((id) => !present.has(id));
  db.transaction(() => {
    for (const n of changed) {
      db.run(
        `INSERT INTO note (path, store, title, mtime, text) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (path) DO UPDATE SET title = excluded.title, mtime = excluded.mtime, text = excluded.text`,
        [n.path, store, n.title, n.mtime, n.text],
      );
    }
    for (const id of removed) db.run("DELETE FROM note WHERE path = ?", [id]);
  });
  return { ...result, notes: present.size, read: changed.length, removed: removed.length };
}

/** Allowed notes under a root. Links aren't followed: one could lead into a private folder or out of the store. */
async function findNotes(store: Store, root: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch((err) => {
      if (folder === "") throw new Error(`the ${store} folder can't be read: ${root}`);
      if (err.code === "ENOENT") return [];
      throw new Error(`a folder in the ${store} can't be read`);
    });
    for (const e of entries) {
      const path = folder ? `${folder}/${e.name}` : e.name;
      // A folder is allowed if a note in it would be.
      if (e.isDirectory()) {
        if (isAllowedNote(store, `${path}/x.md`)) await visit(path);
      } else if (e.isFile() && isAllowedNote(store, path)) found.push(path);
    }
  };
  await visit("");
  return found.sort();
}
