import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { ImportResult } from "@claude-hub/core";
import { type Context, openContext } from "./context.ts";
import { importPaths } from "./importCommand.ts";
import { defaultAppSessions, defaultCodeRoot, scanCode } from "./scanCode.ts";
import { shapeOf } from "./shapeCommand.ts";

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

export function describeImport(r: ImportResult): string[] {
  const parts = [`${r.chatsNew} new`, `${r.chatsUpdated} updated`, `${r.chatsGone} gone`];
  return [
    `${r.source} (${r.input}): ${parts.join(", ")}; ${r.messagesNew} new messages`,
    ...r.warnings.map((w) => `  ${w.code} ×${w.count}${w.example_id ? ` (${w.example_id})` : ""}`),
  ];
}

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
