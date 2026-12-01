import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Uninstall cleanup, scope updates, shop/redact and the session adapter's
// findSessionsByShop all filter Session by shop. This applies every migration,
// in order, to an in-memory SQLite database and checks that SQLite plans those
// statements with the shop index instead of a full table scan.
//
// node:sqlite ships with Node 22.13+ (the CI version). On older runtimes the
// suite is skipped rather than failed.

interface Statement {
  all: (...params: unknown[]) => Record<string, unknown>[];
}

interface Database {
  exec: (sql: string) => void;
  prepare: (sql: string) => Statement;
}

function loadSqlite(): (new (path: string) => Database) | null {
  try {
    const require = createRequire(import.meta.url);

    return (require("node:sqlite") as { DatabaseSync: new (path: string) => Database })
      .DatabaseSync;
  } catch {
    return null;
  }
}

const DatabaseSync = loadSqlite();
const migrationsDir = join(__dirname, "..", "..", "prisma", "migrations");

function migratedDatabase(): Database {
  const db = new DatabaseSync!(":memory:");
  const migrations = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const name of migrations) {
    db.exec(readFileSync(join(migrationsDir, name, "migration.sql"), "utf8"));
  }

  return db;
}

function plan(db: Database, sql: string): string {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all("example-shop.myshopify.com")
    .map((row) => String(row.detail))
    .join("\n");
}

describe.skipIf(DatabaseSync === null)("Session shop index", () => {
  it("is created by the migrations", () => {
    const indexes = migratedDatabase()
      .prepare("SELECT name FROM pragma_index_list('Session')")
      .all()
      .map((row) => row.name);

    expect(indexes).toContain("Session_shop_idx");
  });

  it.each([
    ["findSessionsByShop", 'SELECT * FROM "Session" WHERE "shop" = ?'],
    ["uninstall and shop/redact cleanup", 'DELETE FROM "Session" WHERE "shop" = ?'],
    ["scope update", `UPDATE "Session" SET "scope" = 'read_products' WHERE "shop" = ?`],
  ])("is used by the %s lookup", (_name, sql) => {
    const detail = plan(migratedDatabase(), sql);

    expect(detail).toContain("USING INDEX Session_shop_idx");
    expect(detail).not.toMatch(/^SCAN "?Session"?$/m);
  });
});
