import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { closeDatabase, openDatabase, type Database } from "./db.js";
import { runMigrations } from "./migrate.js";
import { validatePlayData } from "./plays/schema.js";
import { validatePlaybookData } from "./playbooks/schema.js";

interface CountRow {
  count: number;
}

interface SqliteUserRow {
  id: number;
  email: string;
  email_normalized: string;
  first_name: string;
  password_hash: string;
  role: string;
  created_at: string;
  updated_at: string;
}

interface SqliteSessionRow {
  id: string;
  user_id: number;
  expires_at: string;
  created_at: string;
}

interface SqlitePlayRow {
  id: number;
  owner_user_id: number;
  stable_id?: string | null;
  name: string;
  description: string | null;
  play_data_json: string;
  schema_version: number;
  is_starred: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface SqlitePlaybookRow {
  id: number;
  owner_user_id: number;
  stable_id?: string | null;
  name: string;
  playbook_data_json: string;
  schema_version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface SqliteUserSettingsRow {
  user_id: number;
  player_config_json: string;
  player_config_extras_json: string;
  updated_at: string;
}

interface ImportSummary {
  sourceSqlite: string;
  users: number;
  sessions: number;
  plays: number;
  playbooks: number;
  userSettings: number;
}

const __filename = fileURLToPath(import.meta.url);

function tableExists(sqlite: SqliteDatabase.Database, tableName: string): boolean {
  const row = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row);
}

function columnExists(
  sqlite: SqliteDatabase.Database,
  tableName: string,
  columnName: string,
): boolean {
  const rows = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as {
    name: string;
  }[];
  return rows.some((row) => row.name === columnName);
}

function quoteSqliteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function normalizeTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/z$/i.test(value) || /[+-]\d\d:?\d\d$/.test(value)) return value;
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(value)) {
    return `${value.replace(" ", "T")}Z`;
  }
  return value;
}

function allRows<T>(
  sqlite: SqliteDatabase.Database,
  tableName: string,
  columns: string[],
): T[] {
  if (!tableExists(sqlite, tableName)) return [];
  const selected = columns.map(quoteSqliteIdentifier).join(", ");
  return sqlite.prepare(`SELECT ${selected} FROM ${quoteSqliteIdentifier(tableName)}`).all() as T[];
}

function selectPlayRows(sqlite: SqliteDatabase.Database): SqlitePlayRow[] {
  if (!tableExists(sqlite, "plays")) return [];
  const stableColumn = columnExists(sqlite, "plays", "stable_id")
    ? "stable_id"
    : "NULL AS stable_id";
  return sqlite
    .prepare(
      `SELECT id, owner_user_id, ${stableColumn}, name, description, play_data_json, schema_version, is_starred, created_at, updated_at, deleted_at FROM plays`,
    )
    .all() as SqlitePlayRow[];
}

function selectPlaybookRows(sqlite: SqliteDatabase.Database): SqlitePlaybookRow[] {
  if (!tableExists(sqlite, "playbooks")) return [];
  const stableColumn = columnExists(sqlite, "playbooks", "stable_id")
    ? "stable_id"
    : "NULL AS stable_id";
  return sqlite
    .prepare(
      `SELECT id, owner_user_id, ${stableColumn}, name, playbook_data_json, schema_version, created_at, updated_at, deleted_at FROM playbooks`,
    )
    .all() as SqlitePlaybookRow[];
}

async function countRows(db: Database, tableName: string): Promise<number> {
  const row = await db
    .prepare(`SELECT count(*)::int AS count FROM ${tableName}`)
    .get<CountRow>();
  return row?.count ?? 0;
}

async function assertTargetIsEmpty(db: Database): Promise<void> {
  const tables = ["users", "sessions", "plays", "playbooks", "user_settings"];
  const counts = await Promise.all(
    tables.map(async (tableName) => [tableName, await countRows(db, tableName)] as const),
  );
  const nonEmpty = counts.filter(([, count]) => count > 0);
  if (nonEmpty.length > 0 && process.env.ALLOW_NONEMPTY_POSTGRES_IMPORT !== "1") {
    throw new Error(
      `Postgres target is not empty: ${nonEmpty.map(([tableName, count]) => `${tableName}=${count}`).join(", ")}. Set ALLOW_NONEMPTY_POSTGRES_IMPORT=1 only for an intentional overwrite/import into an existing target.`,
    );
  }
}

async function resetIdentitySequences(db: Database): Promise<void> {
  for (const tableName of ["users", "plays", "playbooks"]) {
    await db.exec(`
      SELECT setval(
        pg_get_serial_sequence('${tableName}', 'id'),
        GREATEST(COALESCE((SELECT max(id) FROM ${tableName}), 0), 1),
        (SELECT count(*) > 0 FROM ${tableName})
      );
    `);
  }
}

