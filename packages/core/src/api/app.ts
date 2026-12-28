import { type Context, Hono } from "hono";
import { readChat, resolveChatId } from "../chats.ts";
import type { CoreDeps } from "../deps.ts";
import { hiddenReport } from "../hidden.ts";
import { importRuns } from "../import/runs.ts";
import { insights } from "../insights.ts";
import { areasInUse, LabelError, labelChat, listLabels } from "../labels.ts";
import { countLoops, DECISIONS, type Decision, decideLoop, getLoop, LOOP_STATUSES, LoopError, type LoopStatus, listLoops } from "../loops.ts";
import { searchChats } from "../search/search.ts";
import { type SetupSources, setupInventory } from "../setup.ts";
import { EXPORT_STALE_DAYS, exportAgeDays, stats } from "../stats.ts";
import { upkeep } from "../upkeep.ts";
import { isRecord } from "../util/text.ts";

/** A mistake in the request: the message is for the person who made it. */
export class BadRequest extends Error {}
export class NotFound extends Error {}

export interface ApiDeps extends CoreDeps {
  /** Called with errors nobody expected. Must not log message text. */
  log?: (line: string) => void;
  /** What the Setup page needs from the disk. */
  readSetup: () => Promise<SetupSources>;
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
    if (err instanceof BadRequest || err instanceof LoopError || err instanceof LabelError) return c.json({ error: err.message }, 400);
    deps.log?.(`API error on ${c.req.path.split("/").slice(0, 3).join("/")}: ${err.name}`);
    return c.json({ error: "Something went wrong" }, 500);
  });
  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  const knownChat = (c: Context): string => {
    const id = resolveChatId(db, c.req.param("id") ?? "");
    if (!id) throw new NotFound("There's no chat with that ID");
    return id;
  };
  const chatLabels = (chatId: string) => ({ labels: listLabels(db, { chatId, limit: 100 }).labels, areas: areasInUse(db) });

  return app
    .get("/health", (c) => c.json({ ok: true }))
    .get("/search", (c) => c.json(searchChats(db, c.req.query("q") ?? "", { offset: number(c, "offset"), limit: number(c, "limit") })))
    .get("/chats/:id", (c) => {
      const id = resolveChatId(db, c.req.param("id"));
      const page = id && readChat(db, id, { from: number(c, "from"), char: number(c, "char"), maxChars: CHAT_PAGE_CHARS });
      if (!page) throw new NotFound("There's no chat with that ID");
      return c.json(page);
    })
    .get("/chats/:id/labels", (c) => c.json(chatLabels(knownChat(c))))
    .post("/chats/:id/labels", async (c) => {
      const id = knownChat(c);
      const body: unknown = await c.req.json().catch(() => null);
      const { kind, value } = isRecord(body) ? body : {};
      // What the chat page offers: put the chat under a subject, or say where its idea lives.
      if ((kind !== "area" && kind !== "saved") || typeof value !== "string") throw new BadRequest("kind must be area or saved, with a value");
      labelChat(deps, id, { kind, value, by: "owner" });
      return c.json(chatLabels(id));
    })
    .get("/loops", (c) => {
      const statuses = (c.req.query("status") ?? "open,keep").split(",");
      if (!statuses.every(isLoopStatus)) throw new BadRequest("That's not a loop status");
      return c.json({ ...listLoops(db, { statuses, offset: number(c, "offset"), limit: number(c, "limit") }), counts: countLoops(db) });
    })
    .get("/loops/:id", (c) => c.json({ loop: getLoop(db, c.req.param("id")) }))
    .post("/loops/:id", async (c) => {
      const body: unknown = await c.req.json().catch(() => null);
      const decision = isRecord(body) ? body.decision : undefined;
      if (decision !== null && !DECISIONS.some((d) => d === decision)) throw new BadRequest(`decision must be ${DECISIONS.join(", ")} or null`);
      return c.json({ loop: decideLoop(deps, c.req.param("id"), decision as Decision | null, "owner") });
    })
    .get("/insights", (c) => c.json(insights(db)))
    .get("/setup", async (c) => c.json(setupInventory(db, await deps.readSetup(), { now: deps.now() })))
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
        upkeep: upkeep(db, deps.now()),
      }),
    )
    .all("*", (c) => c.json({ error: "There's nothing here" }, 404));
}

const isLoopStatus = (s: string): s is LoopStatus => (LOOP_STATUSES as readonly string[]).includes(s);

function number(c: Context, name: string): number | undefined {
  const value = c.req.query(name);
  if (value === undefined) return undefined;
  if (!/^\d{1,9}$/.test(value)) throw new BadRequest(`${name} must be a whole number`);
  return Number(value);
}
