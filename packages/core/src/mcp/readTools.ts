import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CHAT_SORTS, type ChatInfo, chatToMarkdown, listChats, readChat, resolveChatId, speaker } from "../chats.ts";
import { hiddenReport } from "../hidden.ts";
import { LOOP_STATUSES, type Loop, listLoops, OPEN_STATUSES } from "../loops.ts";
import { readNote, STORES, searchNotes } from "../notes.ts";
import { parseQuery } from "../search/query.ts";
import { type ChatHit, markWith, searchChats } from "../search/search.ts";
import { EXPORT_STALE_DAYS, exportAgeDays, stats } from "../stats.ts";
import { upkeep } from "../upkeep.ts";
import type { McpContext } from "./server.ts";
import { chatFilterInput, page, range, ToolError, tool } from "./tool.ts";

const visibleOnly = true;
const QUERY = z.string().min(1).describe('Words, "phrases", -exclusions and filters such as source:gemini after:2026-10-01');

export function registerReadTools(server: McpServer, ctx: McpContext): void {
  const { db, now } = ctx.deps;

  tool(server, ctx, "overview", {
    title: "Overview",
    description: "What the archive holds: chats and messages per source with their dates, last imports, how old the claude.ai export is, notes indexed, open loops, and when it last synced and backed up.",
    input: {},
  }, () => {
    const { sources } = stats(db, { visibleOnly });
    const age = exportAgeDays(db, now());
    const hidden = hiddenReport(db);
    const notes = db.all<{ store: string; notes: number; newest: string }>("SELECT store, count(*) notes, max(mtime) newest FROM note GROUP BY store");
    const loops = (statuses: typeof OPEN_STATUSES) => listLoops(db, { statuses, visibleOnly, limit: 1 }).total;
    const nudge =
      age !== null && age > EXPORT_STALE_DAYS
        ? ` The claude.ai export is ${age} days old, so newer claude.ai chats are missing. Suggest a new one: Settings > Privacy > Export data.`
        : "";
    const { sync, backup } = upkeep(db, now());
    const backupNudge = backup?.stale ? ` The last backup is ${backup.ageDays} days old; tell the owner.` : "";
    const total = sources.reduce((n, s) => n + s.chats, 0);
    return {
      summary: `${total} chats.${nudge}${backupNudge}`,
      data: {
        sources,
        claudeExportAgeDays: age,
        notes,
        openLoops: loops(OPEN_STATUSES),
        loopCandidates: loops(["candidate"]),
        lastSync: sync,
        lastBackup: backup?.at ?? "never",
        // Say that something is hidden, never what.
        hidden: hidden && {
          note: "The owner hid some projects or chats from this server.",
          chatsWithNoKnownProject: hidden.unknownProject,
          settingsThatMatchNothing: hidden.unmatched.length || null,
        },
      },
    };
  });

  tool(server, ctx, "search_chats", {
    title: "Search chats",
    description: "Full-text search over past chats, best match first, with snippets (matches in **bold**).",
    input: { query: QUERY, ...chatFilterInput, role: z.enum(["user", "assistant"]).optional().describe("Only what the owner wrote, or only replies"), ...page },
  }, ({ query, limit, offset, ...filters }) => {
    const r = searchChats(db, { ...parseQuery(query), ...defined(filters) }, { limit, offset, visibleOnly });
    return {
      summary: [range(r.offset, r.hits.length, r.total, "chats"), ...r.problems].join(" "),
      data: r.hits.length > 0 ? r.hits.map(hit) : undefined,
    };
  });

  tool(server, ctx, "get_chat", {
    title: "Read a chat",
    description: "One chat as Markdown, a page at a time. Its last line says where to go on.",
    input: {
      chat_id: z.string().describe("ID from another tool, or the ID in the chat's link"),
      from: z.number().int().min(0).optional().describe("Message to start at; matches the message number in a search result"),
      char: z.number().int().min(0).optional().describe("Character to start at inside that message, when a long one was cut"),
      limit: z.number().int().min(1).optional().describe("At most this many messages"),
      max_chars: z.number().int().min(500).max(100_000).optional().describe("Size of a page, 20,000 by default"),
    },
  }, ({ chat_id, from, char, limit, max_chars }) => {
    const id = resolveChatId(db, chat_id, { visibleOnly });
    const found = id && readChat(db, id, { from, char, limit, maxChars: max_chars ?? 20_000 });
    if (!found) throw new ToolError(`No chat has the ID ${chat_id}.`);
    return { text: chatToMarkdown(found) };
  });

  tool(server, ctx, "list_chats", {
    title: "List chats",
    description: "Chats by source, project and the date they were last active, newest or longest first.",
    input: { ...chatFilterInput, sort: z.enum(Object.keys(CHAT_SORTS) as [keyof typeof CHAT_SORTS]).optional(), ...page },
  }, (args) => {
    const r = listChats(db, { ...args, visibleOnly });
    return { summary: range(r.offset, r.chats.length, r.total, "chats"), data: r.chats.length > 0 ? r.chats.map(brief) : undefined };
  });

  tool(server, ctx, "search_notes", {
    title: "Search notes",
    description: "Full-text search over the owner's Markdown notes in the brain and the vault.",
    input: { query: QUERY, store: z.enum(STORES).optional(), ...page },
  }, ({ query, ...options }) => {
    const r = searchNotes(db, query, options);
    return {
      summary: [range(r.offset, r.hits.length, r.total, "notes"), ...r.problems].join(" "),
      data: r.hits.length > 0 ? r.hits.map(noteHit) : undefined,
    };
  });

  tool(server, ctx, "read_note", {
    title: "Read a note",
    description: "One note's full text, by the path search_notes gives (<store>:<path>).",
    input: { path: z.string(), char: z.number().int().min(0).optional().describe("Character to start at, for a long note") },
  }, ({ path, char = 0 }) => {
    const note = readNote(db, path);
    if (!note) throw new ToolError("There's no such note in the index. Paths look like brain:ideas/README.md; private folders can't be read.");
    const end = char + 40_000;
    const more = end < note.text.length ? `\n\n_More: continue from character ${end}._` : "";
    return { summary: `${note.path} · changed ${note.modifiedAt.slice(0, 10)}`, text: note.text.slice(char, end) + more };
  });

  tool(server, ctx, "search_everything", {
    title: "Search chats and notes",
    description: "One search over chats and notes together, the best of each. Good first step for a question about the past.",
    input: { query: QUERY, limit: z.number().int().min(1).max(20).optional().describe("Results of each kind, 8 by default") },
  }, ({ query, limit = 8 }) => {
    const chats = searchChats(db, query, { limit, visibleOnly });
    const notes = searchNotes(db, query, { limit });
    return {
      summary: [`${chats.total} chats and ${notes.total} notes match.`, ...chats.problems].join(" "),
      data: { chats: chats.hits.map(hit), notes: notes.hits.map(noteHit) },
    };
  });

  tool(server, ctx, "open_loops", {
    title: "Open loops",
    description: "Chats left mid-thread, with what's hanging and the next step. By default those judged open or kept by the owner.",
    input: { status: z.enum(LOOP_STATUSES).optional(), ...page },
  }, ({ status, limit, offset }) => {
    const r = listLoops(db, { statuses: status && [status], limit, offset, visibleOnly });
    return {
      summary: range(r.offset, r.loops.length, r.total, "loops"),
      data: r.loops.length > 0 ? r.loops.map(loopRow) : undefined,
    };
  });

  tool(server, ctx, "stats", {
    title: "Stats",
    description: "Chats begun and messages written per month and source, and labels per month.",
    input: {},
  }, () => {
    const { months } = stats(db, { visibleOnly });
    const labels = db.all(
      `SELECT substr(c.updated_at, 1, 7) month, l.kind, l.value, count(DISTINCT c.id) chats
       FROM label l JOIN visible_chat c ON c.id = l.chat_id WHERE l.kind IN ('area', 'topic')
       GROUP BY 1, 2, 3 ORDER BY 1, 2, 4 DESC`,
    );
    return { summary: `${months.length} month and source pairs.`, data: { months, labels } };
  });

  tool(server, ctx, "sql", {
    title: "Read-only SQL",
    description: `One SELECT (SQLite) for questions no other tool fits. Tables: ${SQL_TABLES}. Times are ISO 8601 UTC text. At most ${SQL_ROWS} rows; long text is cut.`,
    input: { query: z.string().min(1) },
  }, async ({ query }) => {
    if (!/^\s*(select|with)\b/i.test(query)) throw new ToolError("Only a single SELECT (or WITH … SELECT) can run here.");
    const { rows, truncated } = await ctx.runSql(query, SQL_ROWS);
    let budget = 60_000;
    const cut = rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => {
          if (typeof v !== "string") return [k, v];
          const max = Math.min(2000, Math.max(80, budget));
          budget -= Math.min(v.length, max);
          return [k, v.length > max ? `${v.slice(0, max)}… (${v.length} characters)` : v];
        }),
      ),
    );
    return { summary: `${rows.length} rows${truncated ? `, cut off at ${SQL_ROWS}: narrow the query or use LIMIT and OFFSET` : ""}.`, text: JSON.stringify(cut) };
  });
}