async function importRows(
  sqlite: SqliteDatabase.Database,
  db: Database,
): Promise<ImportSummary> {
  const users = allRows<SqliteUserRow>(sqlite, "users", [
    "id",
    "email",
    "email_normalized",
    "first_name",
    "password_hash",
    "role",
    "created_at",
    "updated_at",
  ]);
  const sessions = allRows<SqliteSessionRow>(sqlite, "sessions", [
    "id",
    "user_id",
    "expires_at",
    "created_at",
  ]);
  const plays = selectPlayRows(sqlite);
  const playbooks = selectPlaybookRows(sqlite);
  const userSettings = allRows<SqliteUserSettingsRow>(sqlite, "user_settings", [
    "user_id",
    "player_config_json",
    "player_config_extras_json",
    "updated_at",
  ]);

  const insertAll = db.transaction(async () => {
    for (const user of users) {
      await db
        .prepare(
          "INSERT INTO users (id, email, email_normalized, first_name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz)",
        )
        .run(
          user.id,
          user.email,
          user.email_normalized,
          user.first_name,
          user.password_hash,
          user.role,
          normalizeTimestamp(user.created_at),
          normalizeTimestamp(user.updated_at),
        );
    }

    for (const session of sessions) {
      await db
        .prepare(
          "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?::timestamptz, ?::timestamptz)",
        )
        .run(
          session.id,
          session.user_id,
          normalizeTimestamp(session.expires_at),
          normalizeTimestamp(session.created_at),
        );
    }

    for (const play of plays) {
      validatePlayData(JSON.parse(play.play_data_json));
      await db
        .prepare(
          "INSERT INTO plays (id, owner_user_id, stable_id, name, description, play_data_json, schema_version, is_starred, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz, ?::timestamptz)",
        )
        .run(
          play.id,
          play.owner_user_id,
          play.stable_id || `legacy-play-${play.id}`,
          play.name,
          play.description,
          play.play_data_json,
          play.schema_version,
          play.is_starred,
          normalizeTimestamp(play.created_at),
          normalizeTimestamp(play.updated_at),
          normalizeTimestamp(play.deleted_at),
        );
    }

    for (const playbook of playbooks) {
      validatePlaybookData(JSON.parse(playbook.playbook_data_json));
      await db
        .prepare(
          "INSERT INTO playbooks (id, owner_user_id, stable_id, name, playbook_data_json, schema_version, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz, ?::timestamptz)",
        )
        .run(
          playbook.id,
          playbook.owner_user_id,
          playbook.stable_id || `legacy-playbook-${playbook.id}`,
          playbook.name,
          playbook.playbook_data_json,
          playbook.schema_version,
          normalizeTimestamp(playbook.created_at),
          normalizeTimestamp(playbook.updated_at),
          normalizeTimestamp(playbook.deleted_at),
        );
    }

    for (const settings of userSettings) {
      await db
        .prepare(
          "INSERT INTO user_settings (user_id, player_config_json, player_config_extras_json, updated_at) VALUES (?, ?, ?, ?::timestamptz)",
        )
        .run(
          settings.user_id,
          settings.player_config_json,
          settings.player_config_extras_json,
          normalizeTimestamp(settings.updated_at),
        );
    }
  });

  await insertAll();
  await resetIdentitySequences(db);

  return {
    sourceSqlite: sqlite.name,
    users: users.length,
    sessions: sessions.length,
    plays: plays.length,
    playbooks: playbooks.length,
    userSettings: userSettings.length,
  };
}

async function verifyCounts(db: Database, summary: ImportSummary): Promise<void> {
  const expected = {
    users: summary.users,
    sessions: summary.sessions,
    plays: summary.plays,
    playbooks: summary.playbooks,
    user_settings: summary.userSettings,
  };
  for (const [tableName, expectedCount] of Object.entries(expected)) {
    const actualCount = await countRows(db, tableName);
    if (actualCount !== expectedCount) {
      throw new Error(
        `Postgres import count mismatch for ${tableName}: expected ${expectedCount}, got ${actualCount}`,
      );
    }
  }
}

export async function importSqliteToPostgres(sqliteFile: string): Promise<ImportSummary> {
  const sourceSqlite = path.resolve(sqliteFile);
  if (!fs.existsSync(sourceSqlite)) {
    throw new Error(`SQLite source database not found: ${sourceSqlite}`);
  }

  const sqlite = new SqliteDatabase(sourceSqlite, { readonly: true, fileMustExist: true });
  sqlite.pragma("query_only = ON");
  const db = openDatabase();
  try {
    await runMigrations(db);
    await assertTargetIsEmpty(db);
    const summary = await importRows(sqlite, db);
    await verifyCounts(db, summary);
    return { ...summary, sourceSqlite };
  } finally {
    sqlite.close();
    await closeDatabase(db);
  }
}

async function main(): Promise<void> {
  const sqliteFile = process.argv[2] ?? process.env.SQLITE_SOURCE_DB;
  if (!sqliteFile) {
    throw new Error("Usage: node dist-server/importSqliteToPostgres.js <source-playbook.sqlite3>");
  }
  const summary = await importSqliteToPostgres(sqliteFile);
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exit(1);
  });
}
