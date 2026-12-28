import type { ReactNode } from "react";
import { type SetupInventory, useGet } from "../api.ts";
import { Facts } from "../components/chat.tsx";
import { ErrorNote, Loading, PageHeader, useTitle } from "../components/Shell.tsx";
import { count, formatDay } from "../lib/format.ts";

export function Setup() {
  useTitle("Setup");
  const { data, error, isPending, refetch } = useGet<SetupInventory>("/api/setup");
  return (
    <>
      <PageHeader title="Setup" sub="What tells Claude about you and your projects, and where it has drifted. Nothing here is ever changed." />
      {isPending ? <Loading what="your setup" /> : error ? <ErrorNote error={error} retry={() => refetch()} /> : <Content data={data} />}
    </>
  );
}

const day = (iso: string | null, before = "changed") => (iso ? `${before} ${formatDay(iso)}` : null);
const chars = (n: number) => count(n, "character");
const asOf = (iso: string | null) => (iso ? ` As of the export of ${formatDay(iso)}.` : "");

function Content({ data }: { data: SetupInventory }) {
  const { files, projectNotes, instructions, memories, routines, flagged, problems } = data;
  const summary = flagged > 0 ? `${count(flagged, "thing needs", "things need")} a look, listed first in each part.` : problems.length === 0 && files.length > 0 && "Nothing looks off.";
  return (
    <div className="space-y-9">
      <div className="space-y-2 text-[13.5px]">
        {summary && <p>{summary}</p>}
        {problems.length > 0 && (
          <ul className="space-y-1 text-alert [overflow-wrap:anywhere]">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>

      <Section title="Instruction files" about="CLAUDE.md and AGENTS.md files on this computer." empty="No CLAUDE.md files found.">
        {files.map((f) => (
          <Row key={f.path} name={<Path path={f.path} />} facts={[chars(f.chars), day(f.changedAt)]} flags={f.flags} />
        ))}
      </Section>

      <Section
        title="Project notes"
        about="The status and date each project's note gives."
        empty={projectNotes ? "No notes with a status or an updated date in that folder." : <NotSet name="projectNotes" what="the folder that holds them" />}
      >
        {(projectNotes ?? []).map((n) => (
          <Row key={n.path} name={n.title} facts={[n.status, n.updated && `updated ${formatDay(`${n.updated}T12:00`)}`]} flags={n.flags} />
        ))}
      </Section>

      <Section title="claude.ai project instructions" about={instructions.length > 0 && !data.comparedCopies ? <>From the newest export. To compare them with your saved copies: <NotSet name="savedInstructions" what="the folder that holds those" /></> : "From the newest export, compared with your saved copies."} empty="No projects with instructions in the export.">
        {instructions.map((p) => (
          <Row key={p.id} name={p.project} facts={[chars(p.chars), day(p.changedAt), p.savedCopy && `copy in ${p.savedCopy}`]} flags={p.flags} />
        ))}
      </Section>

      <Section title="Claude's memory" about={`What claude.ai remembers, file by file.${asOf(memories?.exportedAt ?? null)}`} empty={memories ? "The export holds no memories." : "No export with memories yet."}>
        {(memories?.files ?? []).map((m) => (
          <Row key={m.path} name={<Path path={m.path.replace(/^\/projects\/[^/]+\//, "")} />} facts={[m.project, day(m.changedAt)]} flags={m.flags} />
        ))}
        {(memories?.projects ?? []).map((m) => (
          <Row key={m.id} name={`Summary of ${m.project}`} facts={[chars(m.chars)]} flags={m.flags} />
        ))}
      </Section>

      <Section title="Cloud routines" about={`Scheduled Claude Code runs.${asOf(routines?.exportedAt ?? null)}`} empty={routines ? "The export holds no routines." : "No export with routines yet."}>
        {(routines?.items ?? []).map((r) => (
          <Row
            key={r.id}
            name={r.name}
            facts={[r.enabled ? "on" : "off", r.schedule, r.lastRun ? `last run ${formatDay(r.lastRun)}${r.lastStatus ? `, ${r.lastStatus}` : ""}` : "no run in the export"]}
            flags={r.flags}
          />
        ))}
      </Section>
    </div>
  );
}

function Section({ title, about, empty, children }: { title: string; about: ReactNode; empty: ReactNode; children: ReactNode }) {
  const rows = Array.isArray(children) ? children.flat() : [];
  return (
    <section>
      <h2 className="eyebrow">{title}</h2>
      <p className="mt-0.5 text-[12.5px] text-muted">{about}</p>
      {rows.length === 0 ? <p className="mt-2 text-[13.5px] text-muted">{empty}</p> : <ul className="mt-1 divide-y divide-line-soft">{children}</ul>}
    </section>
  );
}

function Row({ name, facts, flags }: { name: ReactNode; facts: (string | null | false)[]; flags: string[] }) {
  return (
    <li className="py-2.5 text-[13.5px] [overflow-wrap:anywhere]">
      <div className="font-medium">{name}</div>
      <Facts items={facts} />
      {flags.length > 0 && (
        <ul className="mt-0.5 text-alert">
          {flags.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Breaks after a slash where it must, so long paths stay readable on a phone. */
const Path = ({ path }: { path: string }) => (
  <span className="font-mono text-[12.5px] font-normal">
    {path.split("/").map((part, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a path never move
      <span key={i}>
        {i > 0 && (
          <>
            /<wbr />
          </>
        )}
        {part}
      </span>
    ))}
  </span>
);

const NotSet = ({ name, what }: { name: string; what: string }) => (
  <>
    Set <code className="font-mono text-[12.5px]">setup.{name}</code> in config.json to {what}, like <code className="font-mono text-[12.5px]">"vault:Projects"</code>.
  </>
);
