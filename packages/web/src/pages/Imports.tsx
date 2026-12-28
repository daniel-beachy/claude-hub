import type { ReactNode } from "react";
import { type ImportRun, type Imports as ImportsData, useGet } from "../api.ts";
import { SourceBadge } from "../components/chat.tsx";
import { ErrorNote, Loading, PageHeader, useTitle } from "../components/Shell.tsx";
import { count, formatDay, formatDayTime, formatRange, sourceInfo } from "../lib/format.ts";

export function Imports() {
  useTitle("Imports");
  const { data, error, isPending, refetch } = useGet<ImportsData>("/api/imports");
  return (
    <>
      <PageHeader title="Imports" sub="Where the archive comes from, and how fresh it is." />
      {isPending ? <Loading what="imports" /> : error ? <ErrorNote error={error} retry={() => refetch()} /> : <Content data={data} />}
    </>
  );
}

function Content({ data }: { data: ImportsData }) {
  const age = data.claudeExportAgeDays;
  const stale = age !== null && age > data.staleAfterDays;
  const { sync, backup } = data.upkeep;
  const waiting = [
    stale && `The claude.ai export is ${count(age, "day")} old. Chats since then aren't here yet; the steps for a new one are below.`,
    backup?.stale && `The last backup is ${count(backup.ageDays, "day")} old. Run ch backup to see what's wrong.`,
    ...(sync?.failed ?? []).map((f) => `Part of the last sync failed. ${f}`),
    ...(sync?.notices ?? []),
  ].filter(Boolean);
  return (
    <div className="space-y-8">
      {waiting.length > 0 && (
        <ul className="space-y-2 rounded-md border border-accent bg-accent-wash px-3 py-2 text-[13.5px] [overflow-wrap:anywhere]">
          {waiting.map((w) => (
            <li key={String(w)}>{w}</li>
          ))}
        </ul>
      )}
      <section aria-label="Sources" className="grid gap-3 sm:grid-cols-3">
        {data.sources.map((s) => (
          <div key={s.source} className="card px-4 py-3">
            <h2 className="text-[13px] text-muted">
              <SourceBadge source={s.source} />
            </h2>
            <div className="num mt-1 text-[22px] font-medium">{s.chats.toLocaleString("en-US")}</div>
            <div className="text-[12.5px] text-muted">
              {s.chats === 1 ? "chat" : "chats"}, {count(s.messages, "message")}
            </div>
            <dl className="mt-2 text-[12.5px] text-muted">
              {s.first && s.last && <div>{formatRange(s.first, s.last)}</div>}
              <div>{s.lastImport ? `Last import ${formatDay(s.lastImport.at)}` : "Nothing imported yet"}</div>
              {s.gone > 0 && <div>{s.gone.toLocaleString("en-US")} deleted at the source, kept here</div>}
            </dl>
          </div>
        ))}
      </section>

      <section className="space-y-1.5 text-[13.5px]">
        <h2 className="eyebrow">Upkeep</h2>
        <p>{sync ? `Last synced ${formatDayTime(sync.at)}.` : "Never synced by itself yet."}</p>
        <p>{backup ? `Last backed up ${formatDayTime(backup.at)}, ${count(backup.chats, "chat")}.` : "Never backed up yet. Run ch backup."}</p>
        {data.notes.map((n) => (
          <p key={n.store}>
            {count(n.notes, "note")} indexed from the {n.store}, the newest changed {formatDay(n.newest)}.
          </p>
        ))}
        {data.hidden && (
          <>
            <p>
              {count(data.hidden.hidden, "chat is", "chats are")} hidden from other Claude sessions
              {data.hidden.unknownProject > 0 && `; ${data.hidden.unknownProject.toLocaleString("en-US")} others have no known project`}.
            </p>
            {data.hidden.unmatched.map((name) => (
              <p key={name} className="text-alert">
                config.json hides “{name}”, but nothing has that name or ID.
              </p>
            ))}
          </>
        )}
      </section>

      <section>
        <h2 className="eyebrow mb-2">History</h2>
        {data.runs.length === 0 ? (
          <p className="text-[13.5px] text-muted">Nothing has been imported yet.</p>
        ) : (
          <ol className="divide-y divide-line-soft">
            {data.runs.map((r) => (
              <Run key={r.id} run={r} />
            ))}
          </ol>
        )}
      </section>

      <section>
        <h2 className="eyebrow mb-3">How to bring in more</h2>
        <div className="space-y-5 text-[13.5px]">
          <Steps title="claude.ai" note="About once a month. There's no automatic way.">
            <li>On claude.ai in a browser: Settings, Privacy, Export data.</li>
            <li>An email brings a link. Download every file it lists, the manifest too, into a new folder in Downloads. The links stop working after about a day.</li>
            <li>
              The next sync imports it once every file is there. To do it now: <Command>ch sync</Command>
            </li>
          </Steps>
          <Steps title="Gemini" note="Once, or whenever you want newer chats.">
            <li>On takeout.google.com choose only My Activity, and in it only Gemini Apps.</li>
            <li>
              The next sync finds the ZIP in Downloads. To do it now: <Command>ch sync</Command>
            </li>
          </Steps>
          <Steps title="Claude Code" note="Every sync reads the new and changed sessions on this Mac. For only those:">
            <li>
              <Command>ch scan-code</Command>
            </li>
          </Steps>
        </div>
      </section>
    </div>
  );
}

const Command = ({ children }: { children: ReactNode }) => (
  <code className="inline-block max-w-full overflow-x-auto rounded-md border border-line bg-raised px-2 py-1 align-middle font-mono text-[12.5px] whitespace-nowrap">{children}</code>
);

function Steps({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      <p className="text-muted">{note}</p>
      <ol className="mt-1.5 list-decimal space-y-1.5 pl-5">{children}</ol>
    </div>
  );
}

function Run({ run: r }: { run: ImportRun }) {
  const changes = [
    r.chatsNew > 0 && `${r.chatsNew.toLocaleString("en-US")} new`,
    r.chatsUpdated > 0 && `${r.chatsUpdated.toLocaleString("en-US")} updated`,
    r.chatsGone > 0 && `${r.chatsGone.toLocaleString("en-US")} gone`,
  ].filter(Boolean);
  return (
    <li className="py-2.5 text-[13.5px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {sourceInfo(r.source).label}
          {r.input !== "scan" && <span className="text-muted"> {r.input}</span>}
        </span>
        <time dateTime={r.at} className="num text-[12.5px] text-muted">
          {formatDayTime(r.at)}
        </time>
      </div>
      <div className="text-muted">{changes.length > 0 ? `${changes.join(", ")}; ${count(r.messagesNew, "new message")}` : "Nothing new"}</div>
      {r.warnings.length > 0 && (
        <details className="mt-1 text-[12.5px] text-muted">
          <summary className="cursor-pointer hover:text-ink">{count(r.warnings.length, "note")}</summary>
          <ul className="mt-1 space-y-0.5 pl-4">
            {r.warnings.map((w) => (
              <li key={w.code}>
                {w.count.toLocaleString("en-US")} {w.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
