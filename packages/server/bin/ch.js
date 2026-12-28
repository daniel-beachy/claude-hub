#!/usr/bin/env node
// Node 22 warns that its built-in SQLite is experimental; that's known and tested.
const { emitWarning } = process;
process.emitWarning = (warning, ...rest) => {
  if (!String(warning).includes("SQLite is an experimental feature")) emitWarning.call(process, warning, ...rest);
};
const { main } = await import("../src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
