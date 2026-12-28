# Cruise log

Newest last. One line per event: `YYYY-MM-DD HH:MM UTC | lock, done or blocked | item | note`.

## Log

2026-12-28 11:06 UTC | lock | Q1
2026-12-28 11:08 UTC | done | Q1 | Database schema, migration runner and node:sqlite driver, with tests in memory and on file, FTS delete and VACUUM cases included. Not checked on Node 24 and 26 here (CI does that). Subagents: none
2026-12-28 11:08 UTC | lock | Q2
2026-12-28 11:13 UTC | done | Q2a | Parser: branches, text cleaning, attachments, project link. Subagents: none
2026-12-28 11:13 UTC | done | Q2b | `ch import` and `ch shape`, from ZIPs, unzipped folders or loose parts; fixture counts match, a second import changes nothing, an older export can't undo a newer one. Only run on fixtures. Subagents: none
2026-12-28 11:13 UTC | lock | Q3

## For the owner
