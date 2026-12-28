import { MARK_END, MARK_START, parseQuery } from "@claude-hub/core/query";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Fragment, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type ChatHit, type SearchResults, type SourceStats, useGet } from "../api.ts";
import { Facts, SourceBadge } from "../components/chat.tsx";
import { CloseIcon, SearchIcon } from "../components/icons.tsx";
import { ErrorNote, Loading, PageHeader, useTitle } from "../components/Shell.tsx";
import { daysAgo, setFilter } from "../lib/filters.ts";
import { assistantName, count, folderName, formatDay, formatRange, SOURCES } from "../lib/format.ts";

export function Search() {
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const [text, setText] = useState(query);
  const box = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useTitle(query);

  // The address follows the box a moment after typing stops; the box follows the back button.
  const sent = useRef(query);
  useEffect(() => {
    if (query !== sent.current) {
      sent.current = query;
      setText(query);
    }
  }, [query]);
  useEffect(() => {
    const next = text.trim();
    if (next === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = next;
      setParams(next ? { q: next } : {}, { replace: true });
    }, 180);
    return () => clearTimeout(timer);
  }, [text, setParams]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      e.preventDefault();
      box.current?.focus();
      box.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const search = useInfiniteQuery({
    queryKey: ["search", query],
    queryFn: ({ pageParam, signal }) => api<SearchResults>(`/api/search?q=${encodeURIComponent(query)}&offset=${pageParam}`, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.offset + last.hits.length < last.total ? last.offset + last.hits.length : undefined),
    enabled: query !== "",
    // Keep the old results up while the next ones load, so the page doesn't jump.
    placeholderData: (before) => before,
  });
  const pages = query ? (search.data?.pages ?? []) : [];
  const hits = pages.flatMap((p) => p.hits);
  const total = pages[0]?.total ?? 0;
  const problems = pages[0]?.problems ?? [];

  /** Arrow keys walk from the box through the results and back. */
  const onArrows = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const links = [...(results.current?.querySelectorAll<HTMLElement>("[data-result]") ?? [])];
    const at = links.indexOf(document.activeElement as HTMLElement);
    if (at === -1 && document.activeElement !== box.current) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? at + 1 : at - 1;
    if (next < 0) box.current?.focus();
    else links[Math.min(next, links.length - 1)]?.focus();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for arrow keys from the box and the results inside it
    <div onKeyDown={onArrows}>
      <h1 className="sr-only">Search your chats</h1>
      <search>
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint">
            <SearchIcon />
          </span>
          <input
            ref={box}
            // biome-ignore lint/a11y/noAutofocus: searching is all this page is for
            autoFocus
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setText("")}
            placeholder="Search every chat"
            aria-label="Search every chat"
            className="h-12 w-full rounded-xl border border-line bg-panel pr-12 pl-11 text-[16px] text-ink placeholder:text-faint"
          />
          {text ? (
            <button
              type="button"
              aria-label="Clear the search"
              onClick={() => {
                setText("");
                box.current?.focus();
              }}
              className="absolute top-0.5 right-0.5 grid h-11 w-11 place-items-center rounded-lg text-muted hover:text-ink"
            >
              <CloseIcon />
            </button>
          ) : (
            <kbd className="kbd absolute top-1/2 right-4 hidden -translate-y-1/2 md:block" title="Press / to search from anywhere on this page">
              /
            </kbd>
          )}
        </div>
        <Filters text={text} setText={setText} />
      </search>

      {problems.length > 0 && (
        <ul className="mt-4 text-[13px] text-alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {search.isError && query && (
        <div className="mt-6">
          <ErrorNote error={search.error} retry={() => search.refetch()} />
        </div>
      )}
      {!query && <Start />}
      {query && search.isPending && <Loading what="results" />}

      <div ref={results} className={search.isPlaceholderData ? "opacity-60" : ""}>
        {query && pages.length > 0 && !search.isError && (
          <p role="status" className="mt-6 mb-2 text-[13px] text-muted">
            {total === 0 ? "No chats match." : count(total, "chat")}
          </p>
        )}
        {query && pages.length > 0 && total === 0 && !search.isError && <NoneFound query={query} setText={setText} />}
        <ol className="divide-y divide-line-soft">
          {hits.map((h) => (
            <li key={h.id}>
              <Hit hit={h} query={query} />
            </li>
          ))}
        </ol>
      </div>
      {search.hasNextPage && query && (
        <button type="button" className="btn mt-4 w-full" disabled={search.isFetchingNextPage} onClick={() => search.fetchNextPage()}>
          {search.isFetchingNextPage ? "Loading…" : `Show more (${(total - hits.length).toLocaleString("en-US")} left)`}
        </button>
      )}
    </div>
  );
}

const PERIODS = [
  { label: "30 days", days: 30 },
  { label: "Year", days: 365 },
];

