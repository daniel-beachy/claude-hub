// Parses Gemini's part of a Google Takeout. Its shape is in docs/formats/gemini.md.
import { htmlToMarkdown, htmlToText } from "../util/html.ts";
import { clean, isoTime, isRecord, list, str, truncate } from "../util/text.ts";
import { mergeSameRole, type ParsedAttachment, type ParsedChat, type ParsedMessage, type Warnings } from "./types.ts";

const RECORD = '<div class="outer-cell';
const BODY = 'mdl-typography--body-1">';
const SIDE = '<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right">';
const CAPTION = 'mdl-typography--caption">';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `Aug 6, 2025, 1:50:00 PM PST` on a line of its own, with a narrow no-break space before AM/PM. */
const TIME = /(?:^|<br>)\s*([A-Z][a-z]{2}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d\d):(\d\d)(?:\s|&nbsp;|&#8239;)([AP])M ([A-Z]{2,5})<br>/;
const CHAT_LINK = /https:\/\/gemini\.google\.com\/app\/([0-9a-z_-]+)/i;
const SPACE = "(?:\\s|&nbsp;)+";
const KIND = new RegExp(`^(Prompted|Live Prompt|Cleared previous feedback|Created Gemini Canvas titled)(?:${SPACE}|(?=<br>)|$)`);

interface GeminiRecord {
  chatId: string | null;
  time: string;
  scheduled: boolean;
  messages: ParsedMessage[];
}

/** MyActivity.html: one record per prompt, newest first, grouped into chats by the ID each one links to. */
export function parseGeminiActivity(html: string, warnings: Warnings): ParsedChat[] {
  const records: GeminiRecord[] = [];
  for (let at = html.indexOf(RECORD); at !== -1; ) {
    const next = html.indexOf(RECORD, at + RECORD.length);
    const r = parseRecord(html.slice(at, next === -1 ? undefined : next), warnings);
    if (r) records.push(r);
    at = next;
  }
  if (records.length === 0 && !html.includes(RECORD)) throw new Error("the Gemini activity file holds no records");
  // Oldest first; records of the same second keep the order they had in the file.
  records.reverse().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));

  const chats = new Map<string, GeminiRecord[]>();
  for (const r of records) {
    const id = r.chatId ?? `t${compact(r.time)}`;
    if (!r.chatId) warnings.add("NO_CHAT_ID", `gemini:${id}`);
    const chat = chats.get(id);
    if (chat) chat.push(r);
    else chats.set(id, [r]);
  }

  return [...chats].flatMap(([id, all]) => {
    const messages = mergeSameRole(all.flatMap((r) => r.messages));
    const first = all[0];
    if (!first || messages.length === 0) {
      warnings.add("EMPTY_CHAT", `gemini:${id}`);
      return [];
    }
    const title = all.flatMap((r) => r.messages).find((m) => m.role === "user" && m.text)?.text;
    return {
      sourceId: id,
      title: title ? truncate(title.replace(/\s+/g, " "), 80) : null,
      createdAt: first.time,
      updatedAt: all.at(-1)?.time ?? first.time,
      messages,
      grouping: first.chatId ? "source" : "inferred",
      scheduled: all.every((r) => r.scheduled),
      url: first.chatId ? `https://gemini.google.com/app/${id}` : null,
    };
  });
}

function parseRecord(html: string, warnings: Warnings): GeminiRecord | null {
  const start = html.indexOf(BODY);
  const end = html.lastIndexOf(SIDE);
  if (start === -1 || end < start) {
    warnings.add("BAD_RECORD");
    return null;
  }
  const body = html.slice(start + BODY.length, end).replace(/<\/div>\s*$/, "");
  const kind = KIND.exec(body)?.[1] ?? "";
  if (kind === "Cleared previous feedback") return skip(warnings, "FEEDBACK");
  if (kind === "Created Gemini Canvas titled") return skip(warnings, "CANVAS");

  const stamp = TIME.exec(body);
  const time = stamp && toUtc(stamp);
  if (!stamp || !time) return skip(warnings, "BAD_RECORD");
  // Takeout says PST all year and means it. Another label would be news.
  if (stamp[8] !== "PST") warnings.add("TIME_ZONE", `gemini:t${compact(time)}`);

  const caption = html.slice(html.indexOf(CAPTION, end));
  const prompt = parsePrompt(body.slice(0, stamp.index).replace(KIND, ""));
  const reply = htmlToMarkdown(body.slice(stamp.index + stamp[0].length));
  const id = compact(time);
  const messages: ParsedMessage[] = [];
  if (prompt.text || prompt.attachments.length > 0) {
    messages.push({ sourceId: `${id}:u`, role: "user", createdAt: time, text: prompt.text, attachments: prompt.attachments });
  }
  const made = Array.from({ length: prompt.generated }, () => named("Generated image"));
  if (reply || made.length > 0) {
    messages.push({ sourceId: `${id}:a`, role: "assistant", createdAt: time, text: reply, attachments: made });
  }
  return { chatId: CHAT_LINK.exec(caption)?.[1] ?? null, time, scheduled: kind === "Live Prompt", messages };
}

