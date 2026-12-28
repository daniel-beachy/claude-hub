# Claude Hub

One local, searchable archive of my AI chats: claude.ai, Gemini and Claude Code sessions. It runs on my Mac, gives Claude sessions an MCP server to search the chats alongside my notes, finds conversations I left hanging, and shows what I've been asking and deciding over time.

**Status:** built and tested on made-up chats, not yet run on real ones. The design and what's left are in [`docs/PLAN.md`](docs/PLAN.md).

## What it does

- **Archive:** imports the claude.ai account export, a Google Takeout of Gemini activity, and local Claude Code transcripts (conversation text only) into one SQLite database. Raw exports are kept.
- **Search:** full-text search with snippets and filters, in a local dashboard and from any Claude session through MCP.
- **Open loops:** rules flag chats that stopped mid-thread, a Claude session judges them, and I close them out.
- **Insights:** subjects over time, decisions, advice not taken up, recurring questions, ideas never saved.
- **Setup:** lists my CLAUDE.md files, project notes, claude.ai project instructions, memories and cloud routines, and flags what has drifted. Read-only.
- **Backups:** dated, checked copies in iCloud Drive.

## Privacy

Everything runs on my Mac. This repo holds code and made-up fixtures only; no real chats, exports or databases are ever committed, and a pre-commit hook and CI check enforce that.

## Using it

Needs Node 22.18 or newer.

```
npm ci
npm run build                 # the dashboard
npm run ch -- import <export folder or ZIP>
npm run ch -- sync            # sessions, new exports in Downloads, notes, loops, labels
npm run ch -- serve           # dashboard on http://127.0.0.1:5230
npm run ch -- mcp             # MCP server on stdio
npm run ch -- backup
npm run ch -- help            # everything else
```

The archive lives in `~/Library/Application Support/claude-hub/`, or wherever `$CLAUDE_HUB_DATA` or `--data <folder>` says. To try it on made-up chats: `npm run ch -- import fixtures/claude-ai/export-2026-12-01 --data /tmp/ch`, then `serve` with the same `--data`.

**To restore a backup:** unzip `hub-<day>.zip` into an empty data folder and copy the backup's `raw` folder in beside it.

## Development

`npm run check` runs the privacy guard, lint, types and tests. Cloud agents: start with [`docs/CLOUD.md`](docs/CLOUD.md).

## What couldn't be verified

It was built in the cloud, without my Mac or my data, so none of this has been tried:

- **Real exports.** The fixtures follow the real claude.ai and Gemini formats (checked in December 2026, `docs/formats/`), but no real file has been imported. How a very large claude.ai export splits into parts is a guess.
- **The guesses behind loops, labels and setup flags.** Their word lists, weights and limits were only tuned on made-up chats, so expect too many or too few at first.
- **The Mac side.** Scheduled runs, permission to read Downloads, iCloud Drive, and the desktop app's real session records.
- **Claude as the client.** The MCP server was tested with a test client, not from the Claude app.
- **Browsers.** Only headless Chromium at three widths ([`docs/qa/`](docs/qa/2026-12-28-Q14.md)); no Safari, Firefox, real phone or screen reader.

Built with Claude Code (Claude Opus 5.5).
