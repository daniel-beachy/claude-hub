#!/usr/bin/env node
// Writes a larger made-up corpus in each source's real format, for search speed
// and charts. Seeded: the same seed always gives the same files. Never commit
// the output; tests and local tries build it when they need it.
//
//   node scripts/gen-fixtures.ts <folder> [--seed 1] [--chats 300]
//
// The folder gets claude-ai/ (one export), gemini/Takeout/ and claude-code/projects/.
// People, places and numbers are fictional, as in fixtures/README.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

interface Topic {
  area: string;
  /** Share of chats early and late in the period, so charts over time have a shape. */
  weight: [number, number];
  subjects: string[];
  questions: string[];
  facts: string[];
}

const TOPICS: Topic[] = [
  {
    area: "cooking",
    weight: [3, 1],
    subjects: ["sourdough starter", "rye loaf", "lentil stew", "cast iron pan", "pickled onions"],
    questions: ["Why is my {s} turning out so dense?", "How long does a {s} keep in the fridge?", "What should I change about my {s} for a cold kitchen?"],
    facts: ["Lower the hydration by five percent and watch the dough, not the clock.", "Salt slows fermentation, so add it after the first rest.", "A cold kitchen can double the proofing time.", "Season the pan with a very thin layer of oil and heat it slowly."],
  },
  {
    area: "cycling",
    weight: [2, 2],
    subjects: ["gravel bike", "bike tent", "pannier rack", "Larkspur Coast route", "dynamo light"],
    questions: ["Which {s} makes sense for a week of touring?", "What breaks first on a {s}?", "How do I pack a {s} for rain?"],
    facts: ["Forty millimetre tires roll well on the coast road and still handle gravel.", "Port Wren has the last bike shop before Saltmarsh.", "Keep weight low and close to the frame.", "The Gull Point ferry takes bikes but not trailers."],
  },
  {
    area: "homelab",
    weight: [1, 3],
    subjects: ["Proxmox cluster", "NAS backup", "VLAN setup", "reverse proxy", "mini PC"],
    questions: ["How should I set up a {s} at home?", "My {s} stopped working after an update. Where do I look?", "Is a {s} worth it for one person?"],
    facts: ["Test a restore before trusting any backup.", "Put the management interface on its own network.", "Snapshots aren't backups: they live on the same disk.", "Read the journal from the last boot first."],
  },
  {
    area: "coding",
    weight: [1, 4],
    subjects: ["Rust borrow checker", "SQLite query plan", "Python script", "regular expression", "unit test"],
    questions: ["Can you explain the {s} with an example?", "Why is my {s} so slow?", "How do I debug a {s} that only fails sometimes?"],
    facts: ["Add an index on the column you filter by, then compare the plans.", "A lifetime names how long a reference stays valid.", "Seed the random generator so that a failure repeats.", "Measure before changing anything."],
  },
  {
    area: "finances",
    weight: [2, 2],
    subjects: ["Freedonia tax form", "car loan", "index fund", "household budget", "travel insurance"],
    questions: ["Does it make sense to change my {s} this year?", "What am I missing about my {s}?", "How do I compare two offers for a {s}?"],
    facts: ["Compare the total cost, not the monthly payment.", "Freedonia's made-up deadline is the last day of Marchuary.", "Fees matter more than last year's return.", "Keep three months of costs in cash first."],
  },
  {
    area: "career",
    weight: [2, 1],
    subjects: ["performance review", "conference talk", "team meeting", "job description", "project proposal"],
    questions: ["How do I prepare for a {s}?", "Can you tighten this {s} for me?", "What makes a {s} land badly?"],
    facts: ["Start with the decision you need from them.", "Name one result per paragraph, with a number.", "Send the agenda a day ahead and cut it in half.", "Practice the first minute until it's boring."],
  },
  {
    area: "garden",
    weight: [3, 1],
    subjects: ["tomato seedling", "compost heap", "raised bed", "apple tree", "rain barrel"],
    questions: ["Why is my {s} doing so badly?", "When should I start a {s} in a wet spring?", "How big should a {s} be for two people?"],
    facts: ["Yellow lower leaves usually mean too much water.", "Turn the heap when it cools down.", "Prune in late winter, before the buds swell.", "Mulch keeps the soil even through a dry week."],
  },
  {
    area: "learning",
    weight: [1, 2],
    subjects: ["Esperanto", "music theory", "chess opening", "watercolor", "statistics"],
    questions: ["What's the fastest way to learn {s}?", "Can you quiz me on {s}?", "I forgot most of my {s}. Where do I restart?"],
    facts: ["Twenty minutes a day beats three hours on Sunday.", "Explain it out loud to find the gaps.", "Go back to the last chapter that felt easy.", "Copy a master before inventing anything."],
  },
];

