import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type LabelRow, useLabel, useLabels } from "../api.ts";
import { capital } from "../lib/format.ts";
import { ErrorNote } from "./Shell.tsx";

const KINDS: Partial<Record<LabelRow["kind"], string>> = {
  topic: "Topic",
  decision: "Decision",
  advice: "Advice not taken up",
  question: "Asked before",
  idea: "Idea",
  saved: "Saved",
};

/** On a chat's own page: what it's about and what came of it, with links to the messages that show it. */
export function LabelBar({ chatId }: { chatId: string }) {
  const { data } = useLabels(chatId);
  if (!data) return null; // the chat matters more than this strip, so no spinner or error for it
  const area = data.labels.find((l) => l.kind === "area");
  const others = data.labels.filter((l) => l.kind !== "area");
  const unsaved = others.some((l) => l.kind === "idea") && !others.some((l) => l.kind === "saved");
  return (
    <section aria-label="Labels" className="mt-4 space-y-1.5 text-[13.5px]">
      <Editable chatId={chatId} kind="area" action={area ? "Change" : "Choose"} label="Subject" value={area ? capital(area.value) : ""} options={data.areas.map(capital)}>
        <span className="text-muted">Subject:</span> {area ? capital(area.value) : "none yet"}
      </Editable>
      {others.map((l) => (
        <p key={`${l.kind} ${l.seq} ${l.value}`} className="[overflow-wrap:anywhere]">
          <span className="text-muted">{KINDS[l.kind] ?? l.kind}:</span>{" "}
          {l.seq === null ? (
            l.value
          ) : (
            <a href={`#m${l.seq}`} title="Go to the message" className="hover:text-accent hover:underline hover:underline-offset-2">
              {l.value}
            </a>
          )}
        </p>
      ))}
      {unsaved && (
        <Editable chatId={chatId} kind="saved" action="Say where" label="Where it's saved, like a note or a project" value="" options={[]}>
          <span className="text-muted">Saved somewhere already?</span>
        </Editable>
      )}
    </section>
  );
}

/** A line with a button that turns it into a small form. */
function Editable({ chatId, kind, action, label, value, options, children }: { chatId: string; kind: "area" | "saved"; action: string; label: string; value: string; options: string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  const save = useLabel(chatId);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const ids = useId();
  // The focus goes into the form, and back to the button after.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) box.current?.select();
    else if (wasOpen.current) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) save.mutate({ kind, value: text }, { onSuccess: () => setOpen(false) });
  };
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        <button
          ref={button}
          type="button"
          className="btn"
          aria-label={kind === "area" ? `${action} the subject` : `${action} the idea is saved`}
          onClick={() => {
            setText(value);
            save.reset();
            setOpen(true);
          }}
        >
          {action}
        </button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} className="space-y-1.5">
      <label htmlFor={`${ids}box`} className="block text-muted">
        {label}
      </label>
      <div className="flex flex-wrap gap-1.5">
        <input
          ref={box}
          id={`${ids}box`}
          list={options.length > 0 ? `${ids}list` : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          autoComplete="off"
          className="h-11 min-w-0 flex-1 basis-48 rounded-md border border-line bg-panel px-3 text-[16px] text-ink sm:h-9 sm:max-w-72 sm:text-[14px]"
        />
        <datalist id={`${ids}list`}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
        <button type="submit" className="btn" disabled={save.isPending || !text.trim()}>
          Save
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {save.isError && <ErrorNote error={save.error} />}
    </form>
  );
}
