import { applyHidden, createMcpServer } from "@claude-hub/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.ts";
import type { Context } from "./context.ts";
import { readSetup } from "./setup.ts";
import { createSqlRunner } from "./sqlRunner.ts";

/** `ch mcp`: serve on stdio until the client goes away. Nothing else may print to stdout. */
export async function serveMcp(ctx: Context): Promise<void> {
  const sql = createSqlRunner(ctx.paths.db);
  const server = createMcpServer({
    deps: ctx.deps,
    // A broken config.json throws here and fails the tool, rather than showing what should be hidden.
    refresh: () => applyHidden(ctx.deps.db, loadConfig(ctx.paths)),
    runSql: sql.run,
    readSetup: () => readSetup(ctx),
  });
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
    process.stdin.once("end", resolve);
    process.stdin.once("close", resolve);
  });
  await server.connect(new StdioServerTransport());
  await closed;
  await server.close();
  await sql.close();
}
