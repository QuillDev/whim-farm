import type { DatabaseSync, StatementSync } from "node:sqlite";

const cache = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

export function stmt(db: DatabaseSync, sql: string): StatementSync {
  let map = cache.get(db);
  if (!map) cache.set(db, map = new Map());
  let prepared = map.get(sql);
  if (!prepared) {
    prepared = db.prepare(sql);
    map.set(sql, prepared);
  }
  return prepared;
}
