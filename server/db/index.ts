import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import pg from "pg";
import * as schema from "./schema.ts";
import { parseEnvInt } from "../lib/security.ts";

const { Pool } = pg;

const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/iiitt_sports";

const isLocalhost =
  databaseUrl.includes("localhost") ||
  databaseUrl.includes("127.0.0.1") ||
  databaseUrl.includes("::1");

const poolMax = parseEnvInt(process.env.PG_POOL_MAX, 20);
const statementTimeoutMs = parseEnvInt(process.env.PG_STATEMENT_TIMEOUT_MS, 8000);

function buildSslConfig(): false | { rejectUnauthorized: boolean; ca?: string } {
  if (isLocalhost) return false;
  const allowSelfSigned = process.env.DB_ALLOW_SELF_SIGNED === "true";
  const caCert = process.env.DB_CA_CERT?.trim();
  if (caCert) {
    return {
      rejectUnauthorized: !allowSelfSigned,
      ca: caCert.replace(/\\n/g, "\n"),
    };
  }
  return {
    rejectUnauthorized: !allowSelfSigned,
  };
}

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: buildSslConfig(),
  max: Number.isFinite(poolMax) && poolMax > 0 ? poolMax : 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  statement_timeout:
    Number.isFinite(statementTimeoutMs) && statementTimeoutMs > 0 ? statementTimeoutMs : 8000,
});

export const db = drizzle(pool, { schema });

export async function pruneExpiredIdempotencyKeys(retentionDays = 7): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const result = await db.execute(
      sql`DELETE FROM idempotency_keys WHERE created_at < ${cutoff}`
    );
    return Number((result as { rowCount?: number }).rowCount ?? 0);
  } catch (err) {
    console.warn("[DB] Failed to prune idempotency_keys:", (err as Error).message);
    return 0;
  }
}

let pruneTimerStarted = false;

function scheduleIdempotencyPruning(): void {
  if (pruneTimerStarted) return;
  pruneTimerStarted = true;
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  const timer = setInterval(() => {
    pruneExpiredIdempotencyKeys(7).catch(() => {});
  }, SIX_HOURS_MS);
  timer.unref();
}

export async function verifyDatabaseConnection(): Promise<boolean> {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    pruneExpiredIdempotencyKeys(7).catch(() => {});
    scheduleIdempotencyPruning();
    return true;
  } catch (err) {
    console.error("[DB] Connection verification failed:", (err as Error).message);
    if (process.env.NODE_ENV === "production") {
      console.error("[DB] Fatal: Exiting because NODE_ENV=production requires live PostgreSQL.");
      process.exit(1);
    }
    return false;
  }
}