import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import {
  applyHidden,
  chatToMarkdown,
  EXPORT_STALE_DAYS,
  exportAgeDays,
  hiddenReport,
  type ImportResult,
  LOOP_STATUSES,
  type LoopStatus,
  listLoops,
  markWith,
  parseQuery,
  RULES,
  type RuleCode,
  readChat,
  resolveChatId,
  SOURCE_LABELS,
  searchChats,
  speaker,
  startOfDay,
  stats,
  updateLabels,
  updateLoops,
  upkeep,
} from "@claude-hub/core";
import { backup } from "./backup.ts";
import { expandHome, loadConfig } from "./config.ts";
import { type Context, openContext } from "./context.ts";
import { importPaths } from "./importCommand.ts";
import { indexNotes, type NoteIndexResult } from "./indexNotes.ts";
import { serveMcp } from "./mcp.ts";
import { defaultAppSessions, defaultCodeRoot, scanCode } from "./scanCode.ts";
import { DEFAULT_PORT, startServer } from "./serve.ts";
import { shapeOf } from "./shapeCommand.ts";
import { sync } from "./sync.ts";

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  now?: () => Date;
}

interface Args {
  words: string[];
  options: Record<string, string | boolean | undefined>;
}

interface Command {
  usage: string;
  about: string;
  options?: ParseArgsOptionsConfig;
  /** Works without a data folder. */
  bare?: (args: Args, io: Io) => Promise<number | undefined>;
  run?: (ctx: Context, args: Args, io: Io) => Promise<number | undefined>;
}

