import test from "node:test";
import assert from "node:assert/strict";
import { RequestToolCache, toolInvocationKey } from "../src/toolCache.js";

test("identical MCP arguments in different key order share a request cache entry", () => {
  const cache = new RequestToolCache();
  cache.set("search_restaurants", { city: "Mumbai", dishQuery: "biryani", veg: true }, { results: [1] });
  assert.deepEqual(cache.get("search_restaurants", { veg: true, dishQuery: "biryani", city: "Mumbai" }), {
    found: true,
    value: { results: [1] }
  });
  assert.equal(
    toolInvocationKey("search_restaurants", { city: "Mumbai", dishQuery: "biryani", veg: true }),
    toolInvocationKey("search_restaurants", { veg: true, dishQuery: "biryani", city: "Mumbai" })
  );
});

test("different MCP arguments do not share cache entries", () => {
  const cache = new RequestToolCache();
  cache.set("search_restaurants", { city: "Mumbai", dishQuery: "biryani" }, { results: [1] });
  assert.equal(cache.get("search_restaurants", { city: "Hyderabad", dishQuery: "biryani" }).found, false);
});
