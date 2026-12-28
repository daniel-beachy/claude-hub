export type Role = "user" | "assistant" | "agent";

export interface ParsedAttachment {
  name: string;
  type: string | null;
  size: number | null;
  /** Text the source pulled out of the file, if it did. */
  text: string | null;
}

export interface ParsedMessage {
  /** The source's own message ID; the position in the chat stands in for a missing one. */
  sourceId: string;
  role: Role;
  createdAt: string | null;
  text: string;
  attachments: ParsedAttachment[];
}

export interface ParsedChat {
  sourceId: string;
  title: string | null;
  summary?: string | null;
  /** Source ID of the project, when the source says or strongly hints at it. */
  projectSourceId?: string | null;
  createdAt: string;
  /** Time of the last message. */
  updatedAt: string;
  messages: ParsedMessage[];
  grouping?: "source" | "inferred";
  scheduled?: boolean;
  cwd?: string | null;
  gitBranch?: string | null;
  url?: string | null;
  archived?: boolean;
}

export interface ParsedProject {
  sourceId: string;
  name: string;
  description: string | null;
  instructions: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface Warning {
  code: string;
  count: number;
  /** An ID, never content. */
  example_id: string | null;
}

/** Counts what an import skipped or dropped. Holds codes, counts and one example ID each. */
export class Warnings {
  readonly #found = new Map<string, Warning>();

  add(code: string, exampleId: string | null = null, count = 1): void {
    const w = this.#found.get(code);
    if (w) w.count += count;
    else this.#found.set(code, { code, count, example_id: exampleId });
  }

  list(): Warning[] {
    return [...this.#found.values()];
  }
}

/** Join consecutive messages of one role with a blank line (PLAN §4, "Merging"). */
export function mergeSameRole(messages: ParsedMessage[]): ParsedMessage[] {
  const out: ParsedMessage[] = [];
  for (const m of messages) {
    const last = out.at(-1);
    if (last?.role === m.role) {
      last.text = [last.text, m.text].filter(Boolean).join("\n\n");
      last.attachments = [...last.attachments, ...m.attachments];
    } else {
      out.push({ ...m });
    }
  }
  return out;
}
