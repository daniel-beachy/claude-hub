import { type Context, Hono } from "hono";
import { readChat, resolveChatId } from "../chats.ts";
import type { CoreDeps } from "../deps.ts";
import { hiddenReport } from "../hidden.ts";
import { importRuns } from "../import/runs.ts";
import { searchChats } from "../search/search.ts";
import { EXPORT_STALE_DAYS, exportAgeDays, stats } from "../stats.ts";

/** A mistake in the request: the message is for the person who made it. */
export class BadRequest extends Error {}
export class NotFound extends Error {}

export interface ApiDeps extends CoreDeps {
  /** Called with errors nobody expected. Must not log message text. */
  log?: (line: string) => void;
}

/** How much of a chat one request returns. */
const CHAT_PAGE_CHARS = 200_000;

/**
 * The dashboard's API as a fetch-shaped function; the server mounts it. It shows
 * everything, hidden chats too: hiding is for other sessions, not for the owner.
 */
export function createApi(deps: ApiDeps) {
  const { db } = deps;
  const app = new Hono().basePath("/api");

  app.onError((err, c) => {
    if (err instanceof NotFound) return c.json({ error: err.message }, 404);
    if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
    deps.log?.(`API error on ${c.req.path.split("/").slice(0, 3).join("/")}: ${err.name}`);
    return c.json({ error: "Something went wrong" }, 500);
  });
  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  return app
    .get("/health", (c) => c.json({ ok: true }))
    .get("/search", (c) => c.json(searchChats(db, c.req.query("q") ?? "", { offset: number(c, "offset"), limit: number(c, "limit") })))
    .get("/chats/:id", (c) => {
      const id = resolveChatId(db, c.req.param("id"));
      const page = id && readChat(db, id, { from: number(c, "from"), char: number(c, "char"), maxChars: CHAT_PAGE_CHARS });
      if (!page) throw new NotFound("There's no chat with that ID");
      return c.json(page);
    })
    .get("/stats", (c) => c.json(stats(db)))
    .get("/imports", (c) =>
      c.json({
        sources: stats(db).sources,
        runs: importRuns(db),
        claudeExportAgeDays: exportAgeDays(db, deps.now()),
        staleAfterDays: EXPORT_STALE_DAYS,
        notes: db.all<{ store: string; notes: number; newest: string }>(
          "SELECT store, count(*) notes, max(mtime) newest FROM note GROUP BY store ORDER BY store",
        ),
        hidden: hiddenReport(db),
      }),
    )
    .all("*", (c) => c.json({ error: "There's nothing here" }, 404));
}

function number(c: Context, name: string): number | undefined {
  const value = c.req.query(name);
  if (value === undefined) return undefined;
  if (!/^\d{1,9}$/.test(value)) throw new BadRequest(`${name} must be a whole number`);
  return Number(value);
}
