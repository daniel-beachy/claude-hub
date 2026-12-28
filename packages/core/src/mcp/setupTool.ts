import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SetupInventory, setupInventory } from "../setup.ts";
import type { McpContext } from "./server.ts";
import { tool } from "./tool.ts";

export function registerSetupTool(server: McpServer, ctx: McpContext): void {
  tool(server, ctx, "setup_inventory", {
    title: "Setup inventory",
    description: "The owner's Claude setup, read-only: CLAUDE.md files, project notes with status and date, claude.ai project instructions against his saved copies, Claude's memory files, cloud routines. Each has flags for what drifted or went stale. Contents aren't included. Change nothing unless he asks.",
    input: { flagged_only: z.boolean().optional().describe("Leave out everything that has no flag") },
  }, async ({ flagged_only }) => {
    const inventory = setupInventory(ctx.deps.db, await ctx.readSetup(), { now: ctx.deps.now(), visibleOnly: true });
    const { flagged, ...rest } = flagged_only ? onlyFlagged(inventory) : inventory;
    return { summary: flagged === 0 ? "Nothing looks off." : `${flagged} ${flagged === 1 ? "thing needs" : "things need"} a look.`, data: rest };
  });
}

function onlyFlagged(i: SetupInventory): SetupInventory {
  const pick = <T extends { flags: string[] }>(items: T[]) => items.filter((x) => x.flags.length > 0);
  return {
    ...i,
    files: pick(i.files),
    projectNotes: i.projectNotes && pick(i.projectNotes),
    instructions: pick(i.instructions),
    memories: i.memories && { ...i.memories, files: pick(i.memories.files), projects: pick(i.memories.projects) },
    routines: i.routines && { ...i.routines, items: pick(i.routines.items) },
  };
}
