import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { startOfDay } from "../search/query.ts";
import { SOURCES } from "../sources.ts";
import type { McpContext } from "./server.ts";

/** A mistake in the arguments: the message goes back to Claude to fix. */
export class ToolError extends Error {}

type Shape = z.ZodRawShape;

/** Register a tool that answers with a one-line summary and, below it, compact JSON (or ready text). */
export function tool<S extends Shape>(
  server: McpServer,
  ctx: McpContext,
  name: string,
  config: { title: string; description: string; input: S; writes?: boolean },
  run: (args: z.infer<z.ZodObject<S>>) => Promise<Answer> | Answer,
): void {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: z.object(config.input),
      annotations: { readOnlyHint: !config.writes, destructiveHint: false, openWorldHint: false },
    },
    (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        ctx.refresh();
        const { summary, data, text } = await run(args);
        const body = text ?? (data === undefined ? "" : JSON.stringify(compact(data)));
        return { content: [{ type: "text" as const, text: [summary, body].filter(Boolean).join("\n\n") }] };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    }) as never,
  );
}

export interface Answer {
  summary?: string;
  data?: unknown;
  text?: string;
}

/** Leave out nulls, false flags and empty lists: they cost tokens and say nothing. */
function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => [k, compact(v)]),
  );
}

export const day = z
  .string()
  .refine((s) => startOfDay(s) !== null, "needs a date like 2026-10-31")
  .transform((s) => startOfDay(s) as string);
export const page = {
  limit: z.number().int().min(1).max(100).optional().describe("Results per page, 20 by default"),
  offset: z.number().int().min(0).optional().describe("Results to skip, for the next page"),
};
export const chatFilterInput = {
  source: z.enum(SOURCES).optional().describe("claude_ai, gemini or claude_code"),
  project: z.string().optional().describe("Part of a project's name, or a Claude Code session's folder"),
  after: day.optional().describe("YYYY-MM-DD, that day included"),
  before: day.optional().describe("YYYY-MM-DD, that day not included"),
};

/** "3 to 5 of 12", and how to get the rest. */
export function range(offset: number, shown: number, total: number, what: string): string {
  if (total === 0) return `No ${what} found.`;
  if (shown === 0) return `No more ${what}: there are ${total}.`;
  const more = offset + shown < total ? ` Next page: offset ${offset + shown}.` : "";
  return `${what[0]?.toUpperCase()}${what.slice(1)} ${offset + 1} to ${offset + shown} of ${total}.${more}`;
}
