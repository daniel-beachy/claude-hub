// Claude Hub core: importers, database, search, loops, analyses, API and MCP tools.
// Nothing is built yet; see docs/PLAN.md §14 for the work queue.

export const SOURCES = ["claude_ai", "gemini", "claude_code"] as const;
export type Source = (typeof SOURCES)[number];
