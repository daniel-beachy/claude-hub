# Claude Hub

One local, searchable archive of my AI chats: claude.ai, Gemini and Claude Code sessions. It runs on my Mac, gives Claude sessions an MCP server to search the chats alongside my notes, finds conversations I left hanging, and shows what I've been asking and deciding over time.

**Status:** planned, not built yet. The design and build queue are in [`docs/PLAN.md`](docs/PLAN.md).

## What it does (planned)

- **Archive:** imports the claude.ai account export, a Google Takeout of Gemini activity, and local Claude Code transcripts (conversation text only) into one SQLite database. Raw exports are kept untouched.
- **Search:** full-text search with snippets and filters, in a local dashboard and from any Claude session through MCP.
- **Open loops:** rules flag chats that stopped mid-thread, a Claude session judges them, and I close them out.
- **Insights:** topics over time, decisions vs advice, recurring questions, ideas never saved.
- **Backups:** dated, verified copies to iCloud Drive.

## Privacy

Everything runs on my Mac. This repo holds code and made-up fixtures only; no real chats, exports or databases are ever committed, and a pre-commit hook and CI check enforce that.

## Development

Needs Node 22.18 or newer.

```
npm ci
npm run check
```

Cloud agents: start with [`docs/CLOUD.md`](docs/CLOUD.md).

## What couldn't be verified yet

- The importers on real data. Their fixtures follow the real claude.ai export and Gemini Takeout formats (checked in December 2026, `docs/formats/`), but the first import of real files happens on my Mac after the build.

Built with Claude Code (Claude Opus 5.5).
