import type { Source } from "../api.ts";
import { sourceInfo } from "../lib/format.ts";

export function SourceBadge({ source }: { source: Source }) {
  const s = sourceInfo(source);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
      {s.label}
    </span>
  );
}

/** Facts in a row with dots between them; empty ones are left out. */
export function Facts({ items }: { items: (React.ReactNode | null | false)[] }) {
  const shown = items.filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-muted">
      {shown.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row
        <span key={i} className="inline-flex max-w-full items-center gap-1.5">
          <span className="min-w-0 truncate">{item}</span>
          {i < shown.length - 1 && <span aria-hidden="true">·</span>}
        </span>
      ))}
    </div>
  );
}
