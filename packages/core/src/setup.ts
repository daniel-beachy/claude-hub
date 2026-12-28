import type { SqlDriver } from "./db/driver.ts";
import { STORES } from "./notes.ts";
import { isoTime, isRecord, list, str } from "./util/text.ts";

/** An instructions file for Claude, as read from disk. */
export interface InstructionsFile {
  path: string;
  chars: number;
  changedAt: string;
  /** Files it sends the reader to that aren't there. */
  missing: string[];
}

/** What comes from outside the database. Whoever runs the hub reads the disk and hands this in. */
export interface SetupSources {
  files: InstructionsFile[];
  /** From the newest claude.ai export that has them: `memories/….json`, parsed. */
  memories: { exportedAt: string | null; files: unknown[] } | null;
  /** From the same place: `routines.json` and `routine_runs.json`, parsed. */
  routines: { exportedAt: string | null; routines: unknown[]; runs: unknown[] } | null;
  /** Note folder with a note per project, as `vault:Some/Folder`. */
  projectNotes: string | null;
  /** Note folder with the owner's own copies of claude.ai project instructions. */
  savedInstructions: string | null;
  /** Things that couldn't be read, for the owner. */
  problems: string[];
}

interface Item {
  /** What's off about it: drifted, stale, or incomplete. Empty when all is well. */
  flags: string[];
}
export interface SetupInventory {
  files: (Item & Omit<InstructionsFile, "missing">)[];
  /** Null when the folder isn't set in config.json. */
  projectNotes: (Item & { path: string; title: string; status: string | null; updated: string | null })[] | null;
  instructions: (Item & { id: string; project: string; chars: number; changedAt: string | null; savedCopy: string | null })[];
  /** False when config.json names no folder of saved copies, so nothing was compared. */
  comparedCopies: boolean;
  /** Null when no export with memories was imported. */
  memories: { exportedAt: string | null; files: (Item & { path: string; project: string | null; changedAt: string | null })[]; projects: (Item & { id: string; project: string; chars: number })[] } | null;
  routines: { exportedAt: string | null; items: (Item & { id: string; name: string; schedule: string | null; enabled: boolean; lastRun: string | null; lastStatus: string | null })[] } | null;
  /** How many things have a flag. */
  flagged: number;
  problems: string[];
}

const DAY = 86_400_000;
const NOTE_STALE_DAYS = 60;
const MEMORY_STALE_DAYS = 180;
const ROUTINE_QUIET_DAYS = 35;
/** Claude Code reads the whole file into every session, and warns above this. */
const LONG_FILE = 40_000;
/** A project at rest needn't have a fresh note. */
const AT_REST = /\b(done|complete[d]?|finished|archived?|paused|dropped|cancel+ed|retired|idea|someday|planned|planning|shipped|on hold)\b/i;

