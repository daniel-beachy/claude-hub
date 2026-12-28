import type { SqlDriver } from "./db/driver.ts";
import { ulid } from "./util/id.ts";

/** What core needs from outside, so tests can pin the clock and use a temp database. */
export interface CoreDeps {
  db: SqlDriver;
  now: () => Date;
  newId: () => string;
}

export function coreDeps(db: SqlDriver, now: () => Date = () => new Date()): CoreDeps {
  return { db, now, newId: () => ulid(now().getTime()) };
}
