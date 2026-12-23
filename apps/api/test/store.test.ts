import test from "node:test";
import assert from "node:assert/strict";
import { dishAllowed, haversineKm, travelMinutes, dishes, restaurants } from "../src/store.js";

test("seeded dataset has 120 restaurants and 3000 dishes",()=>{
  assert.equal(restaurants.length,120);
  assert.equal(dishes.length,3000);
});

test("vegan and Jain guardrails reject unsuitable dishes",()=>{
  const veg=dishes.find(d=>d.veg_type==="veg")!;
  assert.equal(dishAllowed(veg,{diet:"veg",allergens:[],city:"Bengaluru"}),true);
  const nonveg=dishes.find(d=>d.veg_type==="nonveg")!;
  assert.equal(dishAllowed(nonveg,{diet:"veg",allergens:[],city:"Bengaluru"}),false);
  assert.equal(dishAllowed(veg,{diet:"jain",allergens:[],city:"Bengaluru"}),veg.jain_friendly);
});

test("allergen guardrail rejects listed allergens",()=>{
  const dish=dishes.find(d=>d.allergens.length>0);
  if(dish){
    assert.equal(dishAllowed(dish,{diet:"nonveg",allergens:[dish.allergens[0]],city:"Delhi"}),false);
  }
});

test("travel estimate is positive and distance-based",()=>{
  assert.ok(travelMinutes(haversineKm({lat:12.97,lng:77.59},{lat:13.02,lng:77.64}))>0);
});
