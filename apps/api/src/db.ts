import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

export function createDatabasePool() {
  if (!process.env.DATABASE_URL) return undefined;
  return new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "true" ? {rejectUnauthorized:false} : undefined
  });
}

export async function runMigrations(pool:Pool) {
  const migrationsDir=[path.resolve(process.cwd(),"migrations"),path.resolve(process.cwd(),"apps/api/migrations")].find(p=>fs.existsSync(p))!;
  for(const file of fs.readdirSync(migrationsDir).filter(name=>/^\d.*\.sql$/.test(name)).sort()){
    await pool.query(fs.readFileSync(path.join(migrationsDir,file),"utf8"));
  }
}