function Filters({ text, setText }: { text: string; setText: (t: string) => void }) {
  const q = parseQuery(text);
  const after = /(?:^|\s)after:(\S+)/i.exec(text)?.[1];
  const chip = (label: string, on: boolean, toggle: () => void, color?: string) => (
    <button key={label} type="button" className="chip" aria-pressed={on} onClick={toggle}>
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden="true" />}
      {label}
    </button>
  );
  return (
    <fieldset className="mt-3 flex flex-wrap gap-1.5">
      <legend className="sr-only">Filters</legend>
      {SOURCES.map((s) => chip(s.label, q.source === s.id, () => setText(setFilter(text, "source", q.source === s.id ? null : s.filter)), s.color))}
      <span className="mx-1 hidden w-px self-stretch bg-line sm:block" aria-hidden="true" />
      {PERIODS.map(({ label, days }) => {
        const from = daysAgo(days);
        return chip(`Last ${label.toLowerCase()}`, after === from, () => setText(setFilter(text, "after", after === from ? null : from)));
      })}
      {chip("My words only", q.role === "user", () => setText(setFilter(text, "role", q.role === "user" ? null : "me")))}
    </fieldset>
  );
}

function Hit({ hit, query }: { hit: ChatHit; query: string }) {
  const to = `/chat/${encodeURIComponent(hit.id)}?q=${encodeURIComponent(query)}`;
  const first = hit.snippets[0];
  return (
    <article className="py-4">
      <h2 className="text-[15.5px] leading-snug font-medium [overflow-wrap:anywhere]">
        <Link data-result to={first && hit.matches > 0 ? `${to}#m${first.seq}` : to} className="rounded-sm hover:text-accent hover:underline hover:underline-offset-2">
          {hit.title ?? "Untitled chat"}
        </Link>
      </h2>
      <div className="mt-0.5">
        <Facts
          items={[
            <SourceBadge key="s" source={hit.source} />,
            formatRange(hit.createdAt, hit.updatedAt),
            hit.project ?? (hit.cwd && folderName(hit.cwd)),
            hit.matches > 1 ? `${hit.matches} of ${count(hit.messageCount, "message")}` : count(hit.messageCount, "message"),
            hit.gone && "deleted at the source",
          ]}
        />
      </div>
      {hit.snippets.map((s) => (
        <Link
          key={s.seq}
          to={hit.matches > 0 ? `${to}#m${s.seq}` : to}
          tabIndex={-1}
          className="mt-1.5 block rounded-md text-[13.5px] leading-relaxed text-muted [overflow-wrap:anywhere] hover:text-ink"
        >
          <span className="font-medium text-ink">{s.role === "user" ? "You" : s.role === "agent" ? "Another agent" : assistantName(hit.source)}:</span>{" "}
          <Marked text={s.text} />
        </Link>
      ))}
    </article>
  );
}

function Marked({ text }: { text: string }) {
  // A snippet is a cut from the middle, so its Markdown can't be rendered; drop the noisiest marks.
  return text.replace(/\*\*|`|(^|\s)#{1,6} /g, "$1").split(MARK_START).map((piece, i) => {
    const [marked = "", rest = ""] = i === 0 ? ["", piece] : piece.split(MARK_END);
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
      <Fragment key={i}>
        {marked && <mark>{marked}</mark>}
        {rest}
      </Fragment>
    );
  });
}

function NoneFound({ query, setText }: { query: string; setText: (t: string) => void }) {
  const q = parseQuery(query);
  const words = q.include.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(" ");
  const filtered = q.source || q.project || q.after || q.before || q.role;
  return (
    <div className="mt-2 text-[14px] text-muted">
      {q.include.length > 1 && <p>All the words must be in one message. Try fewer of them.</p>}
      {filtered && words && (
        <button type="button" className="btn mt-3" onClick={() => setText(words)}>
          Search without the filters
        </button>
      )}
    </div>
  );
}

function Start() {
  const stats = useGet<{ sources: SourceStats[] }>("/api/stats");
  if (stats.isPending) return <Loading what="your archive" />;
  if (stats.isError) {
    return (
      <div className="mt-6">
        <ErrorNote error={stats.error} retry={() => stats.refetch()} />
      </div>
    );
  }
  const filled = stats.data.sources.filter((s) => s.chats > 0);
  if (filled.length === 0) {
    return (
      <div className="mt-10">
        <PageHeader title="Nothing to search yet" />
        <p className="text-muted">
          Import an export first.{" "}
          <Link to="/imports" className="link">
            See how
          </Link>
        </p>
      </div>
    );
  }
  return (
    <div className="mt-8 grid gap-8 sm:grid-cols-2">
      <section>
        <h2 className="eyebrow mb-2">In the archive</h2>
        <ul className="divide-y divide-line-soft">
          {filled.map((s) => (
            <li key={s.source} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <SourceBadge source={s.source} />
                <span className="num text-muted">{count(s.chats, "chat")}</span>
              </div>
              {s.last && <div className="text-[12.5px] text-faint">Up to {formatDay(s.last)}</div>}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="eyebrow mb-2">What the box understands</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
          {[
            ['"exact phrase"', "words in that order"],
            ["-word", "without that word"],
            ["project:name", "one project, or a Claude Code folder"],
            ["before:2026-06-30", "or after: a day"],
          ].map(([syntax, meaning]) => (
            <div key={syntax} className="contents">
              <dt className="font-mono text-[12px] leading-5">{syntax}</dt>
              <dd className="leading-5 text-muted">{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
