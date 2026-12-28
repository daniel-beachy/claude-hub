# Cruise log

Newest last. One line per event: `YYYY-MM-DD HH:MM UTC | lock, done or blocked | item | note`.

## Log

2026-12-28 11:06 UTC | lock | Q1
2026-12-28 11:08 UTC | done | Q1 | Database schema, migration runner and node:sqlite driver, with tests in memory and on file, FTS delete and VACUUM cases included. Not checked on Node 24 and 26 here (CI does that). Subagents: none
2026-12-28 11:08 UTC | lock | Q2
2026-12-28 11:13 UTC | done | Q2a | Parser: branches, text cleaning, attachments, project link. Subagents: none
2026-12-28 11:13 UTC | done | Q2b | `ch import` and `ch shape`, from ZIPs, unzipped folders or loose parts; fixture counts match, a second import changes nothing, an older export can't undo a newer one. Only run on fixtures. Subagents: none
2026-12-28 11:13 UTC | lock | Q3
2026-12-28 11:16 UTC | done | Q3 | Gemini Takeout from a ZIP or folder: chats by ID, fixed UTC-8, replies as Markdown; only Gemini's files are kept in raw/. 9,000 generated records import in about 3 s. Only run on fixtures. Subagents: none
2026-12-28 11:16 UTC | lock | Q4
2026-12-28 11:19 UTC | done | Q4 | `ch scan-code`: text only, main branch, roles, titles, symlinks read once; a second scan reads nothing. Also tried on this cloud run's own transcript in a temp folder. Not tried on the desktop app's real files. Subagents: none
2026-12-28 11:19 UTC | lock | Q-FIXGEN
2026-12-28 11:20 UTC | done | Q-FIXGEN | scripts/gen-fixtures.ts: 300 seeded chats over 18 months in all three formats; imports whole with no warnings, same seed gives the same files. Subagents: none
2026-12-28 11:20 UTC | lock | Q5
2026-12-28 11:24 UTC | done | Q5 | Search with phrases, exclusions, filters, snippets and paging; `ch search`, `ch show`, `ch stats`. All search cases pass, 500 random hostile queries never throw, 300 chats search in well under 100 ms. Subagents: none
2026-12-28 11:24 UTC | lock | Q6
2026-12-28 11:25 UTC | done | Q6 | `ch index-notes` and note search: incremental, private, hidden and linked folders never indexed. Not tried on macOS's case-blind disk, only in a test of the rule. Subagents: none
2026-12-28 11:25 UTC | lock | Q7
2026-12-28 11:30 UTC | done | Q7a | `ch mcp`: ten read tools, tested through a real client over stdio. Subagents: none
2026-12-28 11:30 UTC | done | Q7b | Hidden projects and chats never come back from any tool, `sql` included; private notes refused. That test found and fixed a bug from Q5: a search result could show another message's text. Not tried in the Claude app itself. Subagents: none
2026-12-28 11:30 UTC | lock | Q8a
2026-12-28 11:33 UTC | done | Q8a | `ch serve` and the API (search, chat, stats, imports), answering only this computer's own pages. Subagents: none
2026-12-28 11:33 UTC | lock | Q8b
2026-12-28 11:37 UTC | done | Q8b | Search, Chat and Imports pages, seen at 1440, 1024 and 375 px, dark and light; keyboard, back button, slow and failed loading and a 500,000-character chat tried in headless Chromium. Not tried on a real phone, Safari or Firefox. Subagents: none
2026-12-28 11:37 UTC | lock | Q9
2026-12-28 11:39 UTC | done | Q9 | Open loop rules and `ch loops`; every loop flag and signal in expectations.json matches. The weights are only tried on made-up chats. Subagents: none
2026-12-28 11:39 UTC | lock | Q10
2026-12-28 11:44 UTC | done | Q10 | Loops judged over MCP and settled on the Loops page or a chat's page; clicked through with undo, keyboard and a failed save; seen at 1440, 1024 and 375 px, dark and light. A fresh subagent judged the fixture loops well; its notes led to better excerpts and a search fix (NAS matched nail). Not tried with real chats. Subagents: 1 Opus (the judge)
2026-12-28 11:44 UTC | lock | Q11a
2026-12-28 11:46 UTC | done | Q11a | Rule labels (areas, decisions, advice, ideas), recurring-question clusters, unsaved ideas, `ch label`, MCP tools `labels` and `label_chat`. Fixture labels all match. Thresholds only tried on made-up chats. Subagents: none
2026-12-28 11:46 UTC | lock | Q11b
2026-12-28 11:48 UTC | done | Q11b | Insights page: chats per month, subjects over time, recurring questions, decisions, advice not taken up, unsaved ideas. Seen at 1440, 1024 and 375 px, dark and light; hover, keyboard, table view and empty archive tried in headless Chromium. Not done: labels on the chat page (noted for Q14). Not tried on a real phone, Safari or Firefox. Subagents: none
2026-12-28 12:06 UTC | lock | Q12
2026-12-28 12:13 UTC | done | Q12 | `ch backup` (checked ZIP, raw exports once, 14 days plus the first of each month, refuses to replace good backups with an emptied archive) and `ch sync` (sessions, exports found in Downloads, notes, loops, labels; each step on its own, with notices). Restored a backup in a test. Imports page and `overview` show the last sync and backup; seen at 1440, 1024 and 375 px, dark and light. Not tried on macOS, launchd or iCloud. Subagents: none
2026-12-28 12:14 UTC | lock | Q13
2026-12-28 12:17 UTC | done | Q13 | Setup page and `setup_inventory` tool: instruction files, project notes, claude.ai instructions against saved copies, memories and routines from the newest export, each with flags for drift and age; hidden projects never come back over MCP. Seen at 1440, 1024 and 375 px, dark and light, filled and empty. Thresholds are guesses, only tried on fixtures. Subagents: none
2026-12-28 12:17 UTC | lock | Q14
2026-12-28 12:22 UTC | done | Q14 | Every page checked empty, slow, failing, by keyboard, in both modes and with very long words (docs/qa/2026-12-28-Q14.md). Fixed: long titles widening the results, faint marked words in dark mode, the phone menu covering what the keyboard reaches. The chat page shows labels and takes a subject. README rewritten, with what couldn't be verified. Every item above the extra round is done; owner-present items remain. Not tried on real data, a real phone, Safari or Firefox. Subagents: none

## For the owner

- 2026-12-28 (Q8a): the dashboard's port is 5230 instead of the plan's 5220, because Genome Hub's app already uses 5220. To change it: `DEFAULT_PORT` in `packages/server/src/serve.ts`.
- 2026-12-28 (Q11b): on Insights, each subject gets its own small row of columns instead of one stacked chart, because ten colors in a stack can't be told apart. To change it: pass the subjects to `MonthColumns` instead of `AreaRows` in `packages/web/src/pages/Insights.tsx`.
- 2026-12-28 (Q12): `ch sync` waits two days for a missing part of a claude.ai export, then imports what's there and marks nothing gone, because the links are dead by then. To change it: `WAIT_DAYS` in `packages/server/src/sync.ts`.
- 2026-12-28 (Q12): `ch backup` refuses to run when the archive holds fewer chats than the newest backup, so an emptied archive can't push out good backups. To override once: `--force`.
- 2026-12-28 (Q13): the Setup page compares project notes and saved instructions only once `setup.projectNotes` and `setup.savedInstructions` are set in `config.json`; the plan didn't say where they live. Limits for "stale" are at the top of `packages/core/src/setup.ts`.