const commands: Record<string, Command> = {
  import: {
    usage: "import <path...>",
    about: "import an export: a folder, a ZIP, or several ZIPs",
    async run(ctx, { words }, io) {
      if (words.length === 0) throw new UsageError("say which file or folder to import");
      for (const r of await importPaths(ctx, words)) for (const line of describeImport(r)) io.out(line);
      return 0;
    },
  },
  "scan-code": {
    usage: "scan-code [--root <folder>] [--app-sessions <folder>]",
    about: "import new and changed Claude Code sessions on this Mac",
    options: { root: { type: "string" }, "app-sessions": { type: "string" } },
    async run(ctx, { options }, io) {
      const r = await scanCode(ctx, {
        root: (options.root as string) ?? defaultCodeRoot(),
        appSessions: (options["app-sessions"] as string) ?? defaultAppSessions(),
      });
      io.out(`${r.sessions} sessions, ${r.read} new or changed`);
      if (r.imported) for (const line of describeImport(r.imported)) io.out(line);
      return 0;
    },
  },
  sync: {
    usage: "sync [--downloads <folder>] [--root <folder>] [--app-sessions <folder>]",
    about: "bring everything up to date: sessions, new exports in Downloads, notes, open loops, labels",
    options: { downloads: { type: "string" }, root: { type: "string" }, "app-sessions": { type: "string" } },
    async run(ctx, { options }, io) {
      const r = await sync(ctx, {
        codeRoot: (options.root as string) ?? defaultCodeRoot(),
        appSessions: (options["app-sessions"] as string) ?? defaultAppSessions(),
        downloads: options.downloads as string | undefined,
      });
      for (const x of [r.scan?.imported, ...r.imports]) if (x) for (const line of describeImport(x)) io.out(line);
      for (const line of describeNotes(r.notes)) io.out(line);
      for (const line of r.notices) io.out(line);
      for (const line of r.failed) io.err(`Failed: ${line}`);
      if (r.failed.length === 0) io.out("Up to date.");
      return r.failed.length > 0 ? 1 : 0;
    },
  },
  backup: {
    usage: "backup [--to <folder>] [--force]",
    about: "write a checked copy of the archive to iCloud Drive, or to backupFolder in config.json",
    options: { to: { type: "string" }, force: { type: "boolean" } },
    async run(ctx, { options }, io) {
      const r = await backup(ctx, { to: options.to ? expandHome(String(options.to)) : undefined, force: options.force === true });
      io.out(`${r.file}: ${r.chats} chats, ${r.messages} messages, in ${r.folder}`);
      io.out(`${r.rawCopied} new export files copied, ${r.removed.length} old backups removed`);
      for (const line of r.notices) io.out(line);
      return 0;
    },
  },
  "index-notes": {
    usage: "index-notes [--brain <folder>] [--vault <folder>]",
    about: "index new and changed Markdown notes; folders come from config.json by default",
    options: { brain: { type: "string" }, vault: { type: "string" } },
    async run(ctx, { options }, io) {
      const roots = { ...loadConfig(ctx.paths).notes };
      if (options.brain) roots.brain = expandHome(String(options.brain));
      if (options.vault) roots.vault = expandHome(String(options.vault));
      const results = await indexNotes(ctx, roots);
      if (results.length === 0) throw new UsageError("give a folder, or set notes in config.json");
      for (const line of describeNotes(results)) io.out(line);
      return 0;
    },
  },
  search: {
    usage: 'search "<words>" [--source] [--since] [--until] [--project] [--limit] [--page]',
    about: "search every chat; knows \"phrases\", -not, source:, project:, role:, after:, before:",
    options: {
      source: { type: "string" },
      since: { type: "string" },
      until: { type: "string" },
      project: { type: "string" },
      limit: { type: "string" },
      page: { type: "string" },
    },
    async run(ctx, { words, options }, io) {
      const q = parseQuery(words.join(" "));
      if (options.source) {
        const { source, problems } = parseQuery(`source:${options.source}`);
        if (!source) throw new UsageError(problems[0] ?? "no such source");
        q.source = source;
      }
      if (options.project) q.project = String(options.project);
      q.after = dayOption(options.since, "--since") ?? q.after;
      q.before = dayOption(options.until, "--until") ?? q.before;
      const limit = countOption(options.limit, "--limit") ?? 20;
      const page = countOption(options.page, "--page") ?? 1;
      const r = searchChats(ctx.deps.db, q, { limit, offset: (page - 1) * limit });
      for (const p of r.problems) io.err(p);
      const [bold, plain] = process.stdout.isTTY ? ["\u001b[1m", "\u001b[0m"] : ["", ""];
      for (const h of r.hits) {
        const place = h.project ?? h.cwd;
        io.out(`${bold}${h.title ?? "Untitled chat"}${plain}`);
        io.out(`  ${[SOURCE_LABELS[h.source], h.updatedAt.slice(0, 10), place, `${h.messageCount} messages`, h.id].filter(Boolean).join(" · ")}`);
        for (const s of h.snippets) io.out(`  ${speaker(s.role, h.source)}: ${markWith(s.text, bold, plain)}`);
      }
      const shown = r.offset + r.hits.length;
      io.out(r.total === 0 ? "Nothing found." : `${r.offset + 1} to ${shown} of ${r.total}${shown < r.total ? `; next: --page ${page + 1}` : ""}`);
      return 0;
    },
  },
  show: {
    usage: "show <chat id> [--from <message>] [--max-chars <n>]",
    about: "print one chat as Markdown",
    options: { from: { type: "string" }, "max-chars": { type: "string" } },
    async run(ctx, { words, options }, io) {
      if (words.length !== 1) throw new UsageError("give one chat ID");
      const id = resolveChatId(ctx.deps.db, String(words[0]));
      const page = id
        ? readChat(ctx.deps.db, id, {
            from: countOption(options.from, "--from", 0),
            maxChars: countOption(options["max-chars"], "--max-chars"),
          })
        : null;
      if (!page) throw new Error("no chat has that ID");
      io.out(chatToMarkdown(page));
      return 0;
    },
  },
  loops: {
    usage: "loops [--status <status>] [--limit <n>]",
    about: `look for chats left mid-thread and list them; statuses: ${LOOP_STATUSES.join(", ")}`,
    options: { status: { type: "string" }, limit: { type: "string" } },
    async run(ctx, { options }, io) {
      const status = options.status as LoopStatus | undefined;
      if (status && !LOOP_STATUSES.includes(status)) throw new UsageError(`--status can be ${LOOP_STATUSES.join(", ")}`);
      const limit = countOption(options.limit, "--limit");
      const u = updateLoops(ctx.deps);
      const r = listLoops(ctx.deps.db, { statuses: status ? [status] : ["open", "keep", "candidate"], limit });
      for (const l of r.loops) {
        io.out(`${l.title ?? "Untitled chat"}  [${l.status}, ${l.score}]`);
        io.out(`  ${[SOURCE_LABELS[l.source], l.updatedAt.slice(0, 10), l.project ?? l.cwd, l.chatId].filter(Boolean).join(" · ")}`);
        io.out(`  ${l.summary ?? l.reasons.map((x) => RULES[x as RuleCode]?.text ?? x).join("; ")}`);
        if (l.nextStep) io.out(`  Next: ${l.nextStep}`);
      }
      io.out(`${r.loops.length} of ${r.total} shown; ${u.checked} recent chats checked, ${u.candidates} waiting to be judged`);
      return 0;
    },
  },
  label: {
    usage: "label",
    about: "label chats by rules: areas, decisions, advice, recurring questions and ideas",
    async run(ctx, _args, io) {
      const r = updateLabels(ctx.deps, loadConfig(ctx.paths).areas);
      io.out(`${r.chats} chats: ${r.added} labels added, ${r.removed} removed; ${r.clusters} recurring questions`);
      return 0;
    },
  },
  stats: {
    usage: "stats",
    about: "counts per source and month, last imports, and how old the claude.ai export is",
    async run(ctx, _args, io) {
      const s = stats(ctx.deps.db);
      for (const x of s.sources) {
        const range = x.first && x.last ? `, ${x.first.slice(0, 10)} to ${x.last.slice(0, 10)}` : "";
        const gone = x.gone ? `, ${x.gone} gone from the source` : "";
        const last = x.lastImport ? `last import ${x.lastImport.at.slice(0, 10)}` : "never imported";
        io.out(`${SOURCE_LABELS[x.source]}: ${x.chats} chats, ${x.messages} messages${range}${gone}; ${last}`);
      }
      const age = exportAgeDays(ctx.deps.db, ctx.deps.now());
      if (age !== null) io.out(`claude.ai export: ${age} days old${age > EXPORT_STALE_DAYS ? "; time for a new one" : ""}`);
      const { backup: last } = upkeep(ctx.deps.db, ctx.deps.now());
      io.out(last ? `Last backup: ${last.at.slice(0, 10)}, ${last.chats} chats${last.stale ? "; run ch backup" : ""}` : "Never backed up; run ch backup");
      applyHidden(ctx.deps.db, loadConfig(ctx.paths));
      const hidden = hiddenReport(ctx.deps.db);
      if (hidden) {
        const maybe = hidden.unknownProject ? `; ${hidden.unknownProject} visible ones have no known project` : "";
        io.out(`Hidden from other sessions: ${hidden.hidden} chats${maybe}`);
        for (const name of hidden.unmatched) io.out(`  config.json hides "${name}", but nothing has that name or ID`);
      }
      if (s.months.length > 0) io.out("");
      for (const m of s.months) io.out(`${m.month}  ${SOURCE_LABELS[m.source].padEnd(11)}  ${m.chats} chats, ${m.messages} messages`);
      return 0;
    },
  },
  serve: {
    usage: "serve [--port <n>]",
    about: `API and dashboard on http://127.0.0.1:${DEFAULT_PORT}, until you stop it`,
    options: { port: { type: "string" } },
    async run(ctx, { options }, io) {
      const port = countOption(options.port, "--port") ?? DEFAULT_PORT;
      const server = await startServer(ctx, port, io.err);
      io.out(`Claude Hub is on http://127.0.0.1:${port}`);
      await new Promise<void>((resolve) => {
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
      });
      await server.close();
      return 0;
    },
  },
  mcp: {
    usage: "mcp",
    about: "MCP server on stdio, for Claude",
    async run(ctx) {
      await serveMcp(ctx);
      return 0;
    },
  },
  shape: {
    usage: "shape <path>",
    about: "print an export's structure: key paths, types and counts, never content",
    async bare({ words }, io) {
      if (words.length !== 1) throw new UsageError("give one path");
      for (const line of await shapeOf(String(words[0]))) io.out(line);
      return 0;
    },
  },
};

