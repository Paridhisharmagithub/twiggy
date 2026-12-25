import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

export function createDatabasePool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return undefined;
  let parsed: URL;
  try { parsed = new URL(connectionString); }
  catch { throw new Error("DATABASE_URL must be a valid PostgreSQL connection URI."); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error("DATABASE_URL must use the postgres:// or postgresql:// protocol.");
  return new Pool({
    connectionString,
    ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.DATABASE_POOL_MAX || 8),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "twiggy-genie"
  });
}

export async function runMigrations(pool: Pool) {
  const candidates = [path.resolve(process.cwd(), "migrations"), path.resolve(process.cwd(), "apps/api/migrations")];
  const migrationsDir = candidates.find((candidate) => fs.existsSync(candidate));
  if (!migrationsDir) throw new Error("Database migrations directory was not found.");
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const appliedResult = await pool.query("SELECT filename FROM schema_migrations");
  const applied = new Set<string>(appliedResult.rows.map((row) => row.filename));
  for (const file of fs.readdirSync(migrationsDir).filter((name) => /^\d.*\.sql$/.test(name)).sort()) {
    if (applied.has(file)) continue;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
      await client.query("INSERT INTO schema_migrations(filename) VALUES($1)", [file]);
      await client.query("COMMIT");
      console.log(`Applied migration ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}
