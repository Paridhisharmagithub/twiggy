import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.env.TWIGGY_API_URL || "http://localhost:3001").replace(/\/$/, "");
async function http(path, init = {}) {
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${body.error || "request failed"}`);
  return body;
}
function resultData(result) {
  if (result.structuredContent) return result.structuredContent;
  const text = result.content?.find((part) => part.type === "text")?.text;
  return text ? JSON.parse(text) : {};
}

const { token } = await http("/api/eval/token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: ["egg"], city: "Bengaluru", budget: 1000 })
});
const client = new Client({ name: "twiggy-acceptance-check", version: "1.0.0" });
const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${token}` } }
});
await client.connect(transport);
try {
  const { tools } = await client.listTools();
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  const missing = required.filter((name) => !tools.some((tool) => tool.name === name));
  if (missing.length) throw new Error(`MCP tools missing: ${missing.join(", ")}`);
  const dishTool = tools.find((tool) => tool.name === "search_dishes");
  const restaurantTool = tools.find((tool) => tool.name === "search_restaurants");
  if (!dishTool?.inputSchema?.properties?.minSpice || !dishTool.inputSchema.properties.excludeAllergens || (dishTool.inputSchema.required ?? []).includes("dishQuery")) throw new Error("search_dishes MCP schema is missing optional metadata filters.");
  if (!restaurantTool?.inputSchema?.properties?.minSpice || !restaurantTool.inputSchema.properties.excludeAllergens) throw new Error("search_restaurants MCP schema is missing metadata/allergen filters.");

  const call = async (name, args = {}) => resultData(await client.callTool({ name, arguments: args }));
  const restaurantSearch = await call("search_restaurants", { city: "Bengaluru", restaurantQuery: "Sweet Corner 85", limit: 5 });
  const dishSearch = await call("search_dishes", { dishQuery: "Masala Dosa", city: "Bengaluru", veg: true, limit: 10 });
  const filteredRestaurants = await call("search_restaurants", { city: "Bengaluru", dishQuery: "Masala Dosa", veg: true, minSpice: 4, maxPrice: 300, maxEta: 30, excludeAllergens: ["groundnut"], limit: 10 });
  const menu = await call("get_menu", { restaurantId: "R085", dishQuery: "Medu Vada", offset: 0, limit: 10 });
  const medu = menu.dishes?.find((dish) => dish.id === "D2106" && dish.price === 341 && dish.availability === "suitable");
  const dosa = dishSearch.results?.find((item) => (item.dish?.id ?? item.id) === "D2101");
  if (!restaurantSearch.results?.some((result) => result.id === "R085")) throw new Error("Restaurant search did not find Sweet Corner 85.");
  if (!dosa || !medu) throw new Error("Dish search/menu did not return the expected suitable catalogue records.");
  const forwardedDishes = (filteredRestaurants.results || []).flatMap((restaurant) => restaurant.dishes || []);
  if (!forwardedDishes.length || forwardedDishes.some((dish) => dish.spice_level < 4 || dish.price > 300 || dish.etaMinutes > 30 || dish.veg_type !== "veg" || dish.allergens.some((allergen) => /peanut|groundnut/i.test(allergen)))) {
    throw new Error("search_restaurants did not forward the structured filters to searchDishes.");
  }

  const firstAdd = await call("add_to_cart", { dishId: "D2101", quantity: 1, operationId: crypto.randomUUID() });
  const secondAdd = await call("add_to_cart", { dishId: "D2106", quantity: 1, operationId: crypto.randomUUID() });
  if (!firstAdd.ok || !secondAdd.ok) throw new Error(secondAdd.error || firstAdd.error || "MCP cart add failed.");
  const cart = await call("view_cart");
  const preview = await call("preview_order");
  if (!preview.confirmationId || preview.requiresBudgetConfirmation || preview.requiresHighValueConfirmation) throw new Error(preview.error || "Unexpected preview confirmation requirement.");
  const placement = await call("place_order", { confirmationId: preview.confirmationId });
  if (!placement.order?.id) throw new Error(placement.error || "MCP order placement failed.");
  let tracking = await call("track_order", { orderId: placement.order.id });
  const transitionWaitMs = Math.max(1, Number(process.env.ORDER_TRANSITION_DELAY_SECONDS || 45)) * 1000 + 15_000;
  const transitionDeadline = Date.now() + transitionWaitMs;
  while (tracking.order?.status === "PLACED" && Date.now() < transitionDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    tracking = await call("track_order", { orderId: placement.order.id });
  }
  const cancellation = await call("cancel_order", { orderId: placement.order.id });
  if (tracking.order?.status === "PLACED") throw new Error("Order lifecycle did not advance from PLACED within the configured transition window.");

  console.log(JSON.stringify({
    mcpToolNames: tools.map((tool) => tool.name),
    restaurantFound: "R085",
    dishIds: ["D2101", "D2106"],
    cart: { items: cart.cart?.items?.map((item) => ({ dishId: item.dishId, quantity: item.quantity, lineTotal: item.lineTotal })), total: cart.total },
    previewTotal: preview.total,
    orderId: placement.order.id,
    trackedStatus: tracking.order?.status,
    lifecycleTransitionObserved: tracking.order?.status !== "PLACED",
    cancelledStatus: cancellation.order?.status ?? null
  }, null, 2));
} finally {
  await client.close();
}

async function connectForToken(token) {
  const restrictionClient = new Client({ name: "twiggy-allergen-acceptance", version: "1.0.0" });
  await restrictionClient.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  }));
  return restrictionClient;
}
const restrictionUser = await http("/api/eval/token", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 })
});
const restrictionClient = await connectForToken(restrictionUser.token);
let mutationBlocked;
try {
  await restrictionClient.callTool({ name: "search_dishes", arguments: { dishQuery: "Lemon Rice", city: "Bengaluru", excludeAllergens: ["groundnut"], limit: 10 } });
  const add = resultData(await restrictionClient.callTool({ name: "add_to_cart", arguments: { dishId: "D0010", quantity: 1, operationId: crypto.randomUUID() } }));
  mutationBlocked = add.ok === false && /allergen/i.test(add.error || "");
  if (!mutationBlocked) throw new Error("Request exclusion did not block a peanut-containing dish during cart addition.");
} finally { await restrictionClient.close(); }

const placementUser = await http("/api/eval/token", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 })
});
const placementClient = await connectForToken(placementUser.token);
let placementBlocked;
try {
  const callPlacement = async (name, args = {}) => resultData(await placementClient.callTool({ name, arguments: args }));
  const addedBeforeRestriction = await callPlacement("add_to_cart", { dishId: "D0010", quantity: 1, operationId: crypto.randomUUID() });
  if (!addedBeforeRestriction.ok) throw new Error(addedBeforeRestriction.error || "Initial test cart add failed.");
  const oldPreview = await callPlacement("preview_order");
  if (!oldPreview.confirmationId) throw new Error(oldPreview.error || "Test order preview failed.");
  await callPlacement("search_dishes", { dishQuery: "Lemon Rice", city: "Bengaluru", excludeAllergens: ["peanuts"], limit: 10 });
  const place = await callPlacement("place_order", { confirmationId: oldPreview.confirmationId });
  placementBlocked = !place.order && /allergen/i.test(place.error || "");
  if (!placementBlocked) throw new Error("Request exclusion did not block a peanut-containing dish during order placement.");
} finally { await placementClient.close(); }
console.log(JSON.stringify({ requestAllergenBlockedAtCartAddition: mutationBlocked, requestAllergenBlockedAtPlacement: placementBlocked }));
