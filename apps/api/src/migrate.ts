import dotenv from "dotenv";
dotenv.config({path:["../../.env",".env"]});
import {createDatabasePool,runMigrations} from "./db.js";

const pool=createDatabasePool(process.env.DATABASE_URL_UNPOOLED, "DATABASE_URL_UNPOOLED");
if(!pool) throw new Error("DATABASE_URL_UNPOOLED is required for migrations. Set it to the direct Neon/PostgreSQL connection URI.");
await runMigrations(pool);
await pool.end();
console.log("Migrations complete");
