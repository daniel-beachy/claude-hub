import { useEffect, useRef, useState } from "react";
import { count } from "../lib/format.ts";
import { monthName, ticks } from "../lib/months.ts";

export interface Series {
  id: string;
  label: string;
  color: string;
  /** One number per month. */
  values: number[];
}

/** The width an element really has, so text in a chart never gets scaled. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

const GAP = 2;

/** Stacked columns per month. Hover, or focus and arrow keys, reads out one month; the table has them all. */
export function MonthColumns({ months, series, label }: { months: string[]; series: Series[]; label: string }) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const totals = months.map((_, i) => series.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  const scale = ticks(Math.max(0, ...totals));
  const top = scale.at(-1) ?? 1;
  const [left, right, head, foot, height] = [34, 4, 8, 24, 220];
  const band = Math.max(1, (width - left - right) / months.length);
  const bar = Math.min(24, Math.max(3, band * 0.66));
  const y = (v: number) => head + (height - head - foot) * (1 - v / top);
  const x = (i: number) => left + band * (i + 0.5);
  // Years where they start, and the first month; more only if there's room.
  const every = Math.max(1, Math.ceil(44 / band));

  return (
    <figure>
      <Legend series={series} />
      {/* biome-ignore lint/a11y/useSemanticElements: a chart, not a group of form fields */}
      <div
        ref={ref}
        className="relative rounded-md"
        role="group"
        aria-label={`${label}. Use the left and right arrow keys to read each month.`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys read out the months
        tabIndex={0}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (step === 0) return;
          e.preventDefault();
          setAt((a) => Math.min(months.length - 1, Math.max(0, a === null ? (step > 0 ? 0 : months.length - 1) : a + step)));
        }}
        onBlur={() => setAt(null)}
        onPointerLeave={() => setAt(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true" className="block">
            {scale.map((t) => (
              <g key={t}>
                <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke="var(--line)" />
                <text x={left - 8} y={y(t) + 4} textAnchor="end" className="num fill-[var(--faint)] text-[11px]">
                  {t.toLocaleString("en-US")}
                </text>
              </g>
            ))}
            {months.map((m, i) => {
              let base = 0;
              const drawn = series.filter((s) => (s.values[i] ?? 0) > 0);
              return (
                <g key={m} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} opacity={at === null || at === i ? 1 : 0.45}>
                  <rect x={left + band * i} y={0} width={band} height={height} fill="transparent" />
                  {drawn.map((s, k) => {
                    const v = s.values[i] ?? 0;
                    const [y0, y1] = [y(base), y(base + v)];
                    base += v;
                    const last = k === drawn.length - 1;
                    // The gap comes off the top, so the stack still ends at the right height.
                    return <Column key={s.id} x={x(i) - bar / 2} y={y1 + (last ? 0 : GAP)} width={bar} height={Math.max(1, y0 - y1 - (last ? 0 : GAP))} round={last} color={s.color} />;
                  })}
                  {(months.length - 1 - i) % every === 0 && (
                    <text x={x(i)} y={height - 7} textAnchor="middle" className="fill-[var(--faint)] text-[11px]">
                      {monthName(m).slice(0, 3)}
                      {every === 1 || band * every > 60 ? ` ’${m.slice(2, 4)}` : ""}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {at !== null && width > 0 && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 z-10 w-44 rounded-md border border-line bg-raised px-3 py-2 text-[12.5px] shadow-lg"
            style={{ left: Math.min(Math.max(0, x(at) + (x(at) > width / 2 ? -192 : 16)), width - 176) }}
          >
            <div className="mb-1 text-muted">{monthName(months[at] ?? "")}</div>
            {series.map((s) => (
              <div key={s.id} className="flex items-center gap-2">
                <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                <span className="num font-semibold">{(s.values[at] ?? 0).toLocaleString("en-US")}</span>
                <span className="text-muted">{s.label}</span>
              </div>
            ))}
            <div className="mt-1 border-t border-line pt-1">
              <span className="num font-semibold">{(totals[at] ?? 0).toLocaleString("en-US")}</span> <span className="text-muted">in all</span>
            </div>
          </div>
        )}
      </div>
      <MonthTable months={months} series={series} />
    </figure>
  );
}

/** Rounded at its data end, square where it stands. */
function Column({ x, y, width: w, height: h, round, color }: { x: number; y: number; width: number; height: number; round: boolean; color: string }) {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return <path d={`M${x} ${y + h}V${y + r}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}V${y + h}z`} fill={color} />;
}

function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
      {series.map((s) => (
        <li key={s.id} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export function MonthTable({ months, series }: { months: string[]; series: Pick<Series, "id" | "label" | "values">[] }) {
  return (
    <details className="mt-2 text-[12.5px]">
      <summary className="cursor-pointer text-muted hover:text-ink">Show as a table</summary>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls, so the keyboard must reach it */}
      <div className="mt-2 max-h-80 overflow-auto rounded-md border border-line" tabIndex={0}>
        <table className="num w-full border-collapse text-right">
          <thead className="sticky top-0 bg-raised text-muted">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">Month</th>
              {series.map((s) => (
                <th key={s.id} className="px-3 py-1.5 font-medium whitespace-nowrap">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m, i) => (
              <tr key={m} className="border-t border-line-soft">
                <th scope="row" className="px-3 py-1 text-left font-normal whitespace-nowrap">
                  {monthName(m)}
                </th>
                {series.map((s) => (
                  <td key={s.id} className="px-3 py-1">
                    {(s.values[i] ?? 0).toLocaleString("en-US")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** One small row of columns per area, all on one scale, so rows compare with each other. */
export function AreaRows({ months, series }: { months: string[]; series: Series[] }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  return (
    <figure onPointerLeave={() => setAt(null)}>
      <p role="status" className="num mb-1 text-right text-[12.5px] text-muted">
        {at === null ? `${monthName(months[0] ?? "")} to ${monthName(months.at(-1) ?? "")}` : monthName(months[at] ?? "")}
      </p>
      <ul>
        {series.map((s) => {
          const total = s.values.reduce((a, b) => a + b, 0);
          return (
            <li key={s.id} className="grid grid-cols-[6.5rem_1fr_3rem] items-end gap-3 border-b border-line-soft py-1.5 sm:grid-cols-[9rem_1fr_4rem]">
              <span className="truncate text-[13.5px]" title={s.label}>
                {s.label}
              </span>
              <span className="flex h-8 items-end" aria-hidden="true">
                {months.map((m, i) => (
                  <span key={m} className="flex h-full flex-1 items-end justify-center" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
                    <span
                      className="w-[70%] max-w-4 rounded-t-[2px]"
                      style={{ height: s.values[i] ? `max(2px, ${((s.values[i] ?? 0) / max) * 100}%)` : 0, background: s.color, opacity: at === null || at === i ? 1 : 0.4 }}
                    />
                  </span>
                ))}
              </span>
              <span className="num text-right text-[13px]">
                <span className="sr-only">{count(total, "chat")}</span>
                <span aria-hidden="true">{(at === null ? total : (s.values[at] ?? 0)).toLocaleString("en-US")}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <MonthTable months={months} series={series} />
    </figure>
  );
}
