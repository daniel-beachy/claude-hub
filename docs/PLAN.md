# Claude Hub: plan

2026-12-20, approved by the owner the same day · The agreed design and build plan for Claude Hub: one local, searchable archive of the owner's AI chats (claude.ai, Gemini, Claude Code), an MCP server over it and over his notes, open loops, and chat analyses. Build from this file. It ends with a queue of work items sized for one cloud run each.

## 1. What we're building

A local hub on the owner's Mac that:

1. **Archives his chats** from three sources into one SQLite database, keeping the raw exports untouched:
   - **claude.ai**, from the account export (a folder of ZIPs; manual, about monthly).
   - **Gemini**, from a one-time Google Takeout ZIP (about a year of Gemini Pro).
   - **Claude Code sessions**, read straight from the Mac's local transcripts. Only the conversation text, never tool calls or tool output.
2. **Searches them** well: full-text search with snippets, filters by source, date, project and role. This comes first, because the claude.ai search "is terrible" and everything else builds on it.
3. **Runs an MCP server** so any Claude session can search and read the chats, and also search the owner's two note stores (his brain repo and his Obsidian vault).
4. **Finds open loops**: chats he left mid-thread. Simple rules narrow the list, a Claude session judges each candidate, and he marks each one done, keep or drop.
5. **Analyzes the chats** over time: decisions he made vs advice he got, topics over time, questions he keeps asking, and ideas that never got saved anywhere.
6. **Helps manage his Claude setup** (read-only, see §12): an inventory of project instructions, CLAUDE.md files and notes, with drift checks.
7. **Backs itself up** to iCloud Drive on a schedule and reminds him when the claude.ai export is stale.

It runs as a local server plus a React dashboard, later wrapped in a small Mac app, copying Finance Hub's pattern (`~/projects/finance-hub/docs/APP.md`).

### Agreed with the owner (2026-12-20)

- Public GitHub repo, `daniel-beachy/claude-hub`, with made-up chats only. A commit guard blocks real data.
- Claude Code sessions are included: the human's messages and Claude's text replies only.
- Search ships first; open loops second; analyses third.
- Open loops: rules first, then a Claude session judges, then the owner decides.
- Build runs in the cloud Dec 26 to Jan 2 on fixtures; nothing touches real data until he's back.
- Chat text only: no uploaded files, artifacts' contents, images or tool output.
- Free only. Claude judging uses his Claude plan through a normal session, never a paid API key.

### Out of scope

- Any write back to claude.ai or Gemini (no moving, renaming or deleting chats there).
- Full Claude Code transcripts, subagent transcripts, thinking blocks, tool calls and results.
- Embeddings or search by meaning (a possible later item, §11).
- Phone access.
- Scheduled-task health: that's Mac Hub's job.

## 2. Facts the design depends on

Checked 2026-12-19/20. "Unverified" means the real file hasn't been seen yet; the importers must be tolerant and the format check (Q-REAL) settled it for both exports.