const SQL_ROWS = 200;
/** What `sql` can see. The server builds exactly these, without hidden chats. */
export const SQL_VIEWS: Record<string, string> = {
  chat: `SELECT id, source, title, summary, project_id, project_link, created_at, updated_at, message_count, char_count,
    grouping, scheduled, cwd, git_branch, url, archived, gone_at FROM visible_chat`,
  message: "SELECT id, chat_id, seq, role, created_at, text, char_count, attachment_names FROM message WHERE chat_id IN (SELECT id FROM visible_chat)",
  project: "SELECT id, source, name, description, instructions, created_at, updated_at FROM visible_project",
  loop: `SELECT chat_id, status, rule_score, rule_reasons, summary, next_step, judged_by, judged_at, decided_at
    FROM loop WHERE chat_id IN (SELECT id FROM visible_chat)`,
  label: "SELECT chat_id, kind, value, message_id, added_by, confidence, created_at FROM label WHERE chat_id IN (SELECT id FROM visible_chat)",
  note: "SELECT path, store, title, mtime, text FROM note",
};
const SQL_TABLES =
  "chat (id, source, title, summary, project_id, created_at, updated_at, message_count, char_count, scheduled, cwd, url, archived, gone_at), message (id, chat_id, seq, role, created_at, text, char_count, attachment_names), project (id, source, name, description, instructions), loop (chat_id, status, summary, next_step), label (chat_id, kind, value, added_by), note (path, store, title, mtime, text)";

