import type { ChatHit, ChatInfo, ChatMessage, ChatPage, Decision, HiddenReport, ImportRun, Insights as InsightsData, LabelRow, Loop, LoopStatus, SearchResults, SetupInventory, Snippet, Source, SourceStats, Upkeep } from "@claude-hub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type { ChatHit, ChatInfo, ChatMessage, ChatPage, Decision, ImportRun, InsightsData, LabelRow, Loop, LoopStatus, SearchResults, SetupInventory, Snippet, Source, SourceStats };

export interface Loops {
  total: number;
  loops: Loop[];
  counts: Record<LoopStatus, number>;
}

export interface Imports {
  sources: SourceStats[];
  runs: ImportRun[];
  claudeExportAgeDays: number | null;
  staleAfterDays: number;
  notes: { store: string; notes: number; newest: string }[];
  hidden: HiddenReport | null;
  upkeep: Upkeep;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      signal,
      ...(body !== undefined && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError("Claude Hub isn't answering. Is it still running?", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `The request failed (${res.status})`, res.status);
  return data as T;
}

export const useGet = <T>(path: string) => useQuery({ queryKey: [path], queryFn: ({ signal }) => api<T>(path, signal) });

export interface ChatLabels {
  labels: LabelRow[];
  /** Every subject in use, for suggestions. */
  areas: string[];
}
const labelsPath = (chatId: string) => `/api/chats/${encodeURIComponent(chatId)}/labels`;
export const useLabels = (chatId: string) => useGet<ChatLabels>(labelsPath(chatId));

/** Put a chat under a subject, or say where its idea is saved. */
export function useLabel(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (label: { kind: "area" | "saved"; value: string }) => api<ChatLabels>(labelsPath(chatId), undefined, label),
    onSuccess: (data) => {
      client.setQueryData([labelsPath(chatId)], data);
      return client.invalidateQueries({ queryKey: ["/api/insights"] });
    },
  });
}

const loopPath = (chatId: string) => `/api/loops/${encodeURIComponent(chatId)}`;
export const useLoop = (chatId: string) => useGet<{ loop: Loop | null }>(loopPath(chatId));

/** Record the owner's decision on a loop, or take it back with null, and refresh what shows it. */
export function useDecide() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, decision }: { chatId: string; decision: Decision | null }) => api<{ loop: Loop | null }>(loopPath(chatId), undefined, { decision }),
    onSettled: () => client.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/loops") }),
  });
}
