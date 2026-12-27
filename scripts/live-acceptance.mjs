const base = (process.env.TWIGGY_API_URL || "http://localhost:3001").replace(/\/$/, "");

async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${body.error || "request failed"}`);
  return body;
}

const user = await request("/api/eval/token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: ["egg"], city: "Bengaluru", budget: 1000 })
});
const auth = { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json" };
const prompts = [
  "Hi.",
  "I want Masala Dosa from Sweet Corner 85.",
  "Add two.",
  "Actually, make it one.",
  "Add one Medu Vada at ₹341.",
  "Show my cart.",
  "Prepare the order preview.",
  "Yes, place the order."
];
const turns = [];
let cartBeforeOrder = null;
for (const message of prompts) {
  const result = await request("/api/genie/chat", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ message })
  });
  turns.push({
    message,
    reply: result.reply,
    toolCalls: (result.toolCalls || []).map(({ name, status, summary }) => ({ name, status, summary }))
  });
  if (/^show my cart$/i.test(message)) cartBeforeOrder = await request("/api/cart", { headers: auth });
  console.log(`Turn ${turns.length}/${prompts.length}: ${message}`);
  console.log(`  tools: ${turns.at(-1).toolCalls.map((tool) => `${tool.name}:${tool.status}`).join(", ") || "none"}`);
}

const orders = await request("/api/orders", { headers: auth });
const placed = turns.flatMap((turn) => turn.toolCalls).find((tool) => tool.name === "place_order" && tool.status === "completed");
const itemSummary = (cartBeforeOrder?.items || []).map((item) => ({
  dishId: item.dishId ?? item.dish_id,
  name: item.dish?.name ?? item.name,
  quantity: item.quantity,
  unitPrice: item.dish?.price ?? item.price
}));
const orderId = placed?.summary ?? null;
let trackedOrder = null;
if (orderId) trackedOrder = await request(`/api/orders/${encodeURIComponent(orderId)}`, { headers: auth });

console.log(JSON.stringify({
  profile: "veg / egg allergy / Bengaluru / ₹1,000",
  turns: turns.map(({ message, reply, toolCalls }) => ({ message, reply, toolCalls })),
  cart: { items: itemSummary, total: cartBeforeOrder?.total ?? null },
  orderCount: orders.length,
  orderId,
  trackedStatus: trackedOrder?.status ?? null,
  trackedItems: trackedOrder?.items ?? []
}, null, 2));

if (!itemSummary.some((item) => /masala dosa/i.test(item.name || "") && item.quantity === 1)) throw new Error("Acceptance failure: cart does not have exactly one Masala Dosa.");
if (!itemSummary.some((item) => /medu vada/i.test(item.name || "") && item.quantity === 1)) throw new Error("Acceptance failure: cart does not have exactly one Medu Vada.");
if (orders.length !== 1 || !orderId || !trackedOrder) throw new Error("Acceptance failure: expected exactly one placed, trackable order.");
if (trackedOrder.items?.length !== 2 || trackedOrder.total !== cartBeforeOrder?.total) throw new Error("Acceptance failure: persisted order items/total do not match the cart preview.");
