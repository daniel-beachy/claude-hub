# Cloud runs: how to work on Claude Hub with no Mac

2026-12-20 · Everything a cloud run needs to build the next piece of Claude Hub on its own. Read this, then `docs/PLAN.md`, then start.

## What you have and don't have

- **You have:** this repo, Node and npm, internet access for packages, and the made-up fixtures in `fixtures/`.
- **You don't have:** the owner's Mac, his chats, his exports, his brain repo, his Obsidian vault, or anyone to answer questions. Nobody will reply during the run.
- **Never** try to reach the owner's real data or ask for it. Build and test only on fixtures.

## Start of every run

1. `node -v`. The repo needs **Node 22.18 or newer** (it uses `node:sqlite` and runs `.ts` files directly). Node 22 prints an "SQLite is an experimental feature" warning; ignore it. The cloud environment had Node 22 on 2026-12-19, and the checks passed on Node 22.24 on 2026-12-20. If `node -v` is older than 22.18, get Node 24, trying these in order:
   - `npm install --prefix "$HOME/.node24" node@24 && export PATH="$HOME/.node24/node_modules/node/bin:$PATH"` (worked on the Mac 2026-12-20; puts Node 24 first on PATH for the whole run, including `npm` scripts)
   - `npx -y node@24 --version` to confirm it can be fetched, then use the first method's path, or run single commands as `npx -y node@24 <script>`
   - `nvm install 24 && nvm use 24`, if `nvm` exists

   Stop only if all of these fail: note it under Build notes in `docs/PLAN.md`, push that, and stop.
2. `npm ci`
3. `npm run check` (lint, typecheck, tests, privacy guard). It should pass before you change anything. If it doesn't, fixing it is your first job.
4. Read the rules in `docs/cruise-queue.md` (locks, log, wip branches), then `docs/PLAN.md` §14 and take the first item not marked `[x]` whose prerequisites are done. Read the sections it points to.

## While working

- Follow `docs/PLAN.md`. Don't re-decide what it settles. If it's wrong, follow its "When the plan is wrong".
- Keep to the layout in PLAN §3: logic in `packages/core`, Node-only code in `packages/server`, UI in `packages/web`.
- Every behavior gets a test against fixtures. Add fixture cases when you need them, in the same format as the existing ones, following `fixtures/README.md`: fictional people and topics only.
- Commit in small steps with clear messages. End each commit message with:
  `Co-Authored-By: Claude <noreply@anthropic.com>` (use the model line your harness gives you, if any).
- If a choice is really the owner's (scope, privacy, anything touching real data), write it in `docs/QUESTIONS.md` with your default, use the default, and keep going.

## Privacy (the repo is public)

- Fixtures are made up. Don't copy real-looking personal data from anywhere.
- Never commit `*.sqlite`, `*.db`, `*.zip` or `*.jsonl` outside `fixtures/`. `.gitignore`, the pre-commit hook and `npm run guard` enforce this; don't weaken them.
- Logs and errors print IDs and counts, never message text.

## Finishing an item

1. `npm run check` passes. If the item touched the dashboard, `npm run build` passes too.
2. Mark it `- [x]` in PLAN §14 and add a dated line under Build notes for anything surprising or left for later.
3. Merge your `claude/wip-<item>` branch and push to `main`: `git pull --rebase origin main && git push origin main`. If the push fails, retry once after rebasing; if it still fails, push to a branch `claude/<item>` and note it under Build notes.
4. If there's time and usage left, take the next item.

## If something blocks you

- A test you can't make pass, a package that won't install, a format question: write what you tried in Build notes, leave the item unchecked, and move to the next item that doesn't depend on it.
- Never stop to wait for an answer.

## Useful commands

```
npm run check        # lint + typecheck + tests + privacy guard
npm test             # tests only
npm run guard        # privacy guard only
npm run ch -- <cmd>  # the CLI, once it exists, e.g. npm run ch -- import fixtures/claude-ai/export-2026-11-01 --data /tmp/ch
```

Use a temp data folder (`--data /tmp/ch-<something>`) for anything that writes a database, never a path inside the repo.
