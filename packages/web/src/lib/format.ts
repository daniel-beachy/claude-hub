import type { Source } from "../api.ts";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

export const formatDay = (iso: string) => day.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));
export const formatDayTime = (iso: string) => `${formatDay(iso)}, ${formatTime(iso)}`;

export function formatRange(from: string, to: string): string {
  const [a, b] = [formatDay(from), formatDay(to)];
  return a === b ? a : `${a} to ${b}`;
}

/** "1 message", "2,400 messages" */
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const SOURCES: { id: Source; label: string; filter: string; color: string }[] = [
  { id: "claude_ai", label: "claude.ai", filter: "claude", color: "var(--claude-ai)" },
  { id: "gemini", label: "Gemini", filter: "gemini", color: "var(--gemini)" },
  { id: "claude_code", label: "Claude Code", filter: "code", color: "var(--claude-code)" },
];
export const sourceInfo = (id: Source) => SOURCES.find((s) => s.id === id) as (typeof SOURCES)[number];
export const assistantName = (id: Source) => (id === "gemini" ? "Gemini" : "Claude");
/** "home lab" as a heading: "Home lab" */
export const capital = (s: string) => `${s[0]?.toUpperCase() ?? ""}${s.slice(1)}`;
/** The last folder of a path, which is what people call a project. */
export const folderName = (cwd: string) => cwd.split("/").filter(Boolean).at(-1) ?? cwd;
