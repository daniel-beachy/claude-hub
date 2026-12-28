// Parses the claude.ai account export. Its shape is in docs/formats/claude-ai.md.
import { clean, isoTime, isRecord, list, str } from "../util/text.ts";
import {
  mergeSameRole,
  type ParsedAttachment,
  type ParsedChat,
  type ParsedMessage,
  type ParsedProject,
  type Warnings,
} from "./types.ts";

type Json = Record<string, unknown>;

/** What the flat `text` field holds wherever a tool ran. */
const PLACEHOLDER = /(?:```\s*)?This block is not supported on your current device yet\.(?:\s*```)?/g;
/** A file inside an expanded project in a memory listing; a collapsed project ends at the slash. */
const PROJECT_FILE = /^\/projects\/([0-9a-f-]{36})\/\S/gm;

export interface ParsedConversations {
  chats: ParsedChat[];
  /** Every chat ID in the file, empty chats included, to tell which ones are gone. */
  seen: string[];
}

export function parseConversations(data: unknown, warnings: Warnings): ParsedConversations {
  if (!Array.isArray(data)) throw new Error("conversations.json isn't a list of chats");
  const chats: ParsedChat[] = [];
  const seen: string[] = [];
  for (const raw of data) {
    if (!isRecord(raw) || str(raw.uuid) === "") {
      warnings.add("BAD_CHAT");
      continue;
    }
    seen.push(str(raw.uuid));
    const chat = parseChat(raw, warnings);
    if (chat) chats.push(chat);
    else warnings.add("EMPTY_CHAT", str(raw.uuid));
  }
  return { chats, seen };
}

function parseChat(raw: Json, warnings: Warnings): ParsedChat | null {
  const id = str(raw.uuid);
  const all = list(raw.chat_messages).filter((m): m is Json => {
    if (isRecord(m)) return true;
    warnings.add("BAD_MESSAGE", id);
    return false;
  });
  const branch = mainBranch(all);
  if (branch.length < all.length) warnings.add("BRANCH_DROPPED", id, all.length - branch.length);

  const messages: ParsedMessage[] = [];
  branch.forEach((m, i) => {
    const role = m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : null;
    if (!role) {
      warnings.add("BAD_MESSAGE", id);
      return;
    }
    const text = messageText(m);
    const attachments = messageAttachments(m);
    // A reply that never came is an assistant message with nothing in it.
    if (text === "" && attachments.length === 0) return;
    messages.push({ sourceId: str(m.uuid) || String(i), role, createdAt: isoTime(m.created_at), text, attachments });
  });
  if (messages.length === 0) return null;

  // The chat's own updated_at can't be trusted (PLAN §2): use its messages.
  const times = messages.flatMap((m) => m.createdAt ?? []);
  const createdAt = isoTime(raw.created_at) ?? times[0] ?? isoTime(raw.updated_at) ?? "1970-01-01T00:00:00.000Z";
  return {
    sourceId: id,
    title: clean(str(raw.name)) || null,
    summary: clean(str(raw.summary)) || null,
    projectSourceId: inferProject(all),
    createdAt,
    updatedAt: times.toSorted().at(-1) ?? createdAt,
    messages: mergeSameRole(messages),
    url: `https://claude.ai/chat/${id}`,
  };
}

/** The path from a root to the newest leaf. Without parent IDs, the messages as they come. */
function mainBranch(messages: Json[]): Json[] {
  if (!messages.some((m) => str(m.parent_message_uuid) !== "")) return messages;
  const byId = new Map(messages.map((m) => [str(m.uuid), m]));
  const parents = new Set(messages.map((m) => str(m.parent_message_uuid)));
  let leaf: Json | undefined;
  for (const m of messages) {
    if (parents.has(str(m.uuid))) continue;
    // On a tie the later one in the file wins; the real newest leaf comes last.
    if (!leaf || (isoTime(m.created_at) ?? "") >= (isoTime(leaf.created_at) ?? "")) leaf = m;
  }
  const path = new Set<Json>();
  for (let m = leaf ?? messages.at(-1); m && !path.has(m); m = byId.get(str(m.parent_message_uuid))) path.add(m);
  return [...path].reverse();
}

function messageText(m: Json): string {
  if (!Array.isArray(m.content)) return clean(str(m.text).replace(PLACEHOLDER, ""));
  const parts: string[] = [];
  for (const block of m.content) {
    if (!isRecord(block)) continue;
    if (block.type === "text") parts.push(clean(str(block.text)));
    if (block.type === "tool_use" && block.name === "artifacts" && isRecord(block.input)) {
      const title = clean(str(block.input.title)).replace(/\s+/g, " ");
      if (title) parts.push(`[Artifact: ${title}]`);
    }
  }
  return parts.filter(Boolean).join("\n\n");
}

function messageAttachments(m: Json): ParsedAttachment[] {
  const documents = new Map(
    list(m.content)
      .filter(isRecord)
      .filter((b) => b.type === "document")
      .map((b) => [str(b.file_uuid), str(b.title)]),
  );
  return [
    ...list(m.attachments).filter(isRecord).map((a) => ({
      name: str(a.file_name).trim() || "Pasted text",
      type: str(a.file_type) || null,
      size: typeof a.file_size === "number" ? Math.round(a.file_size) : null,
      text: clean(str(a.extracted_content)) || null,
    })),
    ...list(m.files).filter(isRecord).map((f) => {
      const title = documents.get(str(f.file_uuid));
      return {
        name: str(f.file_name).trim() || (title === undefined ? "Image" : title || "Document"),
        type: null,
        size: null,
        text: null,
      };
    }),
  ];
}

/**
 * The export never says which project a chat is in. The memory listing put in
 * front of the owner's message expands at most one project: the chat's own, as
 * far as anyone can tell. Two different ones, or none, means we don't know.
 */
function inferProject(messages: Json[]): string | null {
  const found = new Set<string>();
  for (const block of messages.flatMap((m) => list(m.content)).filter(isRecord)) {
    if (block.type !== "injected_prompt_block" || block.injection_source !== "memory_block_head") continue;
    for (const [, id] of str(block.prompt).matchAll(PROJECT_FILE)) found.add(String(id));
  }
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

export function parseProject(data: unknown, warnings: Warnings): ParsedProject | null {
  if (!isRecord(data) || str(data.uuid) === "") {
    warnings.add("BAD_PROJECT");
    return null;
  }
  return {
    sourceId: str(data.uuid),
    name: clean(str(data.name)) || "(untitled project)",
    description: clean(str(data.description)) || null,
    instructions: clean(str(data.prompt_template)) || null,
    createdAt: isoTime(data.created_at),
    updatedAt: isoTime(data.updated_at),
  };
}