- **claude.ai export** (verified on a real export, 2026-12-20; full shape in `docs/formats/claude-ai.md`): Settings > Privacy > Export data, web or desktop only. The email leads to a `manifest-*.json` that lists one ZIP per category and part, `<category>-<part>.zip` (`light_metadata`, `projects`, `memories`, `feedback`, `reflections`, `frames`, `claude_code_cloud`, `conversations`), each with a private link that expires after about 24 hours. What matters for the importer:
  - `conversations.json` is an array of chats with `uuid`, `name`, `summary`, `created_at`, `updated_at`, `account`, `chat_messages[]`. **There is no project field**, no read status and no archived or starred flag.
  - Messages carry `uuid`, `parent_message_uuid`, `sender` `human|assistant`, `text`, `content[]`, `created_at`, `updated_at`, `attachments[]`, `files[]`. A root's parent is `00000000-0000-4000-8000-000000000000`; an edited first message gives several roots. The newest leaf is always the last message in the file. About 1 chat in 20 has branches.
  - **Use `content[]`, not `text`:** the flat `text` holds "This block is not supported on your current device yet." placeholders wherever a tool ran.
  - **`updated_at` can't be trusted:** in almost half the chats it's older than the last message, and in a third it's at least a day newer.
  - Block types: `text`, `thinking` (text blank, only short `summaries`), `tool_use`, `tool_result`, `injected_prompt_block` (system text added to the owner's messages), `image`, `document`, and rarely `flag` and `voice_note`.
  - Every non-empty chat ends on an assistant message. A reply that never came is an assistant message with no text.
  - Projects are one file each, `projects/<uuid>.json`, with `prompt_template` (the instructions) and `docs[]`. Uploaded files are names only; `attachments[]` has the extracted text, often with a blank name (pasted text).
- **Gemini Takeout** (verified on a real Takeout, 2026-12-23; full shape in `docs/formats/gemini.md`): takeout.google.com > My Activity > Gemini Apps. Dan's came as HTML only; the importer reads HTML and nothing else. What matters for the importer:
  - `Takeout/My Activity/Gemini Apps/MyActivity.html` holds one record per action, newest first. Uploaded files sit beside it, named `<name>-<16 hex>.<ext>`, mostly voice recordings and screenshots. The ZIP also holds the rest of his Google data (Search, Maps, YouTube…): read only the Gemini paths.
  - **Records carry their chat's ID** in the caption's Details, as a `https://gemini.google.com/app/<hex>` link, so chats come from the source, not from grouping by time. Grouping by a 45-minute gap would have mixed separate chats in about 690 places, because chats overlap in time. A few records list several links; the first is the record's own.
  - Kinds of record, by the body's first words: `Prompted` (the prompt, then the reply as HTML), `Live Prompt` (a scheduled action), `Cleared previous feedback` and `Created Gemini Canvas titled` (no chat link; skipped). A few prompts start with neither word.
  - Times read like `Aug 6, 2025, 1:50:00 PM PST`, with a narrow no-break space before AM/PM. **Every time says PST, even in summer, and it is fixed UTC−8**, checked against screenshot file names.
  - Some replies are empty. Uploads show as `Attached N file(s).` and a list of links before the time, a voice recording as an `Audio included.` link, and `1 generated image.` when Gemini made one.
  - `Takeout/Gemini in Workspace/Conversation History/conversation_<number>.txt`: a few JSON chats from Gemini in Workspace, with a title and turns.
- **Claude Code transcripts** (verified on the Mac, keys only): `~/.claude/projects/<dir>/<sessionId>.jsonl`, one JSON object per line. Several project dirs are symlinks to the same place, so dedupe by real path and session ID. Lines of `type` `user` and `assistant` carry `uuid`, `parentUuid`, `sessionId`, `timestamp`, `cwd`, `gitBranch`, `isSidechain`, `message.content` (a string, or blocks of `text`, `thinking`, `tool_use`, `tool_result`, `image`). Newer lines carry `origin.kind`: `human`, `peer` (another session), `task-notification`, `auto-continuation`. Skip `isMeta`, `isCompactSummary`, `isSidechain`, tool results and thinking. User text may contain `<system-reminder>`, `<scheduled-task>`, `<cross-session-message>` and similar tags. Titles come from `custom-title` lines (`customTitle`) and from the desktop app's records. About 190 sessions back to 2026-10-16, about 16 MB of text. The desktop app's transcripts are exempt from the 30-day cleanup by default.
- **Desktop app session records** (verified, keys only): `~/Library/Application Support/Claude/claude-code-sessions/<a>/<b>/local_<id>.json` with `sessionId`, `cliSessionId` (matches the transcript's `sessionId`), `cwd`, `createdAt`, `lastActivityAt`, `title`, `isArchived`, `model`.
- **Scale:** about 310 claude.ai chats and 2,400 messages in December 2026: 35 MB of JSON, but only 3.5 MB of message text. Gemini: about 8,800 records from March 2025 to November 2026, making about 2,500 chats; a 65 MB HTML file. Small enough that SQLite FTS5 on one file is plenty.
- **SQLite:** Node 26's built-in `node:sqlite` (SQLite 3.55) has FTS5, `bm25()`, `snippet()` and the `trigram` tokenizer. Checked on the Mac.

## 3. Architecture

Copy Finance Hub and Travel Hub: npm workspaces, TypeScript, Node 22.18+ (the cloud has 22, the Mac 26; CI tests 22, 24 and 26), no build step for server code (Node runs `.ts` directly with type stripping), Vitest, Biome.

```
packages/
  core/     importers, database, search, loops, analyses, Hono API createApp(deps), MCP tools
  server/   the `ch` CLI, node:sqlite driver, MCP stdio server, backup, launchd, Mac app (later)
  web/      React dashboard (Vite, Tailwind, React Router, TanStack Query)
fixtures/   made-up exports in each source's real format (see §9)
docs/       PLAN.md, CLOUD.md, qa/, formats/ (shape reports, never content)
```

- **One API, three callers:** the dashboard, the MCP server and the CLI all call functions in `core`. MCP tools are thin wrappers.
- **SQL driver seam:** `core` talks to a small `SqlDriver` interface (`exec`, `all`, `get`, `run`, `transaction`). `server` implements it with `node:sqlite`. Tests use the same driver on `:memory:`. This keeps a later public demo (sql.js in the browser) possible without rewriting queries.
- **Clock and paths come in through `deps`,** so tests pin "now" and point at temp folders.
- **Server:** `127.0.0.1` only, port 5230 (5231 for Vite's dev server; 5220 is taken by another of the owner's hubs). The API rejects requests whose `Host` or `Origin` isn't localhost.

### Where things live on disk (the owner's Mac)

- **Data folder:** `$CLAUDE_HUB_DATA`, default `~/Library/Application Support/claude-hub/`. The owner may point it into his private brain repo (gitignored there), as Finance Hub does; decided at install (§12).
  - `hub.sqlite`: the database.
  - `raw/claude-ai/`, `raw/gemini/`: export ZIPs exactly as downloaded, never modified, deduped by hash. For a Google Takeout, by default only its Gemini part, copied into a new ZIP (§12.5). A claude.ai export is a folder named by its manifest's date holding every ZIP under its own name, plus the manifest **with its `export_url` links removed**; a Takeout ZIP is `<YYYY-MM-DD>-<sha256 first 12>.zip`.
  - `config.json`: `notes` (note roots), `hiddenProjects`, `hiddenChats`, `areas`, `takeout.keep`, `setup`, `backupFolder`, `downloads` (the folder to watch).
  - `logs/`.
- **Claude Code transcripts** are read in place, never copied whole. The database keeps their text.
- **Backups:** `ch backup` writes a dated ZIP of `hub.sqlite` (via `VACUUM INTO`) plus any raw files not yet backed up to `~/Library/Mobile Documents/com~apple~CloudDocs/Backups/claude-hub/`. The database goes into `hub-<day>.zip`; raw files go into `raw/` beside it, once each. Keep the newest 14 days there are, and the first of each month. Each backup is checked by reopening it and counting rows.

### Privacy rules for a public repo

- Nothing real ever enters the repo: no exports, transcripts, databases, chat text, titles, project names, or shape reports that include values. Fixtures are made up, with obviously fictional people and topics.
- `.gitignore` blocks `*.sqlite`, `*.db`, `*.zip` and `*.jsonl` outside `fixtures/`, plus the exports' own file names (`manifest-*.json`, `conversations.json` and so on), and the pre-commit hook refuses the same. CI runs the same check (`npm run guard`).
- `ch shape <path>` prints only key paths, types and counts, never values. Keys that aren't plain identifiers print as `<key>` and IDs or names in file paths are masked, because some objects are keyed by a project's ID. It doesn't look inside tool `input`, `meta`, `structured_content` or `display_content`: their keys name the owner's connected tools. Its output may be committed under `docs/formats/` to record a real format.
- Logs and error messages never print message text, only IDs and counts.
- Agents that run on real data do so from the owner's Mac. Cloud runs never see real data.

## 4. Data model

SQLite, one file, migrations in `core/src/db/migrations/NNN-name.sql`, applied in order and recorded in `schema_migrations`. Times are ISO 8601 UTC strings. IDs are text.

```sql
-- One row per import of a file or a transcript scan.
import_run (
  id TEXT PRIMARY KEY,              -- ULID
  source TEXT NOT NULL,             -- 'claude_ai' | 'gemini' | 'claude_code'
  input TEXT NOT NULL,              -- raw file name, or 'scan'
  input_sha256 TEXT,
  exported_at TEXT,                 -- when the source made the export; orders imports
  complete INTEGER NOT NULL DEFAULT 0, -- held every chat, so a missing one is gone
  started_at TEXT NOT NULL, finished_at TEXT,
  chats_new INTEGER, chats_updated INTEGER, chats_gone INTEGER, messages_new INTEGER,
  warnings TEXT                     -- JSON array of {code, count, example_id}; never content
);

project (
  id TEXT PRIMARY KEY,              -- '<source>:<source_id>'
  source TEXT NOT NULL, source_id TEXT NOT NULL,
  name TEXT NOT NULL, description TEXT, instructions TEXT,
  created_at TEXT, updated_at TEXT
);

chat (
  id TEXT PRIMARY KEY,              -- '<source>:<source_id>'
  source TEXT NOT NULL, source_id TEXT NOT NULL,
  title TEXT, summary TEXT,         -- summary: claude.ai's own, when the export has one
  project_id TEXT REFERENCES project(id),
  project_link TEXT,                -- NULL | 'inferred' | 'owner' (see the project rule below)
  content_hash TEXT NOT NULL,       -- of title + cleaned messages; decides "changed"
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,   -- last message time
  message_count INTEGER NOT NULL, char_count INTEGER NOT NULL,
  grouping TEXT NOT NULL DEFAULT 'source',  -- 'source' | 'inferred' (a Gemini record with no chat link)
  scheduled INTEGER NOT NULL DEFAULT 0, -- only scheduled prompts: never an open loop
  cwd TEXT, git_branch TEXT,        -- Claude Code only
  url TEXT,                         -- e.g. https://claude.ai/chat/<uuid>
  archived INTEGER NOT NULL DEFAULT 0,
  first_run TEXT NOT NULL, last_seen_run TEXT NOT NULL,
  gone_at TEXT                      -- set when a newer full export no longer has it
);

message (
  rid INTEGER PRIMARY KEY,          -- the FTS rowid; VACUUM may renumber an implicit one
  id TEXT NOT NULL UNIQUE,          -- '<chat id>:<source message id or seq>'
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,             -- 0-based order within the chat's main branch
  role TEXT NOT NULL,               -- 'user' | 'assistant' | 'agent' (peer/task notes in Code)
  created_at TEXT,
  text TEXT NOT NULL,               -- cleaned plain text / Markdown
  char_count INTEGER NOT NULL,
  attachment_names TEXT,            -- JSON array of file names, if any
  UNIQUE (chat_id, seq)
);

-- Text extracted from attachments by claude.ai (file contents it shows the model).
attachment (
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  file_name TEXT, file_type TEXT, size INTEGER, extracted_text TEXT
);

-- Full-text index over message text, chat titles and attachment text.
CREATE VIRTUAL TABLE message_fts USING fts5(
  text, title, attachments, tokenize='porter unicode61 remove_diacritics 2'
);  -- rowid = message.rid; the importer inserts, a trigger deletes with the message

-- Notes from the brain and the vault, re-indexed by `ch index-notes`.
note (
  rid INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,            -- '<store>:<path relative to root>'
  store TEXT NOT NULL,              -- 'brain' | 'vault'
  title TEXT, mtime TEXT NOT NULL, text TEXT NOT NULL
);
CREATE VIRTUAL TABLE note_fts USING fts5(title, text, content='note', content_rowid='rid',
  tokenize='porter unicode61 remove_diacritics 2');

-- Open loops: one row per chat that rules flagged or a person/agent judged.
loop (
  chat_id TEXT PRIMARY KEY REFERENCES chat(id) ON DELETE CASCADE,
  rule_score REAL NOT NULL, rule_reasons TEXT NOT NULL,   -- JSON array of rule codes
  rules_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate',  -- candidate | open | done | keep | dropped
  summary TEXT,                     -- one line: what was left hanging
  next_step TEXT,                   -- one line: what would close it
  judged_by TEXT, judged_at TEXT,   -- 'claude' | 'owner'
  decided_by TEXT, decided_at TEXT  -- owner's final call
);

-- Labels for analyses and routing. Many per chat.
label (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,               -- 'area' | 'topic' | 'decision' | 'advice' | 'question' | 'idea' | 'saved'
  value TEXT NOT NULL,              -- e.g. area slug, topic, or a one-line decision
  message_id TEXT,                  -- evidence
  added_by TEXT NOT NULL,           -- 'rules' | 'claude' | 'owner'
  confidence REAL, created_at TEXT NOT NULL
);

setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);   -- JSON values
```

Rules for the importers:

- **Idempotent:** importing the same file twice changes nothing. A chat is rewritten, and counted as updated, only if its `content_hash` changed. Never compare the source's `updated_at` (§2). Its messages are replaced as a whole inside one transaction, and FTS rows with them.
- **One export, many ZIPs:** `ch import <folder>` reads the manifest and treats all its parts as one import. A listed file that's missing gives a `MISSING_PART` warning. ZIPs without a manifest import too, as an incomplete export.
- **Categories:** `conversations` and `projects` are imported. `memories` and `claude_code_cloud` routines are only read by the Setup inventory (Q13). The rest (`light_metadata` with sign-in history and email, `feedback`, `reflections`, `frames`, cloud session transcripts) is kept in `raw/` and never parsed into the database.
- **Gone chats:** after a complete claude.ai export (manifest present, every `conversations` part there), chats from earlier exports that are missing get `gone_at`, never deleted. Same for Code sessions whose transcript file disappeared.
- **Branches (claude.ai edits, Code rewinds):** if messages carry parent IDs, keep the main branch: the path from the root to the newest leaf. Record the count of dropped branch messages as a warning. If there are no parent IDs, keep source order. A parent ID that isn't in the chat marks a root; there can be several.
- **Project of a claude.ai chat (inferred):** the export doesn't say. The best clue is the `injected_prompt_block` with `injection_source` `memory_block_head`: it lists memory files, with other projects collapsed (`/projects/<uuid>/`) and at most one expanded (`/projects/<uuid>/some-file.md`). Exactly one expanded project means `project_id` = that project, `project_link = 'inferred'`. This covers only about 1 chat in 8 of the real export; the rest get `project_id` NULL. An optional `project-map.json` in the data folder (`{"<chat uuid>": "<project uuid>"}`) sets `project_link = 'owner'` and wins.
- **Empty messages:** a message with no text and no attachment or file is skipped, before roles and endings are worked out.
- **Text cleaning:** claude.ai: join the `text` blocks of `content[]` and drop every other type, including unknown ones; `injected_prompt_block` must never be stored or indexed. Keep artifact titles as a one-line marker (`[Artifact: title]`, from an `artifacts` tool's `input.title`). Name a nameless attachment `Pasted text` and a nameless image `Image`. Code: strip `<system-reminder>…</system-reminder>` and similar harness tags; keep `<scheduled-task>` prompts as the opening user message, role `user`; messages from `origin.kind` `peer` or `task-notification` get role `agent`. Gemini: HTML to Markdown (headings, lists, tables, code, links; entities decoded), whitespace collapsed.
- **Gemini chats:** group records by the chat ID in their first `gemini.google.com/app/` link; chat ID = `gemini:<that id>`, messages in time order. A prompt record with no link becomes a chat of its own, `gemini:t<its UTC time>`, `grouping = 'inferred'`, with a `NO_CHAT_ID` warning. Title = the first prompt without "Prompted ", trimmed to 80 characters. Skip `Cleared previous feedback` and Canvas records (warnings `FEEDBACK` and `CANVAS`). A chat made only of `Live Prompt` records is a scheduled action: never a loop candidate. Attachment names are the link texts; a recording is `Audio`. Workspace chats: `gemini:workspace:<number>`.
- **Merging:** after skipping lines, consecutive messages with the same role are joined with a blank line (a Claude Code turn often has text, then tool calls, then more text).
- **Errors:** a bad record is skipped with a warning code; a file that can't be read at all fails the run without touching the database.

## 5. Commands (`ch`)

```
ch import <path...>        # ZIP, folder or file; detects the source; copies ZIPs into raw/
ch scan-code               # incremental import of ~/.claude/projects (by file mtime and size)
ch sync                    # scan-code + import new export ZIPs found in the watched Downloads folder + index-notes + loop rules
ch shape <path>            # key paths, types and counts only, for format checks
ch index-notes             # (re)index brain and vault Markdown
ch search "<query>" [--source] [--since] [--until] [--project] [--limit]
ch show <chat id> [--from N] [--max-chars N]
ch loops [--status]        # list loops
ch backup                  # dated, verified backup to the backup folder
ch serve                   # API + dashboard on 127.0.0.1:5230
ch mcp                     # MCP server on stdio
ch stats                   # counts per source and month, last import per source, export age
ch install                 # Mac only: launchd jobs, MCP registration help, Mac app
```

All commands take `--data <dir>` (default `$CLAUDE_HUB_DATA` or the default folder) so tests and cloud runs use a temp folder.

## 6. Search

- Query syntax: plain words (all must match, prefix on the last word), `"exact phrase"`, `-exclude`, and `source:`, `project:`, `after:YYYY-MM-DD`, `before:YYYY-MM-DD`, `role:user|assistant` filters. The parser turns it into a safe FTS5 expression; user text never reaches FTS5 raw (quotes and operators are escaped).
- Results are grouped by chat: best `bm25` message per chat, with up to three snippets, the chat's title, source, date, project and message count. A small boost for title matches and for the owner's own messages.
- Pages: 20 per page, stable order.
- `search_notes` uses `note_fts` the same way and returns path, title and snippet.
- Acceptance: on the fixture corpus, each query in `fixtures/search-cases.json` returns its expected chat IDs in the top 3 (see §9).

## 7. MCP server

stdio, using `@modelcontextprotocol/sdk`. Tools return compact JSON plus a short text summary. Every list tool pages.

Read tools:

| Tool | Does |
|---|---|
| `overview` | Counts per source, date range, last import per source, export age with a nudge if over 30 days, open loop count |
| `search_chats` | §6 search; filters as arguments |
| `get_chat` | One chat as Markdown (`**You:**` / `**Claude:**` / `**Gemini:**`), paged by message range and a character budget |
| `list_chats` | By source, project, date range, sort by updated or size |
| `search_notes` | Brain and vault full-text search |
| `read_note` | One note by `store:path`; refuses anything outside the two roots and anything under the vault's `80 Private/` |
| `search_everything` | Chats and notes in one call, results grouped by kind |
| `open_loops` | Loops by status with summary and next step |
| `loop_candidates` | Next batch of rule candidates for a Claude judge: title, dates, first user message, last few messages, trimmed to a budget |
| `stats` | Chats and messages per month per source; labels per month |
| `setup_inventory` | §12.3: instruction files, project notes, claude.ai instructions against saved copies, memories, routines; flags what drifted |
| `sql` | Read-only SQL (`PRAGMA query_only`), row limit, for questions no tool fits |

Write tools (each recorded with who and when; none touch chat text):

| Tool | Does |
|---|---|
| `judge_loop` | Claude's verdict on a candidate: `open` or `done`, with summary and next step |
| `decide_loop` | The owner's call: `done`, `keep` or `dropped` (an agent uses it only when the owner says so in the session) |
| `label_chat` | Add a label (§4) with evidence |

**Hidden projects:** `config.json` `hiddenProjects` lists project names whose chats never come back through MCP (search, get, list, sql views). Most claude.ai chats have no known project (§4), so this alone can't hide a whole project: `hiddenChats` (chat IDs) does the rest, and `overview` says how many chats have no known project whenever `hiddenProjects` is set. The dashboard still shows them. The default is empty; the owner sets it at install (§12). Implemented as a SQL view `visible_chat` that every MCP query uses; `sql` runs against views only.

**MCP prompt:** `review_open_loops` explains to a Claude session how to judge candidates (§8) so a session or a scheduled task can run it with one line.

## 8. Open loops

Three stages, all re-runnable.

1. **Rules (local, deterministic, `rules_version` bumps when they change).** Score each chat over the last 18 months, ignoring chats under 2 messages and chats the owner already decided. Signals, each with a code and weight in one table:
   - `LAST_FROM_USER`: the chat ends on the owner's message with no reply. In claude.ai exports that's a final assistant message with no text (skipped on import).
   - `ENDS_WITH_OFFER`: Claude's last message ends with a question or offer to him ("want me to…", "should I…", "shall we…", a final `?`).
   - `DEFERRED`: the owner wrote "later", "tomorrow", "next week", "remind me", "I'll think about", "let me check", "come back to" in his last two messages.
   - `PLAN_UNSTARTED`: Claude's last message holds a numbered plan or checklist and the chat stopped there.
   - `OPEN_QUESTION`: the owner's last message asks something and the reply asks him for information back.
   - `NO_FOLLOW_UP`: no later chat shares the title's distinctive words (FTS on title terms).
   - `NOT_SAVED`: distinctive terms from the chat don't appear in the brain or vault (`note_fts`), when notes are indexed.
   - Damping: `ENDED_WITH_THANKS` ("thanks", "perfect", "done", "that's all" in the owner's last message, whatever Claude answers) lowers the score; very old chats decay.
   Chats above a threshold become `candidate`.
2. **Claude judges.** A Claude session calls `loop_candidates`, reads each excerpt (and `get_chat` if needed), and calls `judge_loop` with `open` or `done`, a one-line summary of what's hanging and a one-line next step. It uses the owner's plan through a normal session; no API key. When and how often this runs is set at install (likely folded into an existing weekly run).
3. **The owner decides** on the dashboard's Loops page or by telling a session: `done`, `keep` (still open, leave it listed) or `dropped`. Each row links to the chat (claude.ai URL; Code sessions show title, folder and date; Gemini shows the date).

Acceptance: on fixtures, every chat tagged `expect_loop: true` in `fixtures/expectations.json` becomes a candidate, and none tagged `false` do.

## 9. Fixtures

All made up, in each source's real (or best-known) format, under `fixtures/`. The cast is fictional: the owner is "Sam Rivera", with made-up projects (a sourdough starter, a bike trip on a fictional coast, a home lab, learning Rust, a tax question with made-up numbers). Never base a fixture on a real chat.

```
fixtures/
  README.md                      what each fixture tests, chat by chat
  claude-ai/
    export-2026-11-01/           an earlier full export: a manifest and one folder per ZIP
    export-2026-12-01/           a later one with two conversations parts: one chat updated, two new, one gone
      manifest-….json            lists the parts, with made-up links
      <category>-<part>/…        what's inside <category>-<part>.zip; tests zip these on the fly
  gemini/Takeout/My Activity/Gemini Apps/
    MyActivity.html              13 prompt records in 5 chats, plus a feedback and a Canvas record
    route-notes-….txt            an uploaded file, named as Takeout names them
  gemini/Takeout/Gemini in Workspace/Conversation History/
    conversation_….txt           one Workspace chat
  claude-code/
    projects/<dir>/<session>.jsonl     two sessions
    app-sessions/<a>/<b>/local_<id>.json
  notes/brain/…  notes/vault/…   (vault/80 Private, .trash, .obsidian must never be indexed)
  expectations.json              per-chat expected messages, roles, loop flags, labels, import counts
  search-cases.json              query → chats that must be found
```

These exist now (2026-12-20). Runs add cases as they need them, in the same style.

What the fixtures must cover (each a test):

- claude.ai: plain chat; chat in a project; chat with an attachment and extracted text; chat with an edited first message (two roots); injected prompt text that must never be indexed; a project known from the memory listing, and one that can't be known; a reply with no text; an `updated_at` older than the last message, and one that moves with no change; chat with tool-use blocks and an artifact; an empty chat; a chat updated between exports; a chat present only in the older export (gone); split exports (a second `conversations` part); an export with a listed part missing.
- Gemini: two chats whose prompts interleave in time (grouping by ID, not time); an HTML reply with lists and code; uploads and a voice recording; a record listing two chat links; an empty reply; a scheduled `Live Prompt`; feedback and Canvas records to skip; summer times labeled PST; a Workspace chat.
- Claude Code: a normal session with text, thinking, tool use and tool results (only text survives); `isMeta`, `isCompactSummary` and `isSidechain` lines; system-reminder tags inside user text; a `peer` message and a `task-notification`; a `custom-title` line; the same session reachable through a symlinked folder (the test creates the symlink); an app record giving the title.
- Open loops: at least 4 true loops (one per main signal) and 4 false (ended with thanks, answered, trivial, decided).
- Notes: a brain note and a vault note that "save" one chat's idea (so `NOT_SAVED` stays off for it), and the private note that must never appear.

A generator (`scripts/gen-fixtures.ts`, Q-FIXGEN) adds a larger corpus (about 300 chats over 18 months) for search speed and analysis charts; it's seeded so output is stable, and its output is not committed (built in tests).

## 10. Dashboard

Same stack and feel as Finance Hub: Vite, React, Tailwind, light and dark mode, 1440/1024/375 widths. Pages:

- **Search** (home): one box, filters as chips, results grouped by chat with snippets; keyboard friendly (`/` focuses, arrows move, Enter opens).
- **Chat:** the conversation, source badge, project, dates, "open in claude.ai" link, matched terms highlighted, loop and label controls.
- **Loops:** candidates and open loops with summary, next step and buttons (done, keep, drop).
- **Insights:** chats per month by source, topics over time, recurring questions, decisions list, unsaved ideas.
- **Imports:** last import per source, export age, warnings, and the steps for a new export.
- **Setup:** see §12.

## 11. Analyses

All read from `label`, so rules, Claude and the owner can each add labels and the views stay simple.

- **Topics over time:** `area` labels (the owner's brain areas: finances, career, relationships, …, from config) per chat. Rules first (keyword lists per area in config), then Claude labels what rules can't. Insights shows a stacked chart per month.
- **Decisions vs advice:** `decision` labels (he chose something: "going with", "I decided", "let's do") and `advice` labels (Claude recommended and he didn't confirm). Rules flag candidates; a Claude session confirms with `label_chat`.
- **Recurring questions:** cluster the owner's first messages by trigram similarity (local, deterministic); show clusters of 3+ with dates.
- **Unsaved ideas:** chats labeled `idea` with no matching brain or vault note (`NOT_SAVED` logic); a list he can work through.
- Later, maybe: local embeddings for search by meaning (free models, run on the Mac), if FTS proves not enough.

## 12. Settled with the owner

**Settled 2026-12-20: the owner approved the plan with defaults 1 to 4. Item 5 came up on 2026-12-23 and waits for him at install.** Defaults below let the build proceed; each is a config value or a late item, so a different answer is cheap.

1. **Where the data folder lives on his Mac.** Default `~/Library/Application Support/claude-hub/`; alternative: inside the brain repo, gitignored, like Finance Hub. Decided at install.
2. **Hidden projects.** Whether chats in a sensitive project are hidden from MCP. Default: nothing hidden; the mechanism is built either way.
3. **Setup management scope.** Default: read-only. A Setup page and `setup_inventory` MCP tool list every `CLAUDE.md` under `~/projects` and the brain, each vault project note's status and `updated`, claude.ai project instructions from the export compared with his saved copy, and memory files, and flag drift and stale entries. Changes stay with his sessions. Alternative: the hub also edits these files.
4. **When the Claude judge and the backup run.** Default: fold the loop review into an existing weekly run; backup daily via launchd. Decided at install, registered with Mac Hub.
5. **Open, decided at install: keep the whole Google Takeout ZIP in `raw/`, or only its Gemini part.** The Takeout holds all his chosen Google data (Search, Maps, YouTube history, contacts…), and `raw/` is backed up to iCloud. **Recommended, and the default the build uses: only the Gemini part.** `ch import` writes a new ZIP of the Gemini paths (`My Activity/Gemini Apps/` with its uploads, `Gemini in Workspace/`) to `raw/gemini/`, records the original ZIP's name and SHA-256, and never changes the original. The full Takeout already sits in his archive on Svalbard, and the hub never reads the other folders, so copying them would only spread more personal data into iCloud. Config: `takeout.keep: "gemini" | "whole"`. The size barely differs (the Gemini uploads, mostly voice recordings, are most of the ZIP), so the choice is about privacy, not space.

## 13. Milestones

Each ends at a checkpoint the owner can try. Cloud items (§14) build M1 to M4 on fixtures; M5 needs the owner and his Mac.

- **M1 Archive and search:** three importers, database, `ch` CLI search, format shape tool. Check: `ch import` on every fixture, `ch search` passes all search cases.
- **M2 MCP:** MCP server with read tools and hidden projects; notes search. Check: an MCP client test lists tools and runs each against the fixture database.
- **M3 Dashboard:** Search, Chat and Imports pages. Check: the dashboard on fixture data at three widths in both modes; tests for the API.
- **M4 Open loops and analyses:** rules, judge and decide tools, Loops and Insights pages, Setup inventory if §12.3 stays read-only.
- **M5 Real data (owner present, on the Mac):** format check against real exports, fixes, install, first real import, backups, launchd, MCP registration, Mac app, quality pass with `ui-qa` agents.

## 14. Cloud work queue

Rules for every run are in `docs/CLOUD.md`. Take the first item that isn't done and whose prerequisites are done. One item at a time; if there's time left, start the next. Locks and the log: `docs/cruise-queue.md`. Mark the item done here in the same commit as the work (`- [x]`), with a short line under "Build notes" for anything surprising.

- [x] **Q1 Database and driver.** `core/src/db`: `SqlDriver` interface, migration runner, `001-init.sql` from §4, FTS tables; `server/src/nodeDriver.ts`. Tests: migrations apply on `:memory:` and on a temp file, re-running is a no-op, FTS5 insert and match work.
  Done when: `npm run check` passes; tests cover the above.
- [x] **Q2 claude.ai importer.** *Two runs, logged as Q2a and Q2b:* (a) parser, branches, text cleaning, attachments; (b) manifest, import into the database, projects, gone detection, `ch import`, `ch shape`. Tick the box after Q2b. Reads an export folder with its manifest (ZIPs or the fixtures' unzipped folders), or loose ZIPs; build it against `docs/formats/claude-ai.md`. Tolerant parser (unknown fields ignored, missing ones defaulted), branches, text cleaning, attachments, projects and the inferred project link, idempotent upsert by content hash, gone detection; `ch import` and `ch shape`. Raw ZIP copied into `raw/` by hash.
  Done when: both fixture exports import in order with the counts in `expectations.json`; importing twice changes nothing; the gone chat gets `gone_at`, but not when a part is missing; `quartz-lantern` is in no table; `ch shape` on the fixture prints keys and types and no values (a test asserts no fixture string values appear).
- [x] **Q3 Gemini importer.** Build it against `docs/formats/gemini.md` (verified 2026-12-23, so no longer provisional). Reads the Takeout ZIP or folder, only its Gemini paths, and keeps only those in `raw/` unless config says `takeout.keep: "whole"` (§12.5): the HTML activity file (streamed or split by record, since the real one is 65 MB) and the Workspace chats. HTML to Markdown, chats by chat ID, PST as fixed UTC−8, record kinds and skips as in §4, upload names.
  Done when: the fixture gives the chats, messages, attachments and skip counts in `expectations.json`; importing twice changes nothing; a 9,000-record generated HTML file imports in under 30 seconds.
- [x] **Q4 Claude Code importer.** `ch scan-code --root <projects dir> --app-sessions <dir>`: real-path dedupe, incremental by mtime and size, text-only, tag stripping, roles, titles from `custom-title` and app records.
  Done when: fixture sessions import with the expected messages and roles; a symlinked folder doesn't duplicate; a second scan with no changes does no work (assert by counters).
- [x] **Q-FIXGEN Fixture generator.** Seeded generator for a ~300-chat corpus across sources and 18 months, used by Q5 and Q11.
  Done when: same seed gives identical output; corpus imports cleanly.
- [x] **Q5 Search.** Query parser (§6), escaping, ranking, grouping by chat, snippets, filters, paging; `ch search`, `ch show`, `ch stats`.
  Done when: every case in `search-cases.json` passes; hostile input (`"`, `*`, `NEAR(`, unbalanced quotes) never throws; a 300-chat generated corpus searches in under 100 ms (Q-FIXGEN can come first if needed; otherwise generate inline).
- [x] **Q6 Notes index.** `ch index-notes --brain <dir> --vault <dir>`: Markdown files only, skips `.git`, `.obsidian`, `.trash`, the vault's `80 Private/`; titles from the first `# ` heading or file name; incremental by mtime; `search_notes` function.
  Done when: fixture notes index; the private note never appears in any result or table row (test); a changed note re-indexes.
- [x] **Q7 MCP server.** *Two runs, logged as Q7a and Q7b:* (a) server, search and read tools; (b) hidden projects and chats, `read_note` checks, read-only `sql`. Tick the box after Q7b. `ch mcp` with every read tool in §7, `visible_chat` view, hidden projects and chats from config, `read_note` path checks, `sql` read-only.
  Done when: a test starts the server over stdio with the SDK client, lists tools, calls each on the fixture database, checks that a hidden project's chats never appear and that `read_note` refuses `../` and `80 Private/`.
- [x] **Q8 API and dashboard: Search and Chat.** *Two runs, logged as Q8a and Q8b:* (a) API and `ch serve`; (b) the three pages. Tick the box after Q8b. Hono `createApp(deps)` with `/api/search`, `/api/chats/:id`, `/api/stats`, `/api/imports`; localhost guard; `ch serve`; React pages Search, Chat, Imports.
  Done when: API tests pass; `npm run build` passes; the run starts `ch serve` on fixture data, fetches each page and API route with `curl` and checks the status codes, then stops the server. Then screenshots of each page in headless Chromium at 1440, 1024 and 375 px, light and dark, looked at in the run.
- [x] **Q9 Open loop rules.** Rules table, scoring, `rules_version`, `ch loops`, candidates written to `loop`.
  Done when: `expectations.json` loop flags all match.
- [x] **Q10 Loop judge and decide.** `loop_candidates`, `judge_loop`, `decide_loop` MCP tools, `review_open_loops` prompt, Loops page and API.
  Done when: an MCP client test judges the fixture candidates and decides one; a fresh subagent that hasn't seen `expectations.json` judges the fixture candidates through the MCP server and records in Build notes whether the excerpts were enough to judge well, adjusting the excerpt budget if not.
- [x] **Q11 Labels and Insights.** *Two runs, logged as Q11a and Q11b:* (a) labels, rules and clusters; (b) the Insights page. Tick the box after Q11b. `label_chat`, area keyword rules from config, decision/advice rule candidates, recurring-question clusters, unsaved ideas, `stats` by month; Insights page.
  Done when: fixture labels in `expectations.json` match; recurring questions find the planted cluster; the Insights page builds.
- [x] **Q12 Backup and sync.** `ch backup` (VACUUM INTO, zip, verify by reopening, retention), `ch sync` (watched folder for claude.ai exports: a `manifest-*.json` beside its ZIPs, in Downloads or one folder down; and `takeout-*.zip`; detect source by contents not name; wait, with a notice, while a listed ZIP is missing), export-age nudge in `overview`.
  Done when: tests run backup into a temp folder, verify it, apply retention over fake dates; sync picks up a fixture ZIP dropped into a temp "Downloads" and ignores unrelated ZIPs.
- [x] **Q13 Setup inventory (read-only).** `setup_inventory` tool and Setup page per §12.3 default, using fixture folders. Also reads the newest export's `memories` (files with paths and ages, and project memories) and `claude_code_cloud` routines (name, schedule, last run).
  Done when: fixture CLAUDE.md files and notes are listed with ages; a drift case is flagged.
- [x] **Q14 Polish pass.** Read every page's code for consistency (spacing, empty states, loading and error states, dark mode colors, keyboard use), fix what's off, and write the README's "What couldn't be verified" section.
  Done when: `npm run check` and `npm run build` pass; README updated; a table in `docs/qa/` has a result for every page: empty, loading and error states, keyboard only, dark mode, text that overflows at 375 px, console errors.

Owner-present items (not for cloud runs):

- **Q-REAL Format check.** On the Mac, before the cloud runs: check the real exports' structure, write it up in `docs/formats/`, correct the fixtures and this plan. claude.ai: done 2026-12-20. Gemini: done 2026-12-23.
- **Q-REAL2 First real import.** On the Mac, after Q2 to Q4: import the real files into a temp data folder, compare counts with the raw files, fix the importers.
- **Q-INSTALL** Data folder, launchd jobs (registered in Mac Hub's jobs list), MCP registration, first real import and counts check, backup to iCloud verified.
- **Q-APP** Mac app (copy Finance Hub's Swift window), `ch app`.
- **Q-QA** Quality pass with `ui-qa` agents on real data, then fixes.
- **Q-DEMO** (only if the owner wants it on his portfolio) a public demo on fixtures via GitHub Pages.

## Build notes

Short, dated lines for anything a later run should know. Newest first.

- 2026-12-28 (Q14): Results per page are in `docs/qa/2026-12-28-Q14.md`. The chat page now has its label strip (`web/src/components/labels.tsx`, `/api/chats/:id/labels`): set the subject, or say where an idea is saved. A chat has one subject; the owner's can't be replaced by Claude. There's still no way to remove a label, because the rules would add it again: that needs a list of refused labels first.

- 2026-12-28 (Q13): Checks in `core/src/setup.ts`, disk reading in `server/src/setup.ts` (read when the page or tool asks, nothing stored). Listed: `CLAUDE.md` and `AGENTS.md` under `~/projects`, the note folders and `~/.claude`; project notes and saved instructions out of the note index, so `80 Private` stays closed. Flags: a path in the file that isn't there, over 40,000 characters, a project note 60 days old whose status isn't one for a project at rest, or changed over a week after its own `updated` date, instructions that differ from or have no saved copy, memory files untouched for 180 days or of a project that's gone, routines that are on but quiet for 35 days or whose last run failed. `config.json` at Q-INSTALL: `"setup": {"projectNotes": "vault:<folder>", "savedInstructions": "vault:<folder>"}`; both are off until set. A saved copy is matched by its title or file name to the project's name. Claude Code's own memory files on the Mac (`~/.claude/projects/*/memory/`) aren't listed. Only checked on fixtures: the routine run statuses in a real export aren't known beyond their key.

- 2026-12-28 (Q12): `ch backup` in `server/src/backup.ts`, `ch sync` in `server/src/sync.ts`, and what both leave to know in `core/src/upkeep.ts` (Imports page, `overview`, `ch stats`). **Backup:** made and checked in the data folder, then copied, so a bad ZIP never replaces a good one. It refuses when the archive holds fewer chats than the newest backup (`--force` overrides), because an emptied archive would slowly push out the good ones. Raw files are kept outside the daily ZIPs, or clearing old days would lose them; there they're compared by name and size only, since reading one may make iCloud download it. To restore: unzip `hub-<day>.zip` into an empty data folder, and put `raw/` beside it. **Sync:** an export counts as imported when `raw/` has its files and `import_run` its name. After 2 days (the links are long dead) an export with a file missing is imported as far as it goes, with `MISSING_PART`. A ZIP more than a day older than the manifest isn't taken for part of it: browsers reuse names. Other ZIPs are looked into once each, by their list of files only. At Q-INSTALL: launchd needs permission for Downloads, and macOS's own behavior with files iCloud has moved off the Mac couldn't be tried here.

- 2026-12-28 (Q11b): Insights page in `web/src/pages/Insights.tsx`, charts in `components/charts.tsx` (plain SVG, no chart library). Subjects are one small row of columns each instead of §11's single stacked chart: ten or more colors in one stack can't be told apart. The three source colors were checked for color-blind readers on both backgrounds, which made the dark ones a little deeper. The chat page shows no labels and has no control to add one yet (§10 wants it); Q14 is a good place for it.
- 2026-12-28 (Q11a): Rules in `core/src/labels.ts`, question clusters in `questions.ts`, the page's data in `insights.ts` (`/api/insights`). `ch label` runs them; `ch sync` (Q12) should too. Areas come from `config.json` `areas` (area → words) and replace a small built-in list, so the owner's own areas belong there at install. A label by Claude or the owner replaces the rules' one for the same message, or for the chat's area, and the rules never bring it back. `advice` is the last recommendation in a chat with no decision. Two MCP tools: `labels` (added, so a session can find what to confirm) and `label_chat`. All thresholds are tried on made-up chats only.
- 2026-12-28 (Q10): Judging and deciding are in `core/src/loops.ts`, their MCP tools and the `review_open_loops` prompt in `core/src/mcp/loopTools.ts`, the Loops page in `web/src/pages/Loops.tsx`; the chat page can settle a loop or mark one by hand. `loop_candidates` refreshes the rules first. A decision a session passes on for the owner is stored with `decided_by = 'claude'`. **Were the excerpts enough?** A fresh Opus subagent judged the five fixture candidates through the MCP server with sensible verdicts (backups and the car loan open; bike trip, Proxmox and Rust done). Four of the five needed only the excerpt. For the bike trip it had to open the later chat, so each later chat now also shows the owner's last message there. It also met noise, so later chats must now share two words. The size limits stayed: nothing was cut in the wrong place. It found a search bug too: `NAS` matched "nail", because the index cuts it to `na`; short words with such endings no longer match by prefix.
- 2026-12-28 (Q9): Rules, weights and threshold are one table in `core/src/loopRules.ts`; raise `RULES_VERSION` when they change. Choices the plan left open: `NO_FOLLOW_UP` and `NOT_SAVED` only strengthen another signal, and compare by the title's two rarest words. An offer at the end counts half in a one-question chat and half in Gemini, which closes nearly every reply with one. Skipped: chats touched in the last day, scheduled ones, and ones deleted at the source (except Claude Code's own clean-up). A verdict older than the chat's last message is asked for again. The weights are guesses from fixtures: check them against real chats at Q-REAL2, above all how many candidates come out.
- 2026-12-28 (Q8): Dashboard in `packages/web` (`npm run build`, now in CI; `npm run dev` for Vite). Filters live only in the search text: chips read and edit it, so the address bar holds the whole search. Chat Markdown becomes React elements, never HTML, so nothing in a chat can run or load. A chat is fetched in parts until it's whole. Browser code may import types from `@claude-hub/core`, but values only from `@claude-hub/core/query`, because the main entry loads Node modules. The chat page has no loop and label controls yet (Q10, Q11).
- 2026-12-28 (Q8a): API in `core/src/api/app.ts`, server in `server/src/serve.ts`. The port is 5230, because Genome Hub already uses 5220. Hono stays on 4: the MCP SDK and `@hono/node-server` bring 4, and mixing it with 5 breaks the types. Pages get a strict Content-Security-Policy, so nothing in a chat can load from or send to another site. Search results count the messages with the words in them, not every message of a chat whose title matches.
- 2026-12-28 (Q7): Server in `core/src/mcp/` (SDK and zod), `ch mcp` in `server/src/mcp.ts`. Hiding is done by the views `visible_chat` and `visible_project` over a small `hidden` table copied from `config.json` before every tool call, so there are no `hidden` flags on chats and projects (removed from §4), and a chat imported a second ago is hidden too. A hidden project name also hides Claude Code sessions with a folder of that name in their path. A broken `config.json` makes every tool fail rather than show too much. `ch stats` lists hidden names that match nothing. `sql` runs in a worker on an in-memory copy that never held the hidden chats, with a 10-second limit. `loop_candidates` comes with Q10. **Trap:** Node hands numbers to SQLite as floats, and FTS5 silently ignores a float `rowid = ?`, which made one search result show other messages' text; write `+table.rowid` for such a condition.
- 2026-12-28 (Q6): Rules, titles, `searchNotes` and `readNote` in `core/src/notes.ts`; reading the folders in `server/src/indexNotes.ts`. Note folders come from `config.json` (`{"notes": {"brain": "~/brain", "vault": "…"}}`). Links are never followed, and `80 Private` is matched whatever its case. `readNote` reads the index, not the disk, so no path can lead outside. An empty or missing folder stops the run instead of clearing the index. Files over 2 MB are skipped and counted.
- 2026-12-28 (Q5): Parser in `core/src/search/query.ts`, search in `search.ts`, reading in `core/src/chats.ts`, counts in `stats.ts`. Words must all be in the same message (its chat's title and pasted files count). Snippets mark matches with control characters; `markWith` turns them into bold or `<mark>`. Because the index keeps stems, a half-typed word like `refinanc` would find nothing, so a search with no results tries slightly shorter forms of the last word. `project:` also matches a Claude Code session's folder. Days in `after:` and `before:` are the computer's own days. A query of only filters lists the newest chats. `visibleOnly` is ready for Q7b.
- 2026-12-28 (Q-FIXGEN): `node scripts/gen-fixtures.ts <folder> [--seed] [--chats]` writes the corpus; tests get one imported with `corpusContext()` in `server/test/helpers.ts`. Chat areas shift over the 18 months (less cooking, more coding), so charts have a shape. No open-loop or label answers come with it.
- 2026-12-28 (Q4): Parser in `core/src/import/claudeCode.ts`, scan in `server/src/scanCode.ts`, and migration 002 adds `code_session` (what the last scan saw). A compaction or a missing parent line continues from the line before instead of starting a new branch, so long sessions aren't cut in half. Also dropped: `[Request interrupted…]`, API error notices, bare slash commands (words after one are kept) and subagent files. A scan where nothing changed writes no `import_run`, only the setting `code_scanned_at`. If every transcript is missing at once the scan stops with an error instead of marking everything gone. Checked against a real cloud session's transcript (structure only): scheduled cloud prompts carry `origin.subkind = scheduled-trigger`, which now counts as scheduled.
- 2026-12-28 (Q3): Parser in `core/src/import/gemini.ts`, HTML to Markdown in `core/src/util/html.ts` (htmlparser2), Takeout and `raw/` in `server/src/takeout.ts`, settings in `server/src/config.ts`. The activity file is read whole and split by record; 9,000 generated records with long replies import in about 3 seconds. `N generated image(s).` becomes a `Generated image` attachment on the reply, so such a chat doesn't look unanswered. Prompt and reply share the record's one time. A Takeout never marks chats gone. Google may delete old activity by itself, so a second, later Takeout could hold a shorter version of a chat; the newer version wins and `raw/` keeps both.
- 2026-12-28 (Q2): Parsing is in `core/src/import/claudeAi.ts`, writing in `store.ts` (every source uses `storeImport`), files and `raw/` in `server/src/claudeExport.ts`. `import_run` got `exported_at` and `complete`: importing an older export after a newer one adds only the chats that are missing, and marks them gone if a newer complete export lacks them. A project known from an earlier export is kept when a later one gives no clue. Parts a browser already unzipped are zipped again for `raw/`, with fixed dates so the same files give the same bytes. ZIPs are read with yauzl and written with yazl.
- 2026-12-28 (Q1): `SqlDriver` is synchronous. Four changes from the §4 draft, now in §4: `message` and `note` have an explicit `rid` (backups use VACUUM, which may renumber an implicit rowid and break the index), `message_fts` keeps its text so `snippet()` works and has a column for attachment text, `label.by` is `added_by` (`BY` is a reserved word), and `chat.scheduled` marks scheduled prompts. Migrations are plain `.sql` files; add a new one rather than editing 001 once real data exists.
- 2026-12-23: Checked the real Gemini Takeout; the Gemini format is verified, no longer a guess. Records carry their chat's ID, so the 45-minute grouping is gone; times are fixed PST; HTML only, so the JSON fixture is gone. Rebuilt the Gemini fixtures and corrected §2, §4, §9 and Q3.
- 2026-12-20: Checked the real claude.ai export. Corrected §2, §4, §7, §8, §9 and the queue, and rebuilt the claude.ai fixtures in its layout. The biggest differences from the first draft: one ZIP per category with a manifest, no project field on chats, an unreliable `updated_at`, placeholders in the flat `text`, and system text inside the owner's messages.
- 2026-12-20: Plan written. The repo has the skeleton only: workspaces `core` and `server` (no `web` yet: Q8 adds it and its `typecheck` entry), Biome, Vitest, CI on Node 24 and 26, the privacy guard and pre-commit hook, an environment test for `node:sqlite` FTS5, and the fixtures with `expectations.json` and `search-cases.json`. Dependencies for later items (Hono, the MCP SDK, React) are added by the item that needs them.

## When the plan is wrong

Don't stop. Make the smallest sensible change that keeps to §1 and §3's privacy rules, note it under Build notes with the reason, and carry on. If the choice is really the owner's (scope, privacy, anything that touches real data), add it to `docs/QUESTIONS.md` and take the next item.
