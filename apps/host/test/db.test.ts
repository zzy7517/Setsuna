/*
 * The database and its migrations (`db.ts`): brought up to date once, in order, and never under
 * a migration that changed after it was applied.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { fileURLToPath } from "node:url";
import { Store } from "../src/store";

/** A directory of migrations, written as files the way they are kept. */
function migrations(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "setsuna-migrations-"));
  for (const [name, sql] of Object.entries(files))
    writeFileSync(join(dir, name), sql);
  return dir;
}

describe("migrations", () => {
  it("are read in numeric order, and a file that is not one is an error", () => {
    const dir = migrations({
      "0002-two.sql": "SELECT 2;",
      "0001-one.sql": "SELECT 1;",
      "0010-ten.sql": "SELECT 10;",
    });
    try {
      expect(loadMigrations(dir).map((migration) => migration.id)).toEqual([
        "0001-one",
        "0002-two",
        "0010-ten",
      ]);
      writeFileSync(join(dir, "notes.txt"), "");
      expect(() => loadMigrations(dir)).toThrow(/not a migration: notes\.txt/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const twice = migrations({ "0001-a.sql": "", "0001-b.sql": "" });
    try {
      expect(() => loadMigrations(twice)).toThrow(/claim one number/);
    } finally {
      rmSync(twice, { recursive: true, force: true });
    }
  });

  it("apply once, each in its own transaction, and are recorded with a checksum", () => {
    const dir = migrations({
      "0001-first.sql":
        "CREATE TABLE a (id TEXT); INSERT INTO a VALUES ('one');",
      "0002-second.sql": "CREATE TABLE b (id TEXT);",
    });
    try {
      const db = openDatabase(":memory:");
      expect(applyMigrations(db, loadMigrations(dir))).toEqual([
        "0001-first",
        "0002-second",
      ]);
      expect(applyMigrations(db, loadMigrations(dir))).toEqual([]);
      const kept = db
        .prepare("SELECT id, checksum FROM schema_migration ORDER BY id")
        .all();
      expect(kept.map((row) => (row as { id: string }).id)).toEqual([
        "0001-first",
        "0002-second",
      ]);
      expect((kept[0] as { checksum: string }).checksum).toMatch(
        /^[0-9a-f]{64}$/,
      );
      expect(db.prepare("SELECT id FROM a").all()).toEqual([{ id: "one" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("are refused when one changed after it was applied", () => {
    const dir = migrations({ "0001-first.sql": "CREATE TABLE a (id TEXT);" });
    try {
      const db = openDatabase(":memory:");
      applyMigrations(db, loadMigrations(dir));
      writeFileSync(
        join(dir, "0001-first.sql"),
        "CREATE TABLE a (id INTEGER);",
      );
      expect(() => applyMigrations(db, loadMigrations(dir))).toThrow(
        /0001-first changed after it was applied/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leave nothing behind when one fails", () => {
    const dir = migrations({
      "0001-first.sql": "CREATE TABLE a (id TEXT);",
      "0002-broken.sql": "CREATE TABLE b (id TEXT); THIS IS NOT SQL;",
    });
    try {
      const db = openDatabase(":memory:");
      expect(() => applyMigrations(db, loadMigrations(dir))).toThrow(
        /0002-broken: /,
      );
      // The one before it was applied on its own, and stays; the broken one left nothing.
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE name = 'b'").get(),
      ).toBeUndefined();
      expect(applyMigrations(db, loadMigrations(dir).slice(0, 1))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("do not all have to succeed at once for the ones before to count", () => {
    const dir = migrations({
      "0001-first.sql": "CREATE TABLE a (id TEXT);",
      "0002-broken.sql": "THIS IS NOT SQL;",
    });
    try {
      const db = openDatabase(":memory:");
      expect(() => applyMigrations(db, loadMigrations(dir))).toThrow(
        /0002-broken: /,
      );
      expect(db.prepare("SELECT id FROM schema_migration").all()).toEqual([
        { id: "0001-first" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the host's own, bring up a schema whose foreign keys all point somewhere", () => {
    const db = openDatabase(":memory:");
    const applied = applyMigrations(
      db,
      loadMigrations(
        fileURLToPath(new URL("../src/migrations/", import.meta.url)),
      ),
    );
    expect(applied).toEqual([
      "0001-init",
      "0002-tasks",
      "0003-task-runs",
      "0004-projects",
      "0005-unused-indexes",
    ]);
    // The three `0003` made that nothing reads are gone, and the three still read are there.
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('task_run', 'session') AND name LIKE 'task_run_%' ORDER BY name",
        )
        .all(),
    ).toEqual([{ name: "task_run_open" }, { name: "task_run_task" }]);
    // Every foreign key is declared against a table that exists, and violations are enforced.
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(() =>
      db
        .prepare(
          "INSERT INTO agent (name, runtime, machine_id, created_at, updated_at) VALUES ('A', 'claude', 'no-machine', 0, 0)",
        )
        .run(),
    ).toThrow();
  });
});

describe("the store", () => {
  it("runs between BEGIN and COMMIT, and takes back what a failing one wrote", () => {
    const db = new DatabaseSync(":memory:");
    const store = new Store(db);
    db.exec("CREATE TABLE t (id TEXT)");
    expect(
      store.transaction(
        () => (
          store.run("INSERT INTO t VALUES ('a')"),
          store.value<number>("SELECT COUNT(*) FROM t")
        ),
      ),
    ).toBe(1);
    expect(() =>
      store.transaction(() => {
        store.run("INSERT INTO t VALUES ('b')");
        throw new Error("half way");
      }),
    ).toThrow("half way");
    expect(store.value<number>("SELECT COUNT(*) FROM t")).toBe(1);
  });

  it("joins a transaction opened inside another to the outer one", () => {
    const db = new DatabaseSync(":memory:");
    const store = new Store(db);
    db.exec("CREATE TABLE t (id TEXT)");
    const inner = store.transaction(() =>
      store.transaction(
        () => (store.run("INSERT INTO t VALUES ('a')"), "inner"),
      ),
    );
    expect(inner).toBe("inner");
    expect(store.value<number>("SELECT COUNT(*) FROM t")).toBe(1);
    // A failure inside that the outer one catches still rolls the outer one back: no caller can
    // commit half of a change.
    expect(() =>
      store.transaction(() => {
        store.run("INSERT INTO t VALUES ('b')");
        try {
          store.transaction(() => {
            store.run("INSERT INTO t VALUES ('c')");
            throw new Error("inner");
          });
        } catch {
          // Caught on purpose: the outer one goes on, and must still not commit.
        }
        return "outer";
      }),
    ).toThrow(/transaction inside this one failed/);
    expect(store.value<number>("SELECT COUNT(*) FROM t")).toBe(1);
    // And the store is usable again: no transaction was left open by the throw.
    expect(
      store.transaction(() => store.run("INSERT INTO t VALUES ('d')").changes),
    ).toBe(1);
    expect(store.value<number>("SELECT COUNT(*) FROM t")).toBe(2);
    expect(store.value<string>("SELECT id FROM t ORDER BY id LIMIT 1")).toBe(
      "a",
    );
    expect(
      store.get<{ id: string }>("SELECT id FROM t WHERE id = 'zzz'"),
    ).toBeUndefined();
    expect(
      store
        .all<{ id: string }>("SELECT id FROM t ORDER BY id")
        .map((row) => row.id),
    ).toEqual(["a", "d"]);
  });
});
