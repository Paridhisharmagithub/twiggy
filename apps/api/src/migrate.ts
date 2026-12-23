import dotenv from "dotenv";
dotenv.config({path:["../../.env",".env"]});
import {createDatabasePool,runMigrations} from "./db.js";

const pool=createDatabasePool();
if(!pool){console.error("DATABASE_URL is required");process.exit(1);}
await runMigrations(pool);
await pool.end();
console.log("Migrations complete");
