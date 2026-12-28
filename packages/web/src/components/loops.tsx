import { type Decision, type Loop, useDecide, useLoop } from "../api.ts";
import { ErrorNote } from "./Shell.tsx";

export const DECISIONS: { id: Decision; label: string; title: string }[] = [
  { id: "done", label: "Done", title: "Closed: nothing left to do" },
  { id: "keep", label: "Keep", title: "Still open: leave it on the list" },
  { id: "dropped", label: "Drop", title: "Not worth doing any more" },
];

export const STATUS_TEXT: Record<Loop["status"], string> = {
  candidate: "Maybe open",
  open: "Open",
  keep: "Kept open",
  done: "Done",
  dropped: "Dropped",
};

/** What's hanging: Claude's one-line verdict, or until there is one, why the rules flagged the chat. */
export function LoopText({ loop }: { loop: Loop }) {
  const why = loop.why.join(", ");
  return (
    <div className="text-[14px] [overflow-wrap:anywhere]">
      {loop.summary ? <p>{loop.summary}</p> : why && <p className="text-muted">Flagged because: {why}.</p>}
      {loop.nextStep && (
        <p className="mt-0.5">
          <span className="font-medium">Next:</span> {loop.nextStep}
        </p>
      )}
    </div>
  );
}

/** On a chat's own page: its loop, if it has one, and the buttons to settle it. */
export function LoopBar({ chatId }: { chatId: string }) {
  const { data } = useLoop(chatId);
  const decide = useDecide();
  if (!data) return null; // the chat matters more than this strip, so no spinner or error for it
  const { loop } = data;
  const send = (decision: Decision | null) => decide.mutate({ chatId, decision });
  return (
    <section aria-label="Open loop" className="mt-4 text-[13.5px]">
      {loop ? (
        <div className="card flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 py-3">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="eyebrow mb-1">{STATUS_TEXT[loop.status]}</h2>
            <LoopText loop={loop} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {loop.decidedAt ? (
              <button type="button" className="btn" disabled={decide.isPending} onClick={() => send(null)}>
                Undo
              </button>
            ) : (
              DECISIONS.map((d) => (
                <button key={d.id} type="button" className="btn" title={d.title} disabled={decide.isPending} onClick={() => send(d.id)}>
                  {d.label}
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <button type="button" className="btn" disabled={decide.isPending} onClick={() => send("keep")}>
          Mark as an open loop
        </button>
      )}
      {decide.isError && (
        <div className="mt-2">
          <ErrorNote error={decide.error} />
        </div>
      )}
    </section>
  );
}
