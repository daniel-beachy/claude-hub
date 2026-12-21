#!/usr/bin/env node
// Privacy guard: this repo is public. Refuse data files (databases, archives,
// transcripts, spreadsheets, chat exports) anywhere outside fixtures/.
// `node scripts/guard.mjs` checks every tracked file; `--staged` checks the commit being made.
import { execFileSync } from "node:child_process";

const staged = process.argv.includes("--staged");
const args = staged
  ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR"]
  : ["ls-files", "--cached", "--others", "--exclude-standard"];
let names = [];
try {
  names = execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
} catch {
  console.error("guard: not a git repository; nothing to check");
  process.exit(0);
}
const blocked = /\.(sqlite|sqlite3|db|db-wal|db-shm|zip|tgz|gz|jsonl|csv|mbox)$/i;
// The claude.ai export's own JSON files: the manifest holds private download links.
const exportFile =
  /(^|\/)(manifest-[^/]*|conversations|users|login_history|time_spent|artifacts|MyActivity)\.(json|html)$/i;
const bad = names.filter((n) => (blocked.test(n) || exportFile.test(n)) && !/^fixtures\//.test(n));
if (bad.length) {
  console.error("guard: refusing data files outside fixtures/ (this repo is public):");
  for (const n of bad) console.error(`  ${n}`);
  process.exit(1);
}
console.log(`guard: ok (${names.length} files checked)`);
