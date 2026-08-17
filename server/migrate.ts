import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface Migration {
  id: number;
  name: string;
  sql: string;
}

export function loadMigrations(migrationsDirectory?: string): Migration[] {
  const migrationDirectoryCandidates = [
    path.join(__dirname, "migrations"),
    path.resolve(__dirname, "..", "server", "migrations"),
  ];
  const migrationsDir =
    migrationsDirectory ??
    migrationDirectoryCandidates.find((candidate) => fs.existsSync(candidate));

  if (!migrationsDir) {
    throw new Error(
      `Unable to find migrations directory. Checked: ${migrationDirectoryCandidates.join(", ")}`,
    );
  }
  const entries = fs.readdirSync(migrationsDir).filter((name) => {
    const full = path.join(migrationsDir, name);
    return fs.statSync(full).isFile() && name.endsWith(".sql");
  });

  const migrations = entries
    .map((name) => {
      const match = /^(\d+)_(.+)\.sql$/.exec(name);
      if (!match) {
        throw new Error(`Invalid migration filename: ${name}`);
      }
      const id = Number.parseInt(match[1], 10);
      const sql = fs.readFileSync(path.join(migrationsDir, name), "utf-8");
      return { id, name: match[2], sql };
    })
    .sort((a, b) => a.id - b.id);

  const seen = new Set<number>();
  for (const migration of migrations) {
    if (seen.has(migration.id)) {
      throw new Error(`Duplicate migration id: ${migration.id}`);
    }
    seen.add(migration.id);
  }

  return migrations;
}

export async function getAppliedMigrations(db: Database): Promise<Migration[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id integer PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  return db
    .prepare(
      "SELECT id, name, applied_at AS appliedAt FROM schema_migrations ORDER BY id",
    )
    .all() as Promise<Migration[]>;
}

export async function runMigrations(
  db: Database,
  migrations?: Migration[],
): Promise<Migration[]> {
  const allMigrations = migrations ?? loadMigrations();
  await getAppliedMigrations(db);

  const appliedRows = await db
    .prepare("SELECT id FROM schema_migrations")
    .all<{ id: number }>();
  const applied = new Set(appliedRows.map((row) => row.id));

  const pending = allMigrations.filter((migration) => !applied.has(migration.id));

  for (const migration of pending) {
    const applyMigration = db.transaction(async () => {
      await db.exec(migration.sql);
      await db
        .prepare("INSERT INTO schema_migrations (id, name) VALUES (?, ?)")
        .run(migration.id, migration.name);
    });
    await applyMigration();
  }

  return pending;
}
