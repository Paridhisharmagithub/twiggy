import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

export function createDatabasePool() {
  if (!process.env.DATABASE_URL) return undefined;
  if (process.env.NEON_HOST_IP) {
    const url=new URL(process.env.DATABASE_URL);
    const hostname=url.hostname;
    return new Pool({
      host:process.env.NEON_HOST_IP,
      port:Number(url.port||5432),
      database:url.pathname.slice(1),
      user:decodeURIComponent(url.username),
      password:decodeURIComponent(url.password),
      ssl:{rejectUnauthorized:false,servername:hostname}
    });
  }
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
