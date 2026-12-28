# Fixtures

2026-12-20 · Made-up exports in each source's format, used by every test. All people, places, projects and numbers are fictional (the owner is "Sam Rivera"; Freedonia, the Larkspur Coast, Port Wren and Gull Point don't exist). Never add anything based on a real chat.

`expectations.json` says what importing these must produce, chat by chat. `search-cases.json` lists queries and the chats they must find. Signals in `expectations.json` list the ones that must fire; others may fire too.

## claude.ai (`claude-ai/`)

The format follows a real export checked on 2026-12-20 (`docs/formats/claude-ai.md`). Each export folder holds a `manifest-….json` with made-up links and one folder per ZIP, named `<category>-<part>`. Tests zip these on the fly to test ZIP input. Two `conversations` parts are a guess at how a large export splits; the real one had one.

| Folder | What it is |
|---|---|
| `export-2026-11-01/` | An earlier full export: 10 conversations (one empty) and 2 projects |
| `export-2026-12-01/` | A later export with `conversations-000` and `-001`: one chat updated (c2), two new (c11 and, in part 001, c12), one gone (c6). `expectations.json` also imports it with part 001 left out: a warning, and nothing marked gone |

As in real exports, every non-empty chat ends on an assistant message, and `text` differs from the `text` blocks when a tool ran.

Chats by number (last digits of the UUID):

- **c1** plain chat ending in thanks (Claude answers after it) · **c2** in Bike Trip, known from the memory listing; updated later with a stale `updated_at`, and ends with the owner deferring (a loop), then c12 answers its question, so a Claude judge should call c2 done · **c3** a named and a nameless attachment, thinking, an artifact (tool_use/tool_result blocks), placeholders in `text` · **c4** in Home Lab, known from the memory listing; two images, one nameless; ends on an unstarted numbered plan (a loop), holds a decision · **c5** empty, skipped with a warning · **c6** only in the older export (gone) · **c7** edited first message: two roots, the newer one is kept · **c8** trivial; its `updated_at` moves but nothing changed · **c9, c11** the same question asked twice (with a Gemini chat, a recurring-question cluster) · **c10** the last reply has no text, so it ends on the owner's unanswered message (a loop) · **c12** follow-up that answers c2; belongs to Bike Trip, but the export can't show it.

The word `quartz-lantern` appears only in injected prompt blocks and must never be stored or found.

## Gemini (`gemini/`)

Follows a real Takeout checked on 2026-12-23 (`docs/formats/gemini.md`): HTML only, newest first, each record's chat ID in a `gemini.google.com/app/` link, every time labeled PST (fixed UTC−8, also in August).

`Takeout/My Activity/Gemini Apps/MyActivity.html` has 15 records. Chat IDs end in 1 to 5:

- **g1** Rust, three prompts; its prompts interleave in time with g2's; the last got no reply (a loop) · **g2** sourdough · **g3** bike tires: a voice recording, two uploaded files (one is in the folder), and a feedback record in between that is skipped · **g4** home network VLANs: lists and code; its last record lists two chat links, and the first is its own · **g5** a scheduled `Live Prompt`. One Canvas record is skipped.

`Takeout/Gemini in Workspace/Conversation History/conversation_1756832400.txt` is one Workspace chat.

## Claude Code (`claude-code/`)

Shaped like real transcripts (checked against the owner's Mac on 2026-12-20, keys only).

- `projects/-Users-sam-projects-homelab/…0001.jsonl`: thinking, tool use and tool results (dropped), a system reminder inside the user's text (stripped), an `isMeta` command, a `peer` message (role `agent`), a compact summary and a compact boundary (dropped), a sidechain line (dropped), a `custom-title` line. Ends with the owner deferring a restore test (a loop).
- `projects/-Users-sam-notes/…0002.jsonl`: an older-style line with no `origin`, a scheduled-task prompt, a `task-notification` (role `agent`).
- `app-sessions/…/local_….json`: the desktop app's record for session 0002, which gives its title.

Tests create a symlink to one project folder to check that sessions aren't imported twice.

## Notes (`notes/`)

A tiny brain and vault. `vault/80 Private/`, `vault/.trash/` and `vault/.obsidian/` must never be indexed: the term `zebra-quartz` appears only there and must never come back from any search or tool.

## Setup (`setup/`)

For the Setup inventory: two project folders whose `CLAUDE.md` points at files that aren't there, a vault with project notes (one building, one done, one that isn't a project), and a brain folder with saved copies of the claude.ai project instructions (Home Lab the same but wrapped differently, Bike Trip an older version). These `CLAUDE.md` files are made up; don't follow them.

## A larger corpus

`node scripts/gen-fixtures.ts <folder>` writes about 300 made-up chats over 18 months in the same three formats, for search speed and charts. The same `--seed` always gives the same files. Its output is never committed.
