import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type TwiggyDb = NodePgDatabase<typeof schema>;

declare global {
  var __twiggyPgPool: Pool | undefined;
  var __twiggyDb: TwiggyDb | undefined;
}

function getPool(): Pool {
  if (globalThis.__twiggyPgPool) {
    return globalThis.__twiggyPgPool;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  const isLocal =
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1");

  const pool = new Pool({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: process.env.NODE_ENV === "production" ? 3 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 8_000,
    allowExitOnIdle: true,
  });

  // Always cache globally so warm serverless isolates reuse the same pool.
  globalThis.__twiggyPgPool = pool;

  return pool;
}

export function getDb(): TwiggyDb {
  if (!globalThis.__twiggyDb) {
    globalThis.__twiggyDb = drizzle(getPool(), { schema });
  }
  return globalThis.__twiggyDb;
}

// Lazy proxy so importing `db` during build/typecheck does not fail without DATABASE_URL.
export const db: TwiggyDb = new Proxy({} as TwiggyDb, {
  get(_target, prop, receiver) {
    return Reflect.get(getDb(), prop, receiver);
  },
});

export async function closeDbPool(): Promise<void> {
  if (globalThis.__twiggyPgPool) {
    await globalThis.__twiggyPgPool.end();
    globalThis.__twiggyPgPool = undefined;
    globalThis.__twiggyDb = undefined;
  }
}

export type { TwiggyDb };
