import crypto from "node:crypto";
import pg from "pg";
import { closeDatabase, openDatabase, type Database } from "../db.js";
import { runMigrations } from "../migrate.js";

const { Pool } = pg;

export interface TestDatabase {
  db: Database;
  schema: string;
}

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://playbook:playbook@127.0.0.1:55432/playbook_test";

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function schemaConnectionString(schema: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.searchParams.set("options", `-c search_path=${schema}`);
  return url.toString();
}

export async function createTestDb(options: { migrate?: boolean } = {}): Promise<TestDatabase> {
  const schema = `test_${crypto.randomUUID().replace(/-/g, "")}`;
  const admin = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await admin.query(`CREATE SCHEMA ${quoteIdent(schema)}`);
  } finally {
    await admin.end();
  }

  const db = openDatabase({ connectionString: schemaConnectionString(schema) });
  if (options.migrate !== false) {
    await runMigrations(db);
  }
  return { db, schema };
}

export async function cleanupTestDb(testDb: TestDatabase): Promise<void> {
  await closeDatabase(testDb.db);
  const admin = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await admin.query(`DROP SCHEMA IF EXISTS ${quoteIdent(testDb.schema)} CASCADE`);
  } finally {
    await admin.end();
  }
}
