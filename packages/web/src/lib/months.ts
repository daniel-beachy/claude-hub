/** Every month from the first to the last, gaps included, so a quiet month shows as one. At most the latest `max`. */
export function monthRange(months: string[], max = 24): string[] {
  const sorted = [...new Set(months)].sort();
  const [first, last] = [sorted[0], sorted.at(-1)];
  if (!first || !last) return [];
  const out: string[] = [];
  let [year = 0, month = 1] = last.split("-").map(Number);
  while (out.length < max) {
    const m = `${year}-${String(month).padStart(2, "0")}`;
    out.unshift(m);
    if (m <= first) break;
    month--;
    if (month === 0) {
      month = 12;
      year--;
    }
  }
  return out;
}

const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (m: string) => `${NAMES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

/** A round top for an axis, and its ticks from zero. Whole numbers only: these count chats. */
export function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((s) => s * power >= rough) ?? 10) * power);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