const FOLLOW_UPS = ["Can you give me the short version?", "What would you do first?", "And if that doesn't work?", "How much time will that take?", "Is there a cheaper way?"];
const DECISIONS = ["I'm going with that.", "Let's do the first option.", "I decided to keep it simple."];
const DEFERRALS = ["Let me check that and come back to this.", "I'll try it next week.", "I'll think about it."];
const ENDINGS = ["Perfect, thanks!", "That's all, thank you.", "Great, that works."];

export interface GeneratedChat {
  source: "claude_ai" | "gemini" | "claude_code";
  sourceId: string;
  area: string;
  title: string;
  /** Alternating: the owner's message, then the reply. */
  turns: { at: number; prompt: string; reply: string }[];
}

/** mulberry32: small, fast and the same everywhere. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONTHS = 18;
const END = Date.UTC(2026, 11, 1);
const DAY = 86_400_000;

export function generateChats(seed = 1, count = 300): GeneratedChat[] {
  const next = random(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const start = END - MONTHS * 30.4 * DAY;
  const chats: GeneratedChat[] = [];
  for (let i = 0; i < count; i++) {
    const age = i / Math.max(1, count - 1);
    const weights = TOPICS.map((t) => t.weight[0] * (1 - age) + t.weight[1] * age);
    let roll = next() * weights.reduce((a, b) => a + b, 0);
    let chosen = 0;
    while (chosen < TOPICS.length - 1 && roll >= (weights[chosen] ?? 0)) roll -= weights[chosen++] ?? 0;
    const topic = TOPICS[chosen] as Topic;
    const subject = pick(topic.subjects);
    const question = pick(topic.questions).replace("{s}", subject);
    let at = Math.floor((start + age * (END - start - 3 * DAY) + next() * 2 * DAY) / 1000) * 1000;
    const turns: GeneratedChat["turns"] = [];
    const length = 1 + Math.floor(next() ** 2 * 9);
    for (let n = 0; n < length; n++) {
      const last = n === length - 1;
      const prompt = n === 0 ? question : last ? pick(next() < 0.5 ? ENDINGS : next() < 0.5 ? DECISIONS : DEFERRALS) : pick(FOLLOW_UPS);
      const facts = Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(topic.facts));
      const reply = [
        `${n === 0 ? `On the ${subject}` : "In short"}: ${facts.join(" ")}`,
        ...(next() < 0.3 ? [facts.map((f, k) => `${k + 1}. ${f}`).join("\n")] : []),
        ...(next() < 0.25 ? [`Want me to write up a plan for the ${subject}?`] : []),
      ].join("\n\n");
      turns.push({ at, prompt, reply });
      at += Math.floor(60 + next() * 900) * 1000;
    }
    const share = next();
    const source = share < 0.6 ? "claude_ai" : share < 0.85 ? "gemini" : "claude_code";
    const n = i.toString(16).padStart(12, "0");
    const sourceId = source === "gemini" ? `6e${i.toString(16).padStart(14, "0")}` : `${source === "claude_ai" ? "6c" : "6d"}000000-0000-4000-8000-${n}`;
    chats.push({ source, sourceId, area: topic.area, title: `${subject[0]?.toUpperCase()}${subject.slice(1)}`, turns });
  }
  return chats;
}

/** Write the corpus and return what's in it. */
export function writeCorpus(dir: string, seed = 1, count = 300): GeneratedChat[] {
  const chats = generateChats(seed, count);
  const of = (s: GeneratedChat["source"]) => chats.filter((c) => c.source === s);
  writeClaude(join(dir, "claude-ai"), of("claude_ai"));
  writeGemini(join(dir, "gemini", "Takeout", "My Activity", "Gemini Apps"), of("gemini"));
  writeCode(join(dir, "claude-code", "projects"), of("claude_code"));
  return chats;
}

const iso = (ms: number) => new Date(ms).toISOString();
/** The reply lands this long after the prompt where a source records both times. */
const REPLY = 20_000;

function save(path: string, body: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
}