export class UsageError extends Error {}

type Option = string | boolean | undefined;

function dayOption(value: Option, name: string): string | undefined {
  if (value === undefined) return undefined;
  const day = startOfDay(String(value));
  if (!day) throw new UsageError(`${name} needs a date like 2026-10-31`);
  return day;
}

function countOption(value: Option, name: string, least = 1): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < least) throw new UsageError(`${name} needs a whole number from ${least} up`);
  return n;
}

export function describeImport(r: ImportResult): string[] {
  const parts = [`${r.chatsNew} new`, `${r.chatsUpdated} updated`, `${r.chatsGone} gone`];
  return [
    `${r.source} (${r.input}): ${parts.join(", ")}; ${r.messagesNew} new messages`,
    ...r.warnings.map((w) => `  ${w.code} ×${w.count}${w.example_id ? ` (${w.example_id})` : ""}`),
  ];
}

const describeNotes = (results: NoteIndexResult[]) =>
  results.map((r) => {
    const skipped = r.skipped ? `, ${r.skipped} too big` : "";
    return `${r.store}: ${r.notes} notes, ${r.read} new or changed, ${r.removed} removed${skipped}`;
  });

function help(): string[] {
  const width = Math.max(...Object.values(commands).map((c) => c.usage.length));
  return [
    "Usage: ch <command> [--data <folder>]",
    "",
    ...Object.values(commands).map((c) => `  ch ${c.usage.padEnd(width)}  ${c.about}`),
  ];
}

export async function main(argv: string[], io: Io = { out: console.log, err: console.error }): Promise<number> {
  const [name = "help", ...rest] = argv;
  if (["help", "--help", "-h"].includes(name)) {
    for (const line of help()) io.out(line);
    return 0;
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) {
    io.err(`There's no command "${name}". Run "ch help" for the list.`);
    return 2;
  }
  let ctx: Context | undefined;
  try {
    const parsed = parse(rest, command);
    const args = { words: parsed.positionals, options: parsed.values as Args["options"] };
    if (command.bare) return (await command.bare(args, io)) ?? 0;
    ctx = openContext({ data: args.options.data as string | undefined, now: io.now });
    return (await command.run?.(ctx, args, io)) ?? 0;
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err));
    if (err instanceof UsageError) io.err(`Usage: ch ${command.usage}`);
    return err instanceof UsageError ? 2 : 1;
  } finally {
    ctx?.close();
  }
}

function parse(args: string[], command: Command) {
  try {
    return parseArgs({ args, allowPositionals: true, options: { data: { type: "string" }, ...command.options } });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
}
