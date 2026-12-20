# Fixtures

2026-12-20 · Made-up exports in each source's format, used by every test. All people, places, projects and numbers are fictional (the owner is "Sam Rivera"; Freedonia, the Larkspur Coast, Port Wren and Gull Point don't exist). Never add anything based on a real chat.

`expectations.json` says what importing these must produce, chat by chat. `search-cases.json` lists queries and the chats they must find. Signals in `expectations.json` list the ones that must fire; others may fire too.

## claude.ai (`claude-ai/`)

The format is the best-known shape of the real export and is **not yet verified** (see `docs/PLAN.md` §2). Two fields are guesses kept on purpose so the importer handles them if they exist: `project_uuid` on a conversation and `parent_message_uuid` on a message. The importer must also work without them.

| Folder | What it is |
|---|---|
| `export-2026-11-01/` | An earlier full export: 10 conversations (one empty) and 2 projects |
| `export-2026-12-01/` + `export-2026-12-01-b/` | A later export split over two ZIPs: one chat updated (c2), two new (c11, c12), one gone (c6) |

Chats by number (last digits of the UUID):

- **c1** plain chat ending in thanks · **c2** in a project; updated later and ends with the owner deferring (a loop), then c12 answers its question, so a Claude judge should call c2 done · **c3** attachment with extracted text, an artifact (tool_use/tool_result blocks) · **c4** in a project, ends on an unstarted numbered plan (a loop), holds a decision · **c5** empty, skipped with a warning · **c6** only in the older export (gone) · **c7** edited first message: two branches, the newer one is kept · **c8** trivial · **c9, c11** the same question asked twice (with a Gemini chat, a recurring-question cluster) · **c10** ends on the owner's unanswered message (a loop) · **c12** follow-up that answers c2.

Tests zip these folders on the fly to test ZIP input.

## Gemini (`gemini/`)

`Takeout/My Activity/Gemini Apps/` holds the same 12 prompts plus one feedback record, as `MyActivity.json` and as `MyActivity.html` (local times in PDT with a narrow no-break space before AM/PM, as Takeout writes them). Records are newest first. Grouped with a 45-minute gap they make 4 chats. Also **unverified**: the reply field (`safeHtmlItem[].html`) and the HTML layout.

## Claude Code (`claude-code/`)

Shaped like real transcripts (checked against the owner's Mac on 2026-12-20, keys only).

- `projects/-Users-sam-projects-homelab/…0001.jsonl`: thinking, tool use and tool results (dropped), a system reminder inside the user's text (stripped), an `isMeta` command, a `peer` message (role `agent`), a compact summary and a compact boundary (dropped), a sidechain line (dropped), a `custom-title` line. Ends with the owner deferring a restore test (a loop).
- `projects/-Users-sam-notes/…0002.jsonl`: an older-style line with no `origin`, a scheduled-task prompt, a `task-notification` (role `agent`).
- `app-sessions/…/local_….json`: the desktop app's record for session 0002, which gives its title.

Tests create a symlink to one project folder to check that sessions aren't imported twice.

## Notes (`notes/`)

A tiny brain and vault. `vault/80 Private/`, `vault/.trash/` and `vault/.obsidian/` must never be indexed: the term `zebra-quartz` appears only there and must never come back from any search or tool.
