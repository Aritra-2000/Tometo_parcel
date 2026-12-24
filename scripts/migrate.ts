import { query } from "../src/db";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

async function main() {
  await query(`CREATE SCHEMA IF NOT EXISTS public`);
  await query(
    `CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`,
  );

  const migrationsDir = join(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();

  const baseCheck = await query(`SELECT to_regclass('public.users') AS t`);
  if (baseCheck.rows[0].t) {
    await query(
      `INSERT INTO _migrations (name) VALUES ('001_schema.sql') ON CONFLICT DO NOTHING`,
    );
  }

  for (const file of files) {
    const done = await query(`SELECT 1 FROM _migrations WHERE name = $1`, [file]);
    if (done.rows.length > 0) {
      console.log(`Skipped (applied): ${file}`);
      continue;
    }
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    console.log(`Applying migration: ${file}`);
    await query(sql);
    await query(`INSERT INTO _migrations (name) VALUES ($1)`, [file]);
    console.log(`Applied: ${file}`);
  }

  console.log("Migrations up to date.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
