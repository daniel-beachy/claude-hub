import { existsSync } from "node:fs";
import { join } from "node:path";
import { createApi } from "@claude-hub/core";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { Context } from "./context.ts";
import { readSetup } from "./setup.ts";

export const DEFAULT_PORT = 5230;
/** Vite's dev server, which passes /api on to this one. */
export const DEV_WEB_PORT = 5231;
const DIST = join(import.meta.dirname, "../../web/dist");

/** Nothing on a page may load from or send to another site, whatever a chat contains. */
const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export function buildServerApp(ctx: Context, port: number, options: { dist?: string; log?: (line: string) => void } = {}) {
  const hosts = new Set([port, DEV_WEB_PORT].flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const root = new Hono();
  // There's no login, so only this computer's own pages may use it. The Host check
  // stops a site that points its own name at 127.0.0.1; the Origin check stops
  // requests from other sites' pages.
  root.use("*", async (c, next) => {
    if (!hosts.has(c.req.header("host") ?? "")) return c.json({ error: "Host not allowed" }, 403);
    const origin = c.req.header("origin");
    if (origin && !hosts.has(origin.replace(/^http:\/\//, ""))) return c.json({ error: "Origin not allowed" }, 403);
    await next();
    c.header("Content-Security-Policy", CSP);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  });
  root.route("/", createApi({ ...ctx.deps, log: options.log, readSetup: () => readSetup(ctx) }));

  const dist = options.dist ?? DIST;
  if (!existsSync(join(dist, "index.html"))) {
    root.get("*", (c) => c.text("The dashboard isn't built yet. Run: npm run build", 503));
    return root;
  }
  root.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", c.req.path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  });
  root.use("*", serveStatic({ root: dist }));
  // Any other path is a page the dashboard's own router knows.
  root.get("*", serveStatic({ path: join(dist, "index.html") }));
  return root;
}

export function startServer(ctx: Context, port = DEFAULT_PORT, log?: (line: string) => void): Promise<{ close(): Promise<void> }> {
  const app = buildServerApp(ctx, port, { log });
  return new Promise((resolve, reject) => {
    // Loopback only, so no other machine can reach it.
    const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () =>
      resolve({
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            if ("closeAllConnections" in server) server.closeAllConnections();
          }),
      }),
    );
    server.on("error", (err: NodeJS.ErrnoException) =>
      reject(err.code === "EADDRINUSE" ? new Error(`port ${port} is already in use; is Claude Hub running already?`) : err),
    );
  });
}
