import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { type InsightsData, type LabelRow, useGet } from "../api.ts";
import { Facts, SourceBadge } from "../components/chat.tsx";
import { AreaRows, MonthColumns, type Series } from "../components/charts.tsx";
import { ErrorNote, Loading, PageHeader, useTitle } from "../components/Shell.tsx";
import { capital, count, formatDay, SOURCES } from "../lib/format.ts";
import { monthRange } from "../lib/months.ts";

const chatPath = (id: string, seq?: number | null) => `/chat/${encodeURIComponent(id)}${seq === null || seq === undefined ? "" : `#m${seq}`}`;

export function Insights() {
  useTitle("Insights");
  const { data, error, isPending, refetch } = useGet<InsightsData>("/api/insights");
  return (
    <>
      <PageHeader title="Insights" sub="What the chats are about, and what came of them." />
      {isPending ? <Loading what="insights" /> : error ? <ErrorNote error={error} retry={() => refetch()} /> : <Content data={data} />}
    </>
  );
}

function Content({ data }: { data: InsightsData }) {
  const months = monthRange(data.months.map((m) => m.month));
  if (months.length === 0) {
    return (
      <p className="text-muted">
        Nothing to count yet.{" "}
        <Link to="/imports" className="link">
          Import some chats first
        </Link>
      </p>
    );
  }
  const values = (pick: (month: string) => number) => months.map(pick);
  const bySource: Series[] = SOURCES.map((s) => ({
    id: s.id,
    label: s.label,
    color: s.color,
    values: values((m) => data.months.find((x) => x.month === m && x.source === s.id)?.chats ?? 0),
  }));
  const areaValues = (area: string | null) => values((m) => data.areas.find((x) => x.month === m && x.area === area)?.chats ?? 0);
  const sum = (s: Series) => s.values.reduce((a, b) => a + b, 0);
  const areas = [...new Set(data.areas.flatMap((a) => a.area ?? []))]
    .map((area): Series => ({ id: area, label: capital(area), color: "var(--accent)", values: areaValues(area) }))
    .filter((s) => sum(s) > 0)
    .sort((a, b) => sum(b) - sum(a) || (a.id < b.id ? -1 : 1));
  const unplaced = areaValues(null).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-12">
      <Section title="Chats begun each month">
        <MonthColumns months={months} series={bySource} label="Chats begun each month, by source" />
      </Section>

      <Section title="Subjects over time" note="By simple word lists, until Claude or you say otherwise. Scheduled chats are left out.">
        {areas.length === 0 ? <NotLabeled /> : <AreaRows months={months} series={areas} />}
        {areas.length > 0 && unplaced > 0 && <p className="mt-2 text-[12.5px] text-muted">{count(unplaced, "more chat has", "more chats have")} no subject yet.</p>}
      </Section>

      <Section title="Questions you keep asking" note="Three times or more, in different chats.">
        {data.questions.length === 0 ? (
          <Empty>None found.</Empty>
        ) : (
          <Shortened
            items={data.questions}
            render={(q) => (
              <details key={q.question} className="py-2.5">
                <summary className="cursor-pointer text-[14.5px] [overflow-wrap:anywhere]">
                  {q.question} <span className="num text-[12.5px] whitespace-nowrap text-muted">{count(q.chats.length, "chat")}</span>
                </summary>
                <ul className="mt-1.5 space-y-1.5 pl-4">
                  {q.chats.map((c) => (
                    <li key={c.id}>
                      <Link to={chatPath(c.id)} className="text-[13.5px] [overflow-wrap:anywhere] hover:text-accent hover:underline hover:underline-offset-2">
                        {c.title ?? "Untitled chat"}
                      </Link>
                      <Facts items={[<SourceBadge key="s" source={c.source} />, formatDay(c.date)]} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          />
        )}
      </Section>

      <Section title="Decisions" note="What you said you'd go with.">
        <Labels rows={data.decisions.latest} total={data.decisions.total} empty="None found." />
      </Section>
      <Section title="Advice not taken up" note="Recommended to you, with no decision after it in the same chat.">
        <Labels rows={data.advice.latest} total={data.advice.total} empty="None found." />
      </Section>
      <Section title="Ideas not saved anywhere" note="No note mentions them.">
        <Labels rows={data.ideas} total={data.ideas.length} empty="None found." />
      </Section>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-serif text-[19px] tracking-tight">{title}</h2>
      {note && <p className="text-[13px] text-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-[13.5px] text-muted">{children}</p>;
const NotLabeled = () => (
  <Empty>
    No chat has a subject yet. Run <code className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[12.5px]">ch label</code> to work them out.
  </Empty>
);

/** The first eight of a list, and the rest on request. */
function Shortened<T>({ items, render, rest }: { items: T[]; render: (item: T) => ReactNode; rest?: ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  return (
    <>
      <div className="divide-y divide-line-soft">{shown.map(render)}</div>
      {!all && items.length > shown.length && (
        <button type="button" className="btn mt-2" onClick={() => setAll(true)}>
          Show {items.length - shown.length} more
        </button>
      )}
      {(all || items.length === shown.length) && rest}
    </>
  );
}

function Labels({ rows, total, empty }: { rows: LabelRow[]; total: number; empty: string }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <Shortened
      items={rows}
      rest={total > rows.length && <p className="mt-2 text-[12.5px] text-muted">These are the latest {rows.length} of {total.toLocaleString("en-US")}.</p>}
      render={(l) => (
        <div key={`${l.chatId} ${l.seq} ${l.value}`} className="py-2.5">
          <Link to={chatPath(l.chatId, l.seq)} className="text-[14.5px] [overflow-wrap:anywhere] hover:text-accent hover:underline hover:underline-offset-2">
            {l.value}
          </Link>
          <Facts items={[<SourceBadge key="s" source={l.source} />, formatDay(l.date), l.title]} />
        </div>
      )}
    />
  );
}
