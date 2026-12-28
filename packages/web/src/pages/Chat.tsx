import { useInfiniteQuery } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { ApiError, api, type ChatInfo, type ChatMessage, type ChatPage, type Source } from "../api.ts";
import { Facts, SourceBadge } from "../components/chat.tsx";
import { LabelBar } from "../components/labels.tsx";
import { LoopBar } from "../components/loops.tsx";
import { ClipIcon, DownIcon, LinkOutIcon, UpIcon } from "../components/icons.tsx";
import { Highlight, Markdown } from "../components/Markdown.tsx";
import { ErrorNote, Loading, NotFound, useTitle } from "../components/Shell.tsx";
import { assistantName, count, formatDay, formatDayTime, formatRange, formatTime } from "../lib/format.ts";
import { highlighter } from "../lib/highlight.ts";

export function ChatView() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const query = params.get("q") ?? "";
  const find = useMemo(() => highlighter(query), [query]);

  const chat = useInfiniteQuery({
    queryKey: ["chat", id],
    queryFn: ({ pageParam, signal }) =>
      api<ChatPage>(`/api/chats/${encodeURIComponent(id)}?from=${pageParam.from}&char=${pageParam.char}`, signal),
    initialPageParam: { from: 0, char: 0 },
    getNextPageParam: (last) => last.next,
  });
  // A long chat comes in parts; fetch them all, so that search marks and the browser's find see everything.
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = chat;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const messages = useMemo(() => joinPages(chat.data?.pages ?? []), [chat.data]);
  const info = chat.data?.pages[0]?.chat;
  useTitle(info ? (info.title ?? "Untitled chat") : null);

  const target = /^#m(\d+)$/.exec(hash)?.[1];
  const jumped = useRef("");
  useEffect(() => {
    // Jump once per link, as soon as that message has loaded.
    if (target === undefined || jumped.current === id + target) return;
    const el = document.getElementById(`m${target}`);
    if (!el) return;
    jumped.current = id + target;
    (el.querySelector("mark") ?? el).scrollIntoView({ block: el.querySelector("mark") ? "center" : "start" });
  });

  if (chat.isPending) return <Loading what="the chat" />;
  if (!info) {
    if (chat.error instanceof ApiError && chat.error.status === 404) return <NotFound />;
    return <ErrorNote error={chat.error ?? new Error("Something went wrong")} retry={() => chat.refetch()} />;
  }
  return (
    <article>
      <Header chat={info} query={query} />
      <LabelBar key={info.id} chatId={info.id} />
      <LoopBar chatId={info.id} />
      {find && <Matches key={query} query={query} ready={!hasNextPage} />}
      <ol className="mt-6 space-y-7">
        {messages.map((m, i) => (
          <li key={m.seq} id={`m${m.seq}`}>
            <Message message={m} source={info.source} before={messages[i - 1]?.at ?? null} find={find} />
          </li>
        ))}
      </ol>
      {hasNextPage && !isError && <Loading what="the rest" />}
      {isError && (
        <div className="mt-6">
          <ErrorNote error={chat.error} retry={() => fetchNextPage()} />
        </div>
      )}
    </article>
  );
}

/** A message longer than a page comes in pieces with the same number. */
function joinPages(pages: ChatPage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of pages.flatMap((p) => p.messages)) {
    const last = out.at(-1);
    if (last?.seq === m.seq) out[out.length - 1] = { ...last, text: last.text + m.text };
    else out.push(m);
  }
  return out;
}

