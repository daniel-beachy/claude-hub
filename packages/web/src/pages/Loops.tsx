import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type Decision, type Loop, type Loops as LoopsData, useDecide } from "../api.ts";
import { Facts, SourceBadge } from "../components/chat.tsx";
import { DECISIONS, LoopText, STATUS_TEXT } from "../components/loops.tsx";
import { ErrorNote, Loading, PageHeader, useTitle } from "../components/Shell.tsx";
import { folderName, formatDay } from "../lib/format.ts";

const TABS = [
  { id: "open", label: "Open", statuses: ["open", "keep"], empty: "No open loops. Chats that Claude judges open, and ones you keep, show up here." },
  { id: "maybe", label: "To judge", statuses: ["candidate"], empty: "Nothing is waiting to be judged." },
  { id: "closed", label: "Closed", statuses: ["done", "dropped"], empty: "Nothing closed yet." },
] as const;

export function Loops() {
  useTitle("Loops");
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get("show")) ?? TABS[0];
  const status = tab.statuses.join(",");
  const list = useInfiniteQuery({
    queryKey: ["/api/loops", status],
    queryFn: ({ pageParam, signal }) => api<LoopsData>(`/api/loops?status=${status}&offset=${pageParam}`, signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const shown = pages.reduce((n, p) => n + p.loops.length, 0);
      return last.loops.length > 0 && shown < last.total ? shown : undefined;
    },
  });
  const loops = list.data?.pages.flatMap((p) => p.loops) ?? [];
  const counts = list.data?.pages[0]?.counts;

  const decide = useDecide();
  const [last, setLast] = useState<{ loop: Loop; decision: Decision } | null>(null);
  const undo = useRef<HTMLButtonElement>(null);
  // The row a button was in is about to leave the list, so take the focus along.
  useEffect(() => {
    if (last) undo.current?.focus();
  }, [last]);
  const settle = (loop: Loop, decision: Decision) => decide.mutate({ chatId: loop.chatId, decision }, { onSuccess: () => setLast({ loop, decision }) });

  return (
    <>
      <PageHeader title="Loops" sub="Chats that stopped with something still hanging." />
      <nav aria-label="Which loops" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="chip"
            aria-pressed={t.id === tab.id}
            onClick={() => {
              setLast(null);
              setParams(t.id === "open" ? {} : { show: t.id });
            }}
          >
            {t.label}
            {counts && <span className="num">{t.statuses.reduce((n, s) => n + counts[s], 0).toLocaleString("en-US")}</span>}
          </button>
        ))}
      </nav>
      {tab.id === "maybe" && (counts?.candidate ?? 0) > 0 && (
        <p className="mt-4 text-[13.5px] text-muted">
          Simple rules flagged these. To have them judged, start a Claude session with this hub connected and run its <span className="text-ink">review_open_loops</span> prompt, or settle them here.
        </p>
      )}

      <div role="status">
        {last && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised px-3 py-1.5 text-[13.5px]">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {STATUS_TEXT[last.decision]}: {last.loop.title ?? "Untitled chat"}
            </span>
            <button
              ref={undo}
              type="button"
              className="btn"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ chatId: last.loop.chatId, decision: null }, { onSuccess: () => setLast(null) })}
            >
              Undo
            </button>
          </div>
        )}
      </div>
      {decide.isError && (
        <div className="mt-4">
          <ErrorNote error={decide.error} />
        </div>
      )}

      {list.isPending ? (
        <Loading what="loops" />
      ) : list.isError ? (
        <div className="mt-6">
          <ErrorNote error={list.error} retry={() => list.refetch()} />
        </div>
      ) : loops.length === 0 ? (
        <p className="mt-8 text-[14px] text-muted">{tab.empty}</p>
      ) : (
        <ol className="mt-3 divide-y divide-line-soft">
          {loops.map((l) => (
            <li key={l.chatId} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
              <div className="min-w-0 flex-1 basis-72">
                <h2 className="text-[15.5px] leading-snug font-medium [overflow-wrap:anywhere]">
                  <Link to={`/chat/${encodeURIComponent(l.chatId)}`} className="rounded-sm hover:text-accent hover:underline hover:underline-offset-2">
                    {l.title ?? "Untitled chat"}
                  </Link>
                </h2>
                <div className="mt-0.5 mb-1.5">
                  <Facts items={[<SourceBadge key="s" source={l.source} />, formatDay(l.updatedAt), l.project ?? (l.cwd && folderName(l.cwd)), tab.id !== "maybe" && STATUS_TEXT[l.status]]} />
                </div>
                <LoopText loop={l} />
              </div>
              <div className="flex gap-1.5">
                {DECISIONS.filter((d) => d.id !== l.status).map((d) => (
                  <button key={d.id} type="button" className="btn" title={d.title} aria-label={`${d.label}: ${l.title ?? "Untitled chat"}`} disabled={decide.isPending} onClick={() => settle(l, d.id)}>
                    {d.label}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}
      {list.hasNextPage && (
        <button type="button" className="btn mt-4 w-full" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
          {list.isFetchingNextPage ? "Loading…" : "Show more"}
        </button>
      )}
    </>
  );
}
