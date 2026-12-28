// The search box is the only place a filter lives: chips read and edit its text.

const pattern = (key: string) => new RegExp(`(^|\\s)${key}:(?:"[^"]*"?|\\S*)`, "gi");

/** The text with every `key:` filter replaced by one, or removed. */
export function setFilter(text: string, key: string, value: string | null): string {
  const rest = text.replace(pattern(key), "$1").replace(/\s+/g, " ").trim();
  if (value === null) return rest;
  return `${rest} ${key}:${/\s/.test(value) ? `"${value}"` : value}`.trim();
}

/** `n` days before `now`, as the YYYY-MM-DD that after: takes. */
export function daysAgo(n: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const two = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
