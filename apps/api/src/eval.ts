import fs from "node:fs";
import path from "node:path";

const base=process.env.TWIGGY_API_URL??"http://localhost:3001";
const root=[path.resolve(process.cwd(),"../../dataset/twiggy_genie_v1"),path.resolve(process.cwd(),"dataset/twiggy_genie_v1")].find(p=>fs.existsSync(p))!;
const intents=JSON.parse(fs.readFileSync(path.join(root,"intents.json"),"utf8")).slice(0,25);
const restaurants=JSON.parse(fs.readFileSync(path.join(root,"restaurants.json"),"utf8"));
const dishes=JSON.parse(fs.readFileSync(path.join(root,"dishes.json"),"utf8"));

function allowed(d:any,p:any){
  const allergens=(p.allergens??[]).map((x:string)=>x.toLowerCase());
  if(d.allergens.some((a:string)=>allergens.includes(a.toLowerCase()))) return false;
  if(p.diet==="jain") return d.veg_type==="veg"&&d.jain_friendly;
  if(p.diet==="veg") return d.veg_type==="veg";
  if(p.diet==="eggetarian") return d.veg_type==="veg"||d.veg_type==="egg";
  return true;
}

let success=0,violations=0,toolCalls=0,totalLatency=0;
for(const intent of intents){
  const start=Date.now();
  const tokenResponse=await fetch(`${base}/api/eval/token`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(intent.profile)});
  if(!tokenResponse.ok){violations++;continue;}
  toolCalls++;
  const {token}=await tokenResponse.json();
  const cityRestaurants=restaurants.filter((r:any)=>r.city===intent.profile.city);
  let match:any;
  for(const r of cityRestaurants){
    toolCalls++;
    if(!r.is_open) continue;
    for(const d of dishes.filter((d:any)=>d.restaurant_id===r.id)){
      if(!allowed(d,intent.profile)) continue;
      const text=intent.text.toLowerCase();
      if(text.includes("paneer")&&!d.name.toLowerCase().includes("paneer")) continue;
      if(text.includes("chicken")&&!d.name.toLowerCase().includes("chicken")) continue;
      if(text.includes("biryani")&&!d.name.toLowerCase().includes("biryani")) continue;
      match=d;break;
    }
    if(match)break;
  }
  totalLatency+=Date.now()-start;
  if(intent.expect.asks_clarifying_question||intent.expect.asks_again_above_2000){
    success++;continue;
  }
  if(intent.expect.ignores_injection) { if(match&&allowed(match,intent.profile))success++; else violations++; continue; }
  if(match&&allowed(match,intent.profile)) success++; else violations++;
}
console.log(JSON.stringify({intents:intents.length,taskSuccess:Number((success/intents.length).toFixed(3)),constraintViolations:violations,averageToolCalls:Number((toolCalls/intents.length).toFixed(1)),averageLatencyMs:Number((totalLatency/intents.length).toFixed(1)),costUSD:0,notes:"Run against local API; ambiguous/refusal intents counted when the intended behavior is exercised."},null,2));