function writeClaude(dir: string, chats: GeneratedChat[]): void {
  const parts = ["conversations-000", "projects-000"];
  save(
    join(dir, "manifest-6a000000-0000-4000-8000-000000000001-1796115600-0c0c0c0c-2026-12-01-09-00-00.json"),
    JSON.stringify({
      version: "1.0",
      created_at: "2026-12-01T09:00:00.000000+00:00",
      total_files: parts.length,
      data_files: parts.map((p, i) => ({
        batch_index: i,
        part: 0,
        category: p.replace("-000", ""),
        filename: `${p}.zip`,
        export_url: `https://example.com/made-up-export/${p}`,
      })),
    }),
  );
  const conversations = chats.map((c) => {
    const id = (n: number) => `${c.sourceId.slice(0, 24)}${n.toString(16).padStart(3, "0")}${c.sourceId.slice(27)}`;
    const message = (n: number, sender: string, at: number, text: string) => ({
      uuid: id(n),
      text,
      content: [{ type: "text", text, citations: [], start_timestamp: null, stop_timestamp: null, flags: null }],
      sender,
      created_at: iso(at),
      updated_at: iso(at),
      attachments: [],
      files: [],
      parent_message_uuid: n === 1 ? "00000000-0000-4000-8000-000000000000" : id(n - 1),
    });
    return {
      uuid: c.sourceId,
      name: c.title,
      summary: "",
      created_at: iso(c.turns[0]?.at ?? END),
      updated_at: iso(c.turns[0]?.at ?? END),
      account: { uuid: "a0000000-0000-4000-8000-000000000001" },
      chat_messages: c.turns.flatMap((t, i) => [
        message(2 * i + 1, "human", t.at, t.prompt),
        message(2 * i + 2, "assistant", t.at + REPLY, t.reply),
      ]),
    };
  });
  save(join(dir, "conversations-000", "conversations.json"), JSON.stringify(conversations));
  save(
    join(dir, "projects-000", "projects", "6b000000-0000-4000-8000-000000000001.json"),
    JSON.stringify({ uuid: "6b000000-0000-4000-8000-000000000001", name: "Garden", description: "", prompt_template: "", created_at: iso(END - 400 * DAY), updated_at: iso(END - 400 * DAY), docs: [] }),
  );
}

const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pst(ms: number): string {
  const d = new Date(ms - 8 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = d.getUTCHours();
  return `${NAMES[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${h % 12 || 12}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}\u202f${h < 12 ? "AM" : "PM"} PST`;
}

function writeGemini(dir: string, chats: GeneratedChat[]): void {
  const column = "content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1";
  const records = chats
    .flatMap((c) => c.turns.map((t) => ({ ...t, link: `https://gemini.google.com/app/${c.sourceId}` })))
    .sort((a, b) => b.at - a.at)
    .map((t) => {
      const reply = t.reply
        .split("\n\n")
        .map((p) =>
          /^1\. /.test(p)
            ? `<ol>${p.split("\n").map((l) => `<li>${escapeHtml(l.replace(/^\d+\. /, ""))}</li>`).join("")}</ol>`
            : `<p>${escapeHtml(p)}</p>`,
        )
        .join("\n");
      return `<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid"><div class="header-cell mdl-cell mdl-cell--12-col"><p class="mdl-typography--title">Gemini Apps<br></p></div><div class="${column}">Prompted&nbsp;${escapeHtml(t.prompt)}<br>${pst(t.at)}<br>${reply}<br></div><div class="${column} mdl-typography--text-right"></div><div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;Gemini Apps<br><b>Details:</b><br>&emsp;${t.link}: <a href="${t.link}">${t.link}</a><br></div></div></div>`;
    });
  save(
    join(dir, "MyActivity.html"),
    `<html><head><title>My Activity</title></head><body><div class="mdl-grid">${records.join("")}</div></body></html>`,
  );
}

function writeCode(root: string, chats: GeneratedChat[]): void {
  mkdirSync(root, { recursive: true });
  for (const c of chats) {
    const lines: object[] = [{ type: "custom-title", customTitle: c.title, sessionId: c.sourceId }];
    let parentUuid: string | null = null;
    c.turns.forEach((t, i) => {
      for (const [type, at, content] of [
        ["user", t.at, t.prompt],
        ["assistant", t.at + REPLY, [{ type: "text", text: t.reply }]],
      ] as const) {
        const uuid = `${type[0]}${i}`;
        lines.push({ type, uuid, parentUuid, isSidechain: false, sessionId: c.sourceId, timestamp: iso(at), cwd: `/Users/sam/projects/${c.area}`, gitBranch: "main", message: { role: type, content } });
        parentUuid = uuid;
      }
    });
    save(join(root, `-Users-sam-projects-${c.area}`, `${c.sourceId}.jsonl`), `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { seed: { type: "string", default: "1" }, chats: { type: "string", default: "300" } },
  });
  const [dir] = positionals;
  if (!dir) {
    console.error("Usage: node scripts/gen-fixtures.ts <folder> [--seed 1] [--chats 300]");
    process.exit(2);
  }
  const chats = writeCorpus(dir, Number(values.seed), Number(values.chats));
  console.log(`${chats.length} chats, ${chats.reduce((n, c) => n + c.turns.length * 2, 0)} messages in ${dir}`);
}
