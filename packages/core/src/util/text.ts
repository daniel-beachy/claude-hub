/** Tidy message text: no NULs or stray carriage returns, no blank edges. */
export function clean(text: string): string {
  return text.replaceAll("\0", "").replace(/\r\n?/g, "\n").replace(/^\s*\n|\s+$/g, "").trimEnd();
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Any date the sources write, as ISO 8601 UTC with milliseconds; null if it isn't a date. */
export function isoTime(v: unknown): string | null {
  if (typeof v !== "string" || v === "") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The day on this computer's clock, as YYYY-MM-DD. */
export function localDay(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Cut to at most `max` characters, never through a surrogate pair. */
export function truncate(text: string, max: number, ellipsis = "…"): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - ellipsis.length);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.trimEnd() + ellipsis;
}
