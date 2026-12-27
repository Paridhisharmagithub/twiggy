import dotenv from "dotenv";
dotenv.config({path:["../../.env",".env"]});
import fs from "node:fs";
import path from "node:path";
import {createDatabasePool,runMigrations} from "./db.js";

const pool=createDatabasePool(process.env.DATABASE_URL_UNPOOLED, "DATABASE_URL_UNPOOLED");
if(!pool) throw new Error("DATABASE_URL_UNPOOLED is required for seeding. Set it to the direct Neon/PostgreSQL connection URI.");
await runMigrations(pool);

const candidates=[path.resolve(process.cwd(),"dataset/twiggy_genie_v1"),path.resolve(process.cwd(),"../../dataset/twiggy_genie_v1")];
const root=candidates.find(p=>fs.existsSync(p));
if(!root) throw new Error("Twiggy dataset directory not found");
const restaurants=JSON.parse(fs.readFileSync(path.join(root,"restaurants.json"),"utf8"));
const dishes=JSON.parse(fs.readFileSync(path.join(root,"dishes.json"),"utf8"));

const client=await pool.connect();
try {
  await client.query("BEGIN");
  for(let start=0;start<restaurants.length;start+=200){
    const batch=restaurants.slice(start,start+200);
    const values:string[]=[], params:any[]=[];
    batch.forEach((r:any,i:number)=>{
      const p=i*12;
      values.push(`($${p+1},$${p+2},$${p+3},$${p+4},$${p+5},$${p+6},$${p+7},$${p+8},$${p+9},$${p+10},$${p+11},$${p+12})`);
      params.push(r.id,JSON.stringify(r),r.name,r.city,r.cuisine,r.description,r.lat,r.lng,r.rating,r.is_open,r.open_hours,r.price_band);
    });
    await client.query(`INSERT INTO restaurants (id,source,name,city,cuisine,description,lat,lng,rating,is_open,open_hours,price_band)
      VALUES ${values.join(",")} ON CONFLICT (id) DO UPDATE SET source=EXCLUDED.source,name=EXCLUDED.name,city=EXCLUDED.city,cuisine=EXCLUDED.cuisine,
      description=EXCLUDED.description,lat=EXCLUDED.lat,lng=EXCLUDED.lng,rating=EXCLUDED.rating,is_open=EXCLUDED.is_open,
      open_hours=EXCLUDED.open_hours,price_band=EXCLUDED.price_band`,params);
  }
  for(let start=0;start<dishes.length;start+=200){
    const batch=dishes.slice(start,start+200);
    const values:string[]=[], params:any[]=[];
    batch.forEach((d:any,i:number)=>{
      const p=i*12;
      values.push(`($${p+1},$${p+2},$${p+3},$${p+4},$${p+5},$${p+6},$${p+7},$${p+8},$${p+9},$${p+10},$${p+11},$${p+12})`);
      params.push(d.id,d.restaurant_id,JSON.stringify(d),d.name,d.veg_type,d.jain_friendly,d.spice_level,JSON.stringify(d.allergens??[]),Math.round(Number(d.price)*100),d.prep_minutes,d.rating,JSON.stringify(d));
    });
    await client.query(`INSERT INTO dishes (id,restaurant_id,source,name,veg_type,jain_friendly,spice_level,allergens,price_paise,prep_minutes,rating,source_data)
      VALUES ${values.join(",")} ON CONFLICT (id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,source=EXCLUDED.source,name=EXCLUDED.name,
      veg_type=EXCLUDED.veg_type,jain_friendly=EXCLUDED.jain_friendly,spice_level=EXCLUDED.spice_level,
      allergens=EXCLUDED.allergens,price_paise=EXCLUDED.price_paise,prep_minutes=EXCLUDED.prep_minutes,rating=EXCLUDED.rating,source_data=EXCLUDED.source_data`,params);
  }
  await client.query("COMMIT");
} catch(error){
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
const counts=await pool.query("SELECT (SELECT count(*) FROM restaurants) restaurants,(SELECT count(*) FROM dishes) dishes");
console.log(JSON.stringify(counts.rows[0]));
await pool.end();