/** Compare the parts of the owner's Claude setup with each other. It reads; nothing is ever changed. */
export function setupInventory(db: SqlDriver, sources: SetupSources, options: { now: Date; visibleOnly?: boolean }): SetupInventory {
  const { now, visibleOnly = false } = options;
  const today = now.getTime();
  const ageDays = (iso: string | null) => (iso ? Math.floor((today - Date.parse(iso)) / DAY) : null);

  const hidden = visibleOnly ? db.all<{ value: string }>("SELECT value FROM hidden WHERE kind = 'project'").map((h) => h.value.toLowerCase()) : [];
  const projects = db.all<{ source_id: string; name: string; instructions: string | null; updated_at: string | null }>(
    `SELECT source_id, name, instructions, updated_at FROM ${visibleOnly ? "visible_project" : "project"} WHERE source = 'claude_ai' ORDER BY name, source_id`,
  );
  const names = new Map(projects.map((p) => [p.source_id, p.name || "Unnamed project"]));

  const files = sources.files
    .filter((f) => !f.path.toLowerCase().split("/").some((part) => hidden.includes(part)))
    .map(({ missing, ...f }) => ({
      ...f,
      flags: [
        ...missing.map((m) => `Points to ${m}, which isn't there`),
        ...(f.chars > LONG_FILE ? [`Very long: ${f.chars.toLocaleString("en-US")} characters, read at the start of every session`] : []),
      ],
    }));

  const projectNotes =
    sources.projectNotes === null
      ? null
      : notesIn(db, sources.projectNotes).flatMap((n) => {
          const matter = frontMatter(n.text);
          const status = matter.get("status") || null;
          const updated = /^\d{4}-\d\d-\d\d/.exec(matter.get("updated") ?? "")?.[0] ?? null;
          // Other notes may live in the folder too; a project's note has one of the two.
          if ((!status && !updated) || hidden.includes(n.title.toLowerCase())) return [];
          const flags: string[] = [];
          if (!status) flags.push("Has no status");
          if (!updated) flags.push("Has no updated date");
          const age = ageDays(updated);
          if (age !== null && age > NOTE_STALE_DAYS && !AT_REST.test(status ?? "")) flags.push(`Not updated for ${age} days, though its status isn't one for a project at rest`);
          const behind = updated ? Math.floor((Date.parse(n.mtime) - Date.parse(updated)) / DAY) : 0;
          if (behind > 7) flags.push(`Changed ${behind} days after the date it gives`);
          return [{ path: n.path, title: n.title, status, updated, flags }];
        });

  const copies = sources.savedInstructions === null ? null : notesIn(db, sources.savedInstructions);
  const instructions = projects
    .filter((p) => (p.instructions ?? "").trim() !== "")
    .map((p) => {
      const text = p.instructions ?? "";
      const copy = copies?.find((n) => [n.title, fileTitle(n.path)].some((t) => plain(t) === plain(p.name))) ?? null;
      const flags: string[] = [];
      if (copies && !copy) flags.push("No saved copy");
      if (copy) {
        // The copy may have a heading and remarks of its own, so look for the instructions inside it.
        const have = words(copy.text);
        const lines = text.split("\n").filter((l) => words(l) !== "");
        const changed = lines.filter((l) => !have.includes(words(l))).length;
        if (!have.includes(words(text))) {
          flags.push(changed > 0 ? `Differs from the saved copy (${changed} of ${lines.length} lines)` : "Differs from the saved copy in the order of its lines");
        }
      }
      return { id: p.source_id, project: p.name || "Unnamed project", chars: text.length, changedAt: p.updated_at, savedCopy: copy?.path ?? null, flags };
    });

  return finish({
    files,
    projectNotes,
    instructions,
    comparedCopies: copies !== null,
    memories: sources.memories && readMemories(sources.memories, names, visibleOnly, ageDays),
    routines: sources.routines && readRoutines(sources.routines),
    problems: sources.problems,
  });
}

