# Claude Hub: instructions for agents

A local archive of the owner's AI chats (claude.ai, Gemini, Claude Code), with search, an MCP server over the chats and his notes, open loops and analyses. Public repo, private data.

## Read first

- `docs/PLAN.md`: the agreed design, data model and the work queue (§14). Build from it; if it's wrong, follow its "When the plan is wrong".
- `docs/CLOUD.md`: how a cloud run works with no Mac. Cloud runs read it before anything else.
- On the owner's Mac only: the project note `/Users/dbeachy/Library/Mobile Documents/iCloud~md~obsidian/Documents/obsidian-vault/70 Claude/AI Projects/Claude Hub.md`, the playbook `AI Projects Playbook.md` in the same folder, and the inbox `~/brain/ideas/claude-hub/inbox.md` if it exists.

## Hard rules

- This repo is public. Never commit real chats, exports, transcripts, databases, chat titles, project names, or screenshots of real data. Fixtures are made up.
- Real data lives outside the repo, in the data folder (`$CLAUDE_HUB_DATA`, default `~/Library/Application Support/claude-hub/`). Nothing from the owner's brain repo or vault goes into this repo.
- `ch shape` output (keys, types, counts) is the only thing from real files that may be committed, under `docs/formats/`.
- Free only: no paid services or metered API keys. Claude-based steps run through the owner's normal Claude sessions.
- Don't weaken `.gitignore`, the pre-commit hook or `npm run guard`.

## Commands

- `npm run check` before every commit (lint, typecheck, tests, privacy guard).
- Use a temp `--data` folder for anything that writes a database.
- Stop any server you start.