function skip(warnings: Warnings, code: string): null {
  warnings.add(code);
  return null;
}

/** The typed prompt, then lines Google adds after it: uploads, a recording, a count of images it made. */
function parsePrompt(html: string): { text: string; attachments: ParsedAttachment[]; generated: number } {
  const lines = html.split(/<br\s*\/?>/);
  const names: string[] = [];
  let generated = 0;
  // What the owner typed is escaped, so a real link can only be Google's. Work back from the end.
  for (; lines.length > 0; lines.pop()) {
    const line = (lines.at(-1) ?? "").trim();
    const link = /^(?:-(?:\s|&nbsp;)*)?<a\s[^>]*>([\s\S]*?)<\/a>$/.exec(line);
    const images = /^(\d+) generated images?\.$/.exec(line);
    if (link) {
      const name = htmlToText(link[1] ?? "");
      names.unshift(name === "Audio included." ? "Audio" : name || "File");
    } else if (images) generated = Math.min(Number(images[1]), 20);
    else if (line !== "" && !(names.length > 0 && /^Attached \d+ files?\.$/.test(line))) break;
  }
  return { text: htmlToText(lines.join("<br>")), attachments: names.map(named), generated };
}

const named = (name: string): ParsedAttachment => ({ name, type: null, size: null, text: null });

function toUtc([, mon = "", day, year, hour, minute, second, half]: RegExpExecArray): string | null {
  const month = MONTHS.indexOf(mon);
  if (month === -1) return null;
  const h = (Number(hour) % 12) + (half === "P" ? 12 : 0);
  return new Date(Date.UTC(Number(year), month, Number(day), h + 8, Number(minute), Number(second))).toISOString();
}

/** 2025-08-06T21:50:00.000Z → 20250806T215000Z */
const compact = (iso: string) => iso.replace(/[-:]|\.\d{3}/g, "");

/** A Gemini in Workspace chat; `number` comes from its file name. */
export function parseGeminiWorkspace(data: unknown, number: string, warnings: Warnings): ParsedChat | null {
  const id = `workspace:${number}`;
  if (!isRecord(data)) return skip(warnings, "BAD_CHAT");
  const messages: ParsedMessage[] = [];
  for (const turn of list(data.conversation_turns).flatMap(list).filter(isRecord)) {
    const user = isRecord(turn.user_turn) ? turn.user_turn : null;
    const system = isRecord(turn.system_turn) ? turn.system_turn : null;
    const from = user ?? system;
    if (!from) continue;
    const text = user
      ? clean(str(user.prompt))
      : list(from.text).filter(isRecord).map((t) => clean(str(t.data))).filter(Boolean).join("\n\n");
    if (!text) continue;
    messages.push({
      sourceId: `${messages.length}`,
      role: user ? "user" : "assistant",
      createdAt: isoTime(from.turn_last_modified),
      text,
      attachments: [],
    });
  }
  if (messages.length === 0) {
    warnings.add("EMPTY_CHAT", `gemini:${id}`);
    return null;
  }
  const times = messages.flatMap((m) => m.createdAt ?? []).sort();
  const createdAt = isoTime(data.creation_time) ?? times[0] ?? "1970-01-01T00:00:00.000Z";
  return {
    sourceId: id,
    title: clean(str(data.title)) || truncate((messages[0]?.text ?? "").replace(/\s+/g, " "), 80),
    createdAt,
    updatedAt: times.at(-1) ?? createdAt,
    messages: mergeSameRole(messages),
  };
}