/** Only the filters that were given, so they don't erase the ones in the query. */
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

const hit = (h: ChatHit) => ({
  chat_id: h.id,
  source: h.source,
  title: h.title,
  project: h.project,
  folder: h.cwd,
  from: h.createdAt.slice(0, 10),
  to: h.updatedAt.slice(0, 10),
  messages: h.messageCount,
  matches: h.matches,
  url: h.url,
  gone: h.gone,
  snippets: h.snippets.map((s) => ({ message: s.seq, who: speaker(s.role, h.source), date: s.at?.slice(0, 10), text: markWith(s.text, "**") })),
});

const noteHit = (n: ReturnType<typeof searchNotes>["hits"][number]) => ({
  path: n.path,
  title: n.title,
  changed: n.modifiedAt.slice(0, 10),
  snippet: markWith(n.snippet, "**"),
});

const loopRow = (l: Loop) => ({
  chat_id: l.chatId,
  source: l.source,
  title: l.title,
  project: l.project,
  folder: l.cwd,
  date: l.updatedAt.slice(0, 10),
  status: l.status,
  summary: l.summary,
  next_step: l.nextStep,
  reasons: l.reasons,
  judged_by: l.judgedBy,
  url: l.url,
});

const brief = (c: ChatInfo) => ({
  chat_id: c.id,
  source: c.source,
  title: c.title,
  summary: c.summary,
  project: c.project?.name,
  folder: c.cwd,
  from: c.createdAt.slice(0, 10),
  to: c.updatedAt.slice(0, 10),
  messages: c.messageCount,
  characters: c.charCount,
  scheduled: c.scheduled,
  url: c.url,
  gone: c.goneAt !== null,
});