function readMemories(
  { exportedAt, files }: NonNullable<SetupSources["memories"]>,
  names: Map<string, string>,
  visibleOnly: boolean,
  ageDays: (iso: string | null) => number | null,
): NonNullable<SetupInventory["memories"]> {
  // To another session a project it can't see and one that's gone look alike, so neither is mentioned.
  const shown = (id: string | null) => !visibleOnly || id === null || names.has(id);
  const gone = (id: string | null) => (id !== null && !names.has(id) ? ["Belongs to a project that isn't in the export"] : []);
  const accounts = files.filter(isRecord);
  return {
    exportedAt,
    files: accounts
      .flatMap((a) => list(a.memory_files).filter(isRecord))
      .map((f) => ({ path: str(f.path), id: /^\/projects\/([^/]+)\//.exec(str(f.path))?.[1] ?? null, changedAt: isoTime(f.updated_at) }))
      .filter((f) => f.path !== "" && shown(f.id))
      .map(({ path, id, changedAt }) => {
        const age = ageDays(changedAt);
        const stale = age !== null && age > MEMORY_STALE_DAYS ? [`Not updated for ${age} days`] : [];
        return { path, project: id && (names.get(id) ?? null), changedAt, flags: [...gone(id), ...stale] };
      }),
    projects: accounts
      .flatMap((a) => (isRecord(a.project_memories) ? Object.entries(a.project_memories) : []))
      .filter(([id]) => shown(id))
      .map(([id, text]) => ({ id, project: names.get(id) ?? "Unknown project", chars: str(text).length, flags: gone(id) })),
  };
}

function readRoutines({ exportedAt, routines, runs }: NonNullable<SetupSources["routines"]>): NonNullable<SetupInventory["routines"]> {
  const last = new Map<string, { at: string; status: string }>();
  for (const r of runs.filter(isRecord)) {
    const at = isoTime(r.started_at) ?? isoTime(r.scheduled_for);
    if (at && at > (last.get(str(r.routine_id))?.at ?? "")) last.set(str(r.routine_id), { at, status: str(r.status) });
  }
  const items = routines.filter(isRecord).map((r) => {
    const schedule = isRecord(r.schedule) ? r.schedule : {};
    const run = last.get(str(r.routine_id));
    const enabled = r.enabled === true && !isoTime(r.ended_at);
    const cron = str(schedule.cron);
    const flags: string[] = [];
    if (enabled && cron) {
      // Compared with the export's date, not today's: later runs can't be in it.
      const since = Date.parse(run?.at ?? isoTime(r.created_at) ?? "");
      const quiet = exportedAt ? Math.floor((Date.parse(exportedAt) - since) / DAY) : 0;
      if (quiet > ROUTINE_QUIET_DAYS) flags.push(run ? `Is on, but had not run for ${quiet} days` : `Is on, but never ran in ${quiet} days`);
    }
    if (enabled && run && /fail|error|timed?.?out|cancel/i.test(run.status)) flags.push("Its last run didn't succeed");
    return {
      id: str(r.routine_id),
      name: str(r.name) || "Unnamed routine",
      schedule: cron || isoTime(schedule.run_once_at),
      enabled,
      lastRun: run?.at ?? null,
      lastStatus: run?.status || null,
      flags,
    };
  });
  return { exportedAt, items };
}

/** Put what needs a look first in every list, and count it. */
function finish(inventory: Omit<SetupInventory, "flagged">): SetupInventory {
  const { files, projectNotes, instructions, memories, routines } = inventory;
  const lists: Item[][] = [files, projectNotes ?? [], instructions, memories?.files ?? [], memories?.projects ?? [], routines?.items ?? []];
  for (const l of lists) l.sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0));
  return { ...inventory, flagged: lists.flat().filter((i) => i.flags.length > 0).length };
}

/** Indexed notes in a folder given as `<store>:<folder>`, deeper ones included. */
function notesIn(db: SqlDriver, folder: string) {
  const prefix = `${folder.replace(/\/+$/, "")}/`;
  return db.all<{ path: string; title: string; mtime: string; text: string }>(
    "SELECT path, title, mtime, text FROM note WHERE substr(path, 1, length(?1)) = ?1 ORDER BY path",
    [prefix],
  );
}

export const isNoteFolder = (value: string) => STORES.some((s) => value.startsWith(`${s}:`) && value.length > s.length + 1);

/** The simple `key: value` lines between the `---` marks. */
function frontMatter(text: string): Map<string, string> {
  const block = /^\ufeff?---\n([\s\S]*?)\n---(\n|$)/.exec(text)?.[1] ?? "";
  const pairs = [...block.matchAll(/^([\w-]+):[ \t]*(.*)$/gm)];
  return new Map(pairs.map((m) => [String(m[1]).toLowerCase(), String(m[2]).trim().replace(/^(["'])(.*)\1$/, "$2")]));
}

const fileTitle = (path: string) => (path.split("/").at(-1) ?? path).replace(/\.md$/i, "");
const plain = (s: string) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const words = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/**
 * Paths an instructions file sends its reader to: `@file` lines, and file paths
 * in `code marks`. Commands, patterns and placeholders aren't paths.
 */
export function pathsIn(text: string): { imports: string[]; paths: string[] } {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  const imports = [...prose.matchAll(/^\s*(?:[-*] )?@([^\s`@]+)\s*$/gm)].map((m) => String(m[1]));
  const paths = [...prose.matchAll(/`([^`\n]+)`/g)]
    .map((m) => String(m[1]).replace(/(:\d+(-\d+)?|#[\w-]+)$/, ""))
    .filter((p) => p.includes("/") && !/[*?{}<>|$=…"]|\.\.\.|:\/\/| -/.test(p) && (/\.[a-z]\w{0,5}$/i.test(p) || (/^[~/]/.test(p) && p.endsWith("/"))));
  return { imports: [...new Set(imports)], paths: [...new Set(paths)] };
}
