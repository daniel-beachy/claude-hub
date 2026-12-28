import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveChatId } from "../chats.ts";
import { LABEL_KINDS, labelChat, listLabels } from "../labels.ts";
import type { McpContext } from "./server.ts";
import { page, range, ToolError, tool } from "./tool.ts";

export function registerLabelTools(server: McpServer, ctx: McpContext): void {
  const { db } = ctx.deps;
  const kind = z.enum(LABEL_KINDS);

  tool(server, ctx, "labels", {
    title: "Labels",
    description: "What chats are about (area, topic) and what came of them: decision (the owner chose something), advice (recommended, never taken up), question (asked again and again), idea, saved. Those added by rules are guesses to confirm.",
    input: { kind: kind.optional(), added_by: z.enum(["rules", "claude", "owner"]).optional(), ...page },
  }, ({ added_by, ...options }) => {
    const r = listLabels(db, { ...options, by: added_by, visibleOnly: true });
    return {
      summary: range(r.offset, r.labels.length, r.total, "labels"),
      data: r.labels.map((l) => ({ chat_id: l.chatId, title: l.title, date: l.date.slice(0, 10), kind: l.kind, value: l.value, message: l.seq, added_by: l.by })),
    };
  });

  tool(server, ctx, "label_chat", {
    title: "Label a chat",
    description: "Add a label. It replaces the rules' guess for the same message, or for the chat's area. Use \"saved\" when an idea already lives in a note or project.",
    input: {
      chat_id: z.string(),
      kind,
      value: z.string().min(1).describe("An area or topic, or one plain line: the decision, advice, question or idea; for saved, where it lives"),
      message: z.number().int().min(0).optional().describe("Number of the message that shows it"),
      confidence: z.number().min(0).max(1).optional(),
    },
    writes: true,
  }, ({ chat_id, message, ...label }) => {
    const id = resolveChatId(db, chat_id, { visibleOnly: true });
    if (!id) throw new ToolError(`No chat has the ID ${chat_id}.`);
    labelChat(ctx.deps, id, { ...label, seq: message, by: "claude" });
    return { summary: `Labeled ${label.kind}: ${label.value}` };
  });
}
