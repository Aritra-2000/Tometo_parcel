import { Pool, PoolClient } from "pg";
import { config } from "./config";
import { logger } from "./common/logger";

export const pool = new Pool({
  connectionString: config.databaseUrl,
});

export async function query(text: string, params?: unknown[]) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    return res;
  } finally {
    const duration = Date.now() - start;
    logger.debug({ query: text, params, duration }, "db query");
  }
}

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

let dbClosed = false;

export async function closeDb() {
  if (dbClosed) return;
  dbClosed = true;
  await pool.end();
}