function Header({ chat, query }: { chat: ChatInfo; query: string }) {
  return (
    <header className="border-b border-line pb-4">
      <Link to={query ? `/?q=${encodeURIComponent(query)}` : "/"} className="-my-2 inline-block py-2 text-[13px] text-muted hover:text-ink">
        <span aria-hidden="true">← </span>
        {query ? "Results" : "Search"}
      </Link>
      <h1 className="mt-2 font-serif text-[26px] leading-tight tracking-tight [overflow-wrap:anywhere]">{chat.title ?? "Untitled chat"}</h1>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Facts
          items={[
            <SourceBadge key="s" source={chat.source} />,
            formatRange(chat.createdAt, chat.updatedAt),
            count(chat.messageCount, "message"),
            chat.project && (
              <span title={chat.project.link === "inferred" ? "Worked out from the export, which doesn't say it" : undefined}>
                {chat.project.name}
                {chat.project.link === "inferred" && " (likely)"}
              </span>
            ),
            chat.scheduled && "scheduled",
            chat.archived && "archived",
          ]}
        />
        {chat.url && (
          <a href={chat.url} target="_blank" rel="noreferrer" className="btn">
            Open in {chat.source === "gemini" ? "Gemini" : "claude.ai"}
            <LinkOutIcon />
          </a>
        )}
      </div>
      {chat.cwd && (
        <p className="mt-1.5 font-mono text-[12px] text-faint [overflow-wrap:anywhere]">
          {chat.cwd}
          {chat.gitBranch && ` (${chat.gitBranch})`}
        </p>
      )}
      {chat.goneAt && <p className="mt-2 text-[13px] text-muted">Deleted at the source by {formatDay(chat.goneAt)}. This is the archive's copy.</p>}
      {chat.summary && (
        <details className="mt-3 text-[13.5px]">
          <summary className="cursor-pointer text-muted hover:text-ink">Summary from claude.ai</summary>
          <p className="mt-1.5 leading-relaxed whitespace-pre-line">{chat.summary}</p>
        </details>
      )}
    </header>
  );
}

const Message = memo(function Message({ message: m, source, before, find }: { message: ChatMessage; source: Source; before: string | null; find: RegExp | null }) {
  const own = m.role === "user";
  // The full date when the day changes, otherwise just the time.
  const when = m.at && (before && formatDay(before) === formatDay(m.at) ? formatTime(m.at) : formatDayTime(m.at));
  return (
    <div className={own ? "rounded-xl border border-line bg-panel px-4 py-3" : "px-4"}>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-[12.5px] font-semibold">{own ? "You" : m.role === "agent" ? "Another agent" : assistantName(source)}</h2>
        {when && (
          <a href={`#m${m.seq}`} className="num text-[12px] text-faint hover:text-ink" title="Link to this message">
            <time dateTime={m.at ?? undefined}>{when}</time>
          </a>
        )}
      </div>
      {own ? (
        <p className="text-[14.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          <Highlight text={m.text} find={find} />
        </p>
      ) : (
        <Markdown text={m.text} find={find} />
      )}
      {m.attachments.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Attached">
          {m.attachments.map((name, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that can hold the same name twice
            <li key={i} className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-raised px-2 py-0.5 text-[12px] text-muted">
              <ClipIcon />
              <span className="truncate">{name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

/** Steps through the marked words. Counts what's on the page, so it can't disagree with it. */
function Matches({ query, ready }: { query: string; ready: boolean }) {
  const [total, setTotal] = useState(0);
  const [at, setAt] = useState(-1);
  const marks = useCallback(() => [...document.querySelectorAll<HTMLElement>("article ol mark")], []);
  useEffect(() => {
    if (ready) setTotal(marks().length);
  }, [ready, marks]);

  const go = (step: number) => {
    const all = marks();
    if (all.length === 0) return;
    // The first step goes to the nearest match from where the page is.
    const middle = window.innerHeight / 2;
    const nearest = all.findIndex((m) => m.getBoundingClientRect().top >= middle - 24);
    const from = at === -1 ? (step > 0 ? (nearest === -1 ? all.length : nearest) - 1 : nearest === -1 ? all.length : nearest) : at;
    const next = (from + step + all.length) % all.length;
    for (const m of all) delete m.dataset.current;
    const mark = all[next] as HTMLElement;
    mark.dataset.current = "true";
    mark.scrollIntoView({ block: "center" });
    setAt(next);
  };

  if (!ready) return null;
  return (
    <div className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-3 border-b border-line bg-page px-4 py-2 md:-mx-8 md:px-8">
      <p role="status" className="min-w-0 truncate text-[13px] text-muted">
        {total === 0 ? "No marked words here for " : at === -1 ? `${count(total, "match", "matches")} for ` : `${at + 1} of ${total} for `}
        <span className="text-ink">{query}</span>
      </p>
      {total > 0 && (
        <div className="flex gap-1">
          <button type="button" className="btn" aria-label="Previous match" onClick={() => go(-1)}>
            <UpIcon />
          </button>
          <button type="button" className="btn" aria-label="Next match" onClick={() => go(1)}>
            <DownIcon />
          </button>
        </div>
      )}
    </div>
  );
}
