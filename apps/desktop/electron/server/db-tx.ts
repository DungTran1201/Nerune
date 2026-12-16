import type { DatabaseSync } from "node:sqlite";

/**
 * Typed SQLite row representation returned by `StatementSync.get()` / `.all()`.
 */
export type SqliteRow = Record<string, unknown>;

/**
 * Executes `fn` inside a SQLite `BEGIN IMMEDIATE` write transaction, committing
 * on success and safely rolling back on failure while preserving the original error.
 */
export function withImmediateTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore secondary rollback failure when SQLite has already aborted the transaction
    }
    throw err;
  }
}
