import type { ChatHit, ChatInfo, ChatMessage, ChatPage, HiddenReport, ImportRun, SearchResults, Snippet, Source, SourceStats } from "@claude-hub/core";
import { useQuery } from "@tanstack/react-query";

export type { ChatHit, ChatInfo, ChatMessage, ChatPage, ImportRun, SearchResults, Snippet, Source, SourceStats };

export interface Imports {
  sources: SourceStats[];
  runs: ImportRun[];
  claudeExportAgeDays: number | null;
  staleAfterDays: number;
  notes: { store: string; notes: number; newest: string }[];
  hidden: HiddenReport | null;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError("Claude Hub isn't answering. Is it still running?", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `The request failed (${res.status})`, res.status);
  return data as T;
}

export const useGet = <T>(path: string) => useQuery({ queryKey: [path], queryFn: ({ signal }) => api<T>(path, signal) });
