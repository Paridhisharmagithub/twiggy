const base = (process.env.TWIGGY_API_URL || "http://localhost:3001").replace(/\/$/, "");
async function createUser() {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["egg"], city: "Bengaluru", budget: 1000 })
  });
  if (!response.ok) throw new Error(`Evaluation token endpoint returned HTTP ${response.status}.`);
  return response.json();
}
async function profile(token) {
  return fetch(`${base}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
}

const first = await createUser();
const second = await createUser();
const valid = await profile(first.token);
if (!valid.ok) throw new Error("Fresh evaluation token was rejected.");
const persistedProfile = await valid.json();
if (persistedProfile.profile.city !== "Bengaluru" || persistedProfile.profile.diet !== "veg" || !persistedProfile.profile.allergens.includes("egg")) {
  throw new Error("Evaluation profile was not persisted correctly.");
}
const invalid = await profile("not-a-valid-bearer-token");
if (invalid.status !== 401) throw new Error(`Invalid token returned HTTP ${invalid.status}, expected 401.`);

const firstCartAdd = await fetch(`${base}/api/cart/items`, {
  method: "POST", headers: { Authorization: `Bearer ${first.token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ dishId: "D2101", quantity: 1, operationId: crypto.randomUUID() })
});
if (!firstCartAdd.ok) throw new Error(`Authenticated cart add returned HTTP ${firstCartAdd.status}.`);
const secondCartResponse = await fetch(`${base}/api/cart`, { headers: { Authorization: `Bearer ${second.token}` } });
const secondCart = await secondCartResponse.json();
if (!secondCartResponse.ok || secondCart.items?.length !== 0) throw new Error("A second user can see another user's cart data.");

const updated = await fetch(`${base}/api/profile`, {
  method: "PUT", headers: { Authorization: `Bearer ${first.token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ budget: 900 })
});
if (!updated.ok || (await updated.json()).profile.budget !== 900) throw new Error("Profile edit did not persist.");
const logout = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${first.token}` } });
if (!logout.ok || (await profile(first.token)).status !== 401) throw new Error("Logout did not revoke the bearer session.");

console.log("Authentication acceptance passed: evaluation profile, valid/invalid token, profile edit, per-user cart isolation, and session revocation.");
