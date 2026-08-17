import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "./db.js";
import { loadMigrations, runMigrations } from "./migrate.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "./test/db.js";

describe("migrations", () => {
  let testDb: TestDatabase;
  let db: Database;
  let tempDir: string;

  beforeEach(async () => {
    testDb = await createTestDb({ migrate: false });
    db = testDb.db;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-migration-test-"));
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("creates schema_migrations table and applies only new migrations", async () => {
    const migrationsDir = path.join(tempDir, "migrations");
    fs.mkdirSync(migrationsDir, { recursive: true });
    fs.writeFileSync(
      path.join(migrationsDir, "001_create_schema_migrations.sql"),
      "SELECT 1;",
    );
    fs.writeFileSync(
      path.join(migrationsDir, "002_create_users.sql"),
      "CREATE TABLE users (id integer PRIMARY KEY);",
    );

    const migrations = loadMigrations(migrationsDir);
    expect(migrations).toHaveLength(2);

    const pending1 = await runMigrations(db, migrations);
    expect(pending1.map((m) => m.id)).toEqual([1, 2]);

    const pending2 = await runMigrations(db, migrations);
    expect(pending2).toHaveLength(0);

    const tables = await db
      .prepare(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()",
      )
      .all<{ name: string }>();
    const names = tables.map((row) => row.name);
    expect(names).toContain("schema_migrations");
    expect(names).toContain("users");
  });

  it("rolls back a failed migration and does not mark it applied", async () => {
    await expect(
      runMigrations(db, [
        {
          id: 1,
          name: "failed_migration",
          sql: "CREATE TABLE failed_migration_probe (id integer PRIMARY KEY); SELECT * FROM missing_table;",
        },
      ]),
    ).rejects.toThrow();

    const tables = await db
      .prepare(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()",
      )
      .all<{ name: string }>();
    const names = tables.map((row) => row.name);
    expect(names).toContain("schema_migrations");
    expect(names).not.toContain("failed_migration_probe");

    const applied = await db
      .prepare("SELECT id FROM schema_migrations WHERE id = 1")
      .all();
    expect(applied).toHaveLength(0);
  });

  it("backfills stable ids and enforces owner-level uniqueness across soft deletes", async () => {
    const migrations = loadMigrations();
    await runMigrations(db, migrations.filter((migration) => migration.id <= 6));

    const now = new Date().toISOString();
    const userResult = await db.prepare(
      "INSERT INTO users (email, email_normalized, first_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("stable@example.com", "stable@example.com", "Stable", "hash", now, now);
    const userId = Number(userResult.lastInsertRowid);
    await db.prepare(
      "INSERT INTO plays (owner_user_id, name, play_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(userId, "Old Play", "{}", 1, now, now);
    await db.prepare(
      "INSERT INTO playbooks (owner_user_id, name, playbook_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(userId, "Old Book", "{}", 1, now, now);

    await runMigrations(db, migrations);

    const play = await db.prepare("SELECT id, stable_id FROM plays").get<{ id: number; stable_id: string }>();
    const playbook = await db.prepare("SELECT id, stable_id FROM playbooks").get<{ id: number; stable_id: string }>();
    expect(play?.stable_id).toEqual(expect.any(String));
    expect(playbook?.stable_id).toEqual(expect.any(String));

    await db.prepare("UPDATE plays SET deleted_at = datetime('now') WHERE id = ?").run(play?.id);
    await expect(
      db.prepare(
        "INSERT INTO plays (owner_user_id, stable_id, name, play_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(userId, play?.stable_id, "Duplicate", "{}", 1, now, now),
    ).rejects.toThrow();
    await expect(
      db.prepare(
        "INSERT INTO playbooks (owner_user_id, stable_id, name, playbook_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(userId, null, "Missing Stable", "{}", 1, now, now),
    ).rejects.toThrow();
  });
});
