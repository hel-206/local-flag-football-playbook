import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";

const { Pool, types } = pg;

types.setTypeParser(1114, (value) => new Date(`${value}Z`).toISOString());
types.setTypeParser(1184, (value) => new Date(value).toISOString());
types.setTypeParser(114, (value) => value);
types.setTypeParser(3802, (value) => value);

export interface DatabaseConfig {
  connectionString?: string;
}

export interface RunResult {
  changes: number;
  lastInsertRowid?: number | string;
}

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface PreparedStatement {
  all<T = unknown>(...params: unknown[]): Promise<T[]>;
  get<T = unknown>(...params: unknown[]): Promise<T | undefined>;
  run(...params: unknown[]): Promise<RunResult>;
}

export interface Database {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  prepare(sql: string): PreparedStatement;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: () => T | Promise<T>): () => Promise<T>;
  close(): Promise<void>;
}

const transactionClient = new AsyncLocalStorage<pg.PoolClient>();

function translateSql(sql: string): string {
  let nextParam = 1;
  let translated = "";
  for (const char of sql) {
    if (char === "?") {
      translated += `$${nextParam}`;
      nextParam += 1;
    } else {
      translated += char;
    }
  }

  return translated.replace(/datetime\('now'\)/g, "now()");
}

function sqlWithReturningId(sql: string): string {
  const normalized = sql.trim().toLowerCase();
  if (/\breturning\b/i.test(sql)) return sql;
  if (
    normalized.startsWith("insert into users ") ||
    normalized.startsWith("insert into plays ") ||
    normalized.startsWith("insert into playbooks ") ||
    normalized.startsWith("insert into play_shares ") ||
    normalized.startsWith("insert into playbook_shares ") ||
    normalized.startsWith("insert into edit_locks ")
    || normalized.startsWith("insert into organizations ")
    || normalized.startsWith("insert into teams ")
    || normalized.startsWith("insert into organization_invitations ")
  ) {
    return `${sql} RETURNING id`;
  }
  return sql;
}

export function getDatabaseUrl(config: DatabaseConfig = {}): string | undefined {
  return config.connectionString ?? process.env.DATABASE_URL;
}

function hasPostgresEnvironment(): boolean {
  return Boolean(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER);
}

export function openDatabase(config: DatabaseConfig = {}): Database {
  const connectionString = getDatabaseUrl(config);
  if (!connectionString && !hasPostgresEnvironment()) {
    throw new Error("DATABASE_URL or PGHOST, PGDATABASE, and PGUSER are required");
  }
  const pool = new Pool(connectionString ? { connectionString } : undefined);

  const query = async <T = unknown>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> => {
    const client = transactionClient.getStore();
    const result = client
      ? await client.query(translateSql(sql), params)
      : await pool.query(translateSql(sql), params);
    return {
      rows: result.rows as T[],
      rowCount: result.rowCount ?? 0,
    };
  };

  return {
    query,
    prepare(sql: string): PreparedStatement {
      return {
        all<T = unknown>(...params: unknown[]) {
          return query<T>(sql, params).then((result) => result.rows);
        },
        get<T = unknown>(...params: unknown[]) {
          return query<T>(sql, params).then((result) => result.rows[0]);
        },
        async run(...params: unknown[]) {
          const result = await query<{ id?: number | string }>(
            sqlWithReturningId(sql),
            params,
          );
          return {
            changes: result.rowCount,
            lastInsertRowid: result.rows[0]?.id,
          };
        },
      };
    },
    async exec(sql: string) {
      await query(sql);
    },
    transaction<T>(fn: () => T | Promise<T>) {
      return async () => {
        const existingClient = transactionClient.getStore();
        if (existingClient) {
          return fn();
        }

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await transactionClient.run(client, fn);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      };
    },
    async close() {
      await pool.end();
    },
  };
}

export async function closeDatabase(db: Database): Promise<void> {
  await db.close();
}
