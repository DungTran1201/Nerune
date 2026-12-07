import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { withImmediateTx } from "../electron/server/db-tx.js";

describe("SQLite Unit-of-Work helper (withImmediateTx)", () => {
  it("commits writes atomically and returns callback value on success", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");

    const insertedId = withImmediateTx(db, () => {
      db.prepare("INSERT INTO items (id, name) VALUES (?, ?)").run(1, "alpha");
      return 1;
    });

    expect(insertedId).toBe(1);
    const row = db.prepare("SELECT name FROM items WHERE id = 1").get() as
      { name: string } | undefined;
    expect(row?.name).toBe("alpha");
    db.close();
  });

  it("rolls back partial writes and rethrows original error when callback fails", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");

    expect(() =>
      withImmediateTx(db, () => {
        db.prepare("INSERT INTO items (id, name) VALUES (?, ?)").run(1, "temp");
        throw new Error("boom_inside_tx");
      }),
    ).toThrow("boom_inside_tx");

    const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM items").get() as {
      cnt: number;
    };
    expect(countRow.cnt).toBe(0);
    db.close();
  });

  it("preserves original error even if transaction was already aborted by SQLite", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY)");

    expect(() =>
      withImmediateTx(db, () => {
        // Closing inside callback simulates mid-tx failure where ROLLBACK also throws
        db.close();
        throw new Error("primary_failure");
      }),
    ).toThrow("primary_failure");
  });
});
