const base = (process.env.TWIGGY_API_URL || "http://localhost:3001").replace(/\/$/, "");
async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${body.error || "request failed"}`);
  return body;
}
function assert(condition, message) { if (!condition) throw new Error(message); }

const { token } = await request("/api/eval/token", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: ["egg"], city: "Bengaluru", budget: 1000 })
});
const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const scenarios = [
  { message: "Find spicy vegetarian food under ₹300.", check: (args) => args.minSpice === 4 && args.veg === true && args.maxPrice === 300 && args.dishQuery === undefined },
  { message: "Find very spicy vegetarian food.", check: (args) => args.minSpice === 5 && args.veg === true && args.dishQuery === undefined },
  { message: "Find something spicy within 30 minutes.", check: (args) => args.minSpice === 4 && args.maxEta === 30 && args.dishQuery === undefined },
  { message: "Find spicy food without peanuts.", check: (args) => args.minSpice === 4 && args.excludeAllergens?.includes("peanut") && args.dishQuery === undefined },
  { message: "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.", combined: true,
    check: (args) => args.city === "Bengaluru" && args.veg === true && args.minSpice === 4 && args.maxPrice === 300 && args.maxEta === 30 && args.excludeAllergens?.includes("peanut") && args.limit === 10 && args.dishQuery === undefined }
];

let lastResult;
for (const scenario of scenarios) {
  lastResult = await request("/api/genie/chat", {
    method: "POST", headers: auth, body: JSON.stringify({ message: scenario.message })
  });
  const call = lastResult.toolCalls?.find((item) => item.name === "search_dishes");
  assert(call?.status === "completed", `Genie did not execute search_dishes for: ${scenario.message}`);
  assert(scenario.check(call.args), `Incorrect MCP search_dishes arguments for: ${scenario.message}`);
  assert(!String(call.args.dishQuery || "").toLowerCase().includes("spicy"), "Genie searched for the literal dish name spicy.");
  if (scenario.combined) {
    assert(lastResult.options.length > 0, "Combined search returned no matching catalogue dishes.");
    for (const item of lastResult.options) {
      assert(item.vegType === "veg", `Non-vegetarian candidate ${item.dishId} passed the filter.`);
      assert(item.spiceLevel >= 4, `Candidate ${item.dishId} did not meet the spice filter.`);
      assert(item.price <= 300, `Candidate ${item.dishId} exceeded the price filter.`);
      assert(item.deliveryEtaMinutes <= 30, `Candidate ${item.dishId} exceeded the ETA filter.`);
      assert(!item.allergens.some((allergen) => /peanut|groundnut/i.test(allergen)), `Candidate ${item.dishId} contains a peanut/groundnut allergen.`);
    }
  }
}

const candidate = lastResult.options[0];
assert(candidate, "Combined search did not preserve a selectable candidate.");
await request("/api/genie/chat", { method: "POST", headers: auth, body: JSON.stringify({ message: `Choose ${candidate.dishId}` }) });
await request("/api/genie/chat", { method: "POST", headers: auth, body: JSON.stringify({ message: "Add it" }) });
const cart = await request("/api/cart", { headers: { Authorization: `Bearer ${token}` } });
assert(cart.items.some((item) => item.dishId === candidate.dishId && item.excludeAllergens.includes("peanut")), "Request-specific exclusion was not preserved on cart addition.");

console.log(JSON.stringify({
  scenarios: scenarios.length,
  combinedMatchCount: lastResult.options.length,
  firstCandidateId: candidate.dishId,
  cartPreservedRequestExclusion: true,
  mcpArguments: scenarios.map((scenario) => ({ message: scenario.message, tool: "search_dishes", args: scenario === scenarios[4] ? "exact combined filters verified" : "scenario-specific filters verified" }))
}, null, 2));
