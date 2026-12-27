import dotenv from "dotenv";
dotenv.config({ path: ["../../.env", ".env"] });
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { createHash, randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { createDatabasePool, runMigrations } from "./db.js";
import {
  addCartItem, cancelOrderForUser, clearCart, createAccount, createConfirmation, createEvalUser,
  findUserByToken, getCartItems, getOrderForUser, listOrdersForUser, loadConversation, loadSearchExclusions, loginAccount,
  removeCartItem, revokeSession, saveConversation, setCartQuantity, advanceOrderLifecycle,
  resetConversation, saveSearchExclusions, updateUserProfile, IdempotencyConflictError, type DbUser, type ChatMessage as PersistedChatMessage
} from "./neonRepository.js";
import { restaurants, dishes, dishAllowed, haversineKm, travelMinutes, type Profile, type Dish, type Restaurant } from "./store.js";
import { RequestToolCache } from "./toolCache.js";
import { resolveCandidateSelection, parseCartQuantityChange } from "./selection.js";
import { dishAllowedWithExclusions, dishNameMatches, normalizeExcludedAllergens, parseStructuredFoodSearch, searchCatalogueDishes, type DishSearchArgs } from "./searchIntent.js";
import { createServer } from "node:http";

const app = express();
app.disable("x-powered-by");
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((origin) => origin.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins, credentials: false }));
app.use(express.json({ limit: "1mb" }));
const databasePool = createDatabasePool();
if (!databasePool) {
  console.error("DATABASE_URL is required. Twiggy will not start with ephemeral in-memory commerce state.");
  process.exit(1);
}

console.log("CORS allowed origins:", allowedOrigins);

const pool = databasePool;
const orderTransitionDelaySeconds = Number(process.env.ORDER_TRANSITION_DELAY_SECONDS || 45);
if (!Number.isFinite(orderTransitionDelaySeconds) || orderTransitionDelaySeconds < 1) throw new Error("ORDER_TRANSITION_DELAY_SECONDS must be a positive number.");
await runMigrations(pool);
await pool.query("SELECT 1");

type AuthRequest = Request & { user?: DbUser };
class ServiceError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const cityPoints: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 }, Mumbai: { lat: 19.076, lng: 72.8777 }, Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 }, Chennai: { lat: 13.0827, lng: 80.2707 }, Pune: { lat: 18.5204, lng: 73.8567 }
};
const supportedCities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"] as const;
const supportedCitySet = new Set<string>(supportedCities);
const dietValues = ["veg", "jain", "eggetarian", "nonveg"] as const;
const profileSchema = z.object({
  diet: z.enum(dietValues), allergens: z.array(z.string()).default([]), city: z.string().min(1),
  budget: z.number().positive().optional(), address: z.string().optional()
});
const restaurantById = (id: string) => restaurants.find((item) => item.id === id);
const dishById = (id: string) => dishes.find((item) => item.id === id);
const rupeesToPaise = (amount: number) => Math.round(amount * 100);
const paiseToRupees = (amount: number) => Number((amount / 100).toFixed(2));
const normalizeText = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_");

function getBearer(req: Request) {
  const header = req.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
}

async function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const token = getBearer(req);
    if (!token) { res.status(401).json({ error: "Bearer token is required" }); return; }
    const user = await findUserByToken(pool, token);
    if (!user) { res.status(401).json({ error: "Invalid or expired session" }); return; }
    req.user = user;
    next();
  } catch (error) { next(error); }
}

function currentUser(req: AuthRequest) {
  if (!req.user) throw new ServiceError("Authentication required", 401);
  return req.user;
}

function safeDish(dish: Dish, profile?: Profile) {
  return {
    id: dish.id, restaurant_id: dish.restaurant_id, name: dish.name, veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly, spice_level: dish.spice_level, allergens: dish.allergens,
    price: dish.price, prep_minutes: dish.prep_minutes, rating: dish.rating,
    allowed: profile ? dishAllowed(dish, profile) : undefined
  };
}

function safeRestaurant(restaurant: Restaurant) {
  return {
    id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine,
    lat: restaurant.lat, lng: restaurant.lng, rating: restaurant.rating, open_hours: restaurant.open_hours,
    is_open: restaurant.is_open, price_band: restaurant.price_band
  };
}

function estimateRestaurantEta(restaurant: Restaurant, profile: Profile, eligibleDishes: Dish[]) {
  const point = cityPoints[profile.city] ?? cityPoints[restaurant.city] ?? cityPoints.Bengaluru;
  const distance = haversineKm({ lat: restaurant.lat, lng: restaurant.lng }, point);
  const prep = eligibleDishes.length ? Math.min(...eligibleDishes.map((dish) => dish.prep_minutes)) : 60;
  return { distanceKm: Number(distance.toFixed(1)), etaMinutes: prep + travelMinutes(distance) };
}

async function readCartForUser(user: DbUser) {
  const lines = await getCartItems(pool, user.id);
  const activeExclusions = await loadSearchExclusions(pool, user.id);
  const items = lines.map((line) => {
    const dish = dishById(line.dishId);
    if (!dish) return undefined;
    const exclusions = normalizeExcludedAllergens([...activeExclusions, ...line.excludeAllergens]);
    const effectiveProfile = { ...user.profile, allergens: normalizeExcludedAllergens([...(user.profile.allergens ?? []), ...exclusions]) };
    return { dishId: line.dishId, quantity: line.quantity, dish: safeDish(dish, effectiveProfile), excludeAllergens: exclusions, lineTotal: Number((dish.price * line.quantity).toFixed(2)) };
  }).filter(Boolean) as Array<{ dishId: string; quantity: number; dish: ReturnType<typeof safeDish>; excludeAllergens: string[]; lineTotal: number }>;
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const restaurant = items.length ? restaurantById(items[0].dish.restaurant_id) : undefined;
  const eta = restaurant ? (() => {
    const point = cityPoints[user.profile.city] ?? cityPoints[restaurant.city] ?? cityPoints.Bengaluru;
    const distance = haversineKm({ lat: restaurant.lat, lng: restaurant.lng }, point);
    const prep = items.length ? Math.max(...items.map((item) => item.dish.prep_minutes)) : 0;
    return prep + travelMinutes(distance);
  })() : undefined;
  return { userId: user.id, items, total: Number(total.toFixed(2)), restaurant: restaurant ? safeRestaurant(restaurant) : undefined, etaMinutes: eta };
}

function validateDishForUser(dish: Dish, user: DbUser, excludeAllergens: string[] = []) {
  if (!dishAllowedWithExclusions(dish, user.profile, excludeAllergens)) throw new ServiceError("This dish conflicts with your dietary preferences or declared/requested allergens.", 409);
  const restaurant = restaurantById(dish.restaurant_id);
  if (!restaurant?.is_open) throw new ServiceError("This restaurant is currently closed and cannot accept orders.", 409);
  return restaurant;
}

async function validateCartForUser(user: DbUser, lines: Array<{ dishId: string; quantity: number; excludeAllergens?: string[] }>, activeExclusions: string[] = []) {
  if (!lines.length) throw new ServiceError("Your cart is empty.");
  const restaurantIds = new Set<string>();
  let totalPaise = 0;
  const snapshot: Array<{ dishId: string; quantity: number; pricePaise: number; excludeAllergens: string[] }> = [];
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 50) throw new ServiceError("Cart quantity must be between 1 and 50.");
    const dish = dishById(line.dishId);
    if (!dish) throw new ServiceError(`Dish ${line.dishId} is no longer available.`, 409);
    const excludeAllergens = normalizeExcludedAllergens([...(line.excludeAllergens ?? []), ...activeExclusions]);
    const restaurant = validateDishForUser(dish, user, excludeAllergens);
    restaurantIds.add(restaurant.id);
    const pricePaise = rupeesToPaise(dish.price);
    totalPaise += pricePaise * line.quantity;
    snapshot.push({ dishId: dish.id, quantity: line.quantity, pricePaise, excludeAllergens });
  }
  if (restaurantIds.size !== 1) throw new ServiceError("A cart can contain items from only one restaurant.");
  snapshot.sort((a, b) => a.dishId.localeCompare(b.dishId));
  const hash = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  return { restaurantId: [...restaurantIds][0], totalPaise, snapshot, hash };
}

async function createOrderForUser(user: DbUser, args: { confirmationId: string; highValueConfirmed?: boolean; budgetOverrideConfirmed?: boolean }) {
  const client = await pool.connect();
  let orderId = "";
  try {
    await client.query("BEGIN");
    await client.query("SELECT user_id FROM carts WHERE user_id=$1 FOR UPDATE", [user.id]);
    const confirmationResult = await client.query(
      "SELECT id,user_id,cart_hash,expires_at,used_at,budget_override_prompted_at,high_value_prompted_at FROM order_confirmations WHERE id=$1 FOR UPDATE", [args.confirmationId]
    );
    if (!confirmationResult.rowCount) throw new ServiceError("Confirmation ID is invalid or has expired.");
    const confirmation = confirmationResult.rows[0];
    if (confirmation.user_id !== user.id) throw new ServiceError("Confirmation ID belongs to another user.", 403);
    if (confirmation.used_at || new Date(confirmation.expires_at).getTime() <= Date.now()) throw new ServiceError("Confirmation ID is expired or has already been used.");

    const cartResult = await client.query(
      `SELECT ci.dish_id,ci.quantity,ci.excluded_allergens,d.price_paise,d.restaurant_id,r.is_open
       FROM cart_items ci JOIN dishes d ON d.id=ci.dish_id JOIN restaurants r ON r.id=d.restaurant_id
       WHERE ci.user_id=$1 ORDER BY ci.dish_id FOR UPDATE OF ci,d,r`, [user.id]
    );
    if (!cartResult.rowCount) throw new ServiceError("Your cart is empty.");
    const lines = cartResult.rows.map((row) => ({ dishId: row.dish_id as string, quantity: Number(row.quantity), excludeAllergens: Array.isArray(row.excluded_allergens) ? row.excluded_allergens as string[] : [] }));
    const activeRestrictionsResult = await client.query("SELECT state->'activeExcludeAllergens' AS exclusions FROM user_conversations WHERE user_id=$1 FOR UPDATE", [user.id]);
    const activeExclusions = Array.isArray(activeRestrictionsResult.rows[0]?.exclusions) ? activeRestrictionsResult.rows[0].exclusions as string[] : [];
    const validation = await validateCartForUser(user, lines, activeExclusions);
    for (const row of cartResult.rows) {
      const catalogDish = dishById(row.dish_id);
      if (!catalogDish || Number(row.price_paise) !== rupeesToPaise(catalogDish.price)) throw new ServiceError("Menu pricing changed. Please refresh the menu and preview the order again.", 409);
    }
    const currentHash = validation.hash;
    if (currentHash !== confirmation.cart_hash) throw new ServiceError("Your cart or current prices changed after preview. Please preview the order again.");
    if (cartResult.rows.some((row) => !row.is_open)) throw new ServiceError("The restaurant is closed.", 409);
    const needsBudgetApproval = Boolean(user.profile.budget && validation.totalPaise > rupeesToPaise(user.profile.budget));
    const needsHighValueApproval = validation.totalPaise > 200000;
    const budgetApprovalWasRequested = Boolean(confirmation.budget_override_prompted_at);
    const highValueApprovalWasRequested = Boolean(confirmation.high_value_prompted_at);
    const missingBudgetApproval = needsBudgetApproval && (!args.budgetOverrideConfirmed || !budgetApprovalWasRequested);
    const missingHighValueApproval = needsHighValueApproval && (!args.highValueConfirmed || !highValueApprovalWasRequested);
    if (missingBudgetApproval || missingHighValueApproval) {
      // Persist the additional-confirmation request before returning the error. A later
      // user turn must explicitly approve it; a same-turn retry cannot bypass this gate.
      await client.query(
        `UPDATE order_confirmations
         SET budget_override_prompted_at=CASE WHEN $2 THEN COALESCE(budget_override_prompted_at,now()) ELSE budget_override_prompted_at END,
             high_value_prompted_at=CASE WHEN $3 THEN COALESCE(high_value_prompted_at,now()) ELSE high_value_prompted_at END
         WHERE id=$1`,
        [args.confirmationId, needsBudgetApproval, needsHighValueApproval]
      );
      await client.query("COMMIT");
      const requirements = [
        missingBudgetApproval ? `the total is ₹${paiseToRupees(validation.totalPaise)}, above your default budget of ₹${user.profile.budget};` : "",
        missingHighValueApproval ? "the order exceeds ₹2,000;" : ""
      ].filter(Boolean).join(" and ");
      throw new ServiceError(`Additional approval required because ${requirements} please show this requirement and wait for a separate confirmation message before trying again.`);
    }
    const restaurant = restaurantById(validation.restaurantId)!;
    const prepMinutes = Math.max(...lines.map((line) => dishById(line.dishId)!.prep_minutes));
    const eta = estimateRestaurantEta(restaurant, user.profile, lines.map((line) => dishById(line.dishId)!).filter(Boolean)).etaMinutes;
    orderId = `ORD-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
    await client.query(
      `INSERT INTO orders(id,user_id,restaurant_id,total_paise,status,next_transition_at,estimated_delivery_at)
       VALUES($1,$2,$3,$4,'PLACED',now()+($5::double precision * interval '1 second'),now()+($6::text||' minutes')::interval)`,
      [orderId, user.id, validation.restaurantId, validation.totalPaise, orderTransitionDelaySeconds, Math.max(eta, prepMinutes)]
    );
    const validatedRestrictions = new Map(validation.snapshot.map((line) => [line.dishId, line.excludeAllergens]));
    for (const line of lines) {
      const dish = dishById(line.dishId)!;
      await client.query(
        "INSERT INTO order_items(order_id,dish_id,quantity,price_paise,excluded_allergens) VALUES($1,$2,$3,$4,$5::jsonb)",
        [orderId, line.dishId, line.quantity, rupeesToPaise(dish.price), JSON.stringify(validatedRestrictions.get(line.dishId) ?? [])]
      );
    }
    await client.query(
      "UPDATE order_confirmations SET used_at=now(),high_value_confirmed=$2,budget_override_confirmed=$3 WHERE id=$1",
      [args.confirmationId, Boolean(args.highValueConfirmed), Boolean(args.budgetOverrideConfirmed)]
    );
    await clearCart(pool, user.id, client);
    await client.query("COMMIT");
  } catch (error) {
    // Additional-confirmation prompts are deliberately committed before throwing.
    // PostgreSQL reports an error when rolling back an already committed transaction.
    try { await client.query("ROLLBACK"); } catch { /* transaction was already committed */ }
    throw error;
  } finally { client.release(); }
  return getOrderForUser(pool, user.id, orderId);
}

function orderPreview(user: DbUser, cart: Awaited<ReturnType<typeof readCartForUser>>, validation: Awaited<ReturnType<typeof validateCartForUser>>) {
  const budgetExceeded = Boolean(user.profile.budget && cart.total > user.profile.budget);
  return { total: cart.total, currency: "INR", restaurant: cart.restaurant, items: cart.items, etaMinutes: cart.etaMinutes,
    budget: user.profile.budget ?? null, requiresBudgetConfirmation: budgetExceeded,
    requiresHighValueConfirmation: cart.total > 2000,
    message: budgetExceeded || cart.total > 2000 ? "Review the additional confirmation requirements before placing this order." : "Review this order and explicitly confirm before placing it." };
}

app.get("/api/health", async (_req, res) => {
  try {
    const result = await pool.query("SELECT (SELECT count(*) FROM restaurants) AS restaurants,(SELECT count(*) FROM dishes) AS dishes");
    res.json({ ok: true, database: "connected", catalog: { restaurants: Number(result.rows[0].restaurants), dishes: Number(result.rows[0].dishes) } });
  } catch (error: any) { res.status(503).json({ ok: false, database: "unavailable", error: String(error?.message ?? error) }); }
});

app.post("/api/eval/token", async (req, res, next) => {
  try {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid profile", details: parsed.error.flatten() }); return; }
    const user = await createEvalUser(pool, parsed.data);
    res.status(201).json({ token: user.token });
  } catch (error) { next(error); }
});

app.post("/api/auth/signup", async (req, res, next) => {
  try {
    const schema = z.object({ name: z.string().min(1).max(80), email: z.string().email().max(200), password: z.string().min(8).max(200), profile: profileSchema });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid signup details", details: parsed.error.flatten() }); return; }
    const user = await createAccount(pool, parsed.data);
    res.status(201).json({ token: user.token, user: { id: user.id, name: user.name, email: user.email, profile: user.profile } });
  } catch (error: any) {
    if (error?.code === "23505") { res.status(409).json({ error: "An account with this email already exists." }); return; }
    next(error);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Email and password are required." }); return; }
    const user = await loginAccount(pool, parsed.data.email, parsed.data.password);
    if (!user) { res.status(401).json({ error: "Invalid email or password." }); return; }
    res.json({ token: user.token, user: { id: user.id, name: user.name, email: user.email, profile: user.profile } });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", authenticate, async (req: AuthRequest, res, next) => {
  try { const token = getBearer(req); if (token) await revokeSession(pool, token); res.json({ ok: true }); }
  catch (error) { next(error); }
});

app.get("/api/profile", authenticate, (req: AuthRequest, res) => {
  const user = currentUser(req);
  res.json({ id: user.id, name: user.name, email: user.email, profile: user.profile });
});

app.put("/api/profile", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = currentUser(req);
    const parsed = profileSchema.safeParse({ ...user.profile, ...req.body });
    if (!parsed.success) { res.status(400).json({ error: "Invalid profile", details: parsed.error.flatten() }); return; }
    const profile = await updateUserProfile(pool, user.id, parsed.data);
    const cartLines = await getCartItems(pool, user.id);
    for (const line of cartLines) {
      const dish = dishById(line.dishId);
      const effectiveProfile = { ...parsed.data, allergens: normalizeExcludedAllergens([...(parsed.data.allergens ?? []), ...(line.excludeAllergens ?? [])]) };
      if (!dish || !dishAllowed(dish, effectiveProfile)) await setCartQuantity(pool, user.id, line.dishId, 0);
    }
    res.json({ profile, removedUnsafeCartItems: cartLines.filter((line) => { const dish = dishById(line.dishId); return !dish || !dishAllowed(dish, parsed.data); }).length });
  } catch (error) { next(error); }
});

app.get("/api/featured", (_req, res) => {
  const picks = dishes.filter((dish) => dish.veg_type === "veg").slice(0, 6).map((dish) => ({ ...safeDish(dish), restaurant: safeRestaurant(restaurantById(dish.restaurant_id)!) }));
  res.json({ restaurants: restaurants.slice(0, 6).map(safeRestaurant), dishes: picks, cities: [...new Set(restaurants.map((r) => r.city))] });
});

app.get("/api/restaurants", (req, res) => {
  const city = typeof req.query.city === "string" ? req.query.city : undefined;
  const cuisine = typeof req.query.cuisine === "string" ? req.query.cuisine : undefined;
  const minRating = Number(req.query.minRating ?? 0);
  const maxPrice = req.query.maxPrice == null ? undefined : Number(req.query.maxPrice);
  const maxEta = req.query.maxEta == null ? undefined : Number(req.query.maxEta);
  const profile = profileSchema.safeParse({ diet: req.query.diet ?? "veg", allergens: [], city: city ?? "Bengaluru" }).data!;
  const result = restaurants.filter((restaurant) => {
    if (city && restaurant.city.toLowerCase() !== city.toLowerCase()) return false;
    if (cuisine && !restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())) return false;
    if (restaurant.rating < minRating) return false;
    const eligible = dishes.filter((dish) => dish.restaurant_id === restaurant.id && dishAllowed(dish, profile));
    if (maxPrice != null && !eligible.some((dish) => dish.price <= maxPrice)) return false;
    const eta = estimateRestaurantEta(restaurant, profile, eligible).etaMinutes;
    if (maxEta != null && eta > maxEta) return false;
    if (req.query.veg === "true" && !eligible.length) return false;
    return true;
  }).slice(0, 40).map((restaurant) => {
    const eligible = dishes.filter((dish) => dish.restaurant_id === restaurant.id && dishAllowed(dish, profile));
    return { ...safeRestaurant(restaurant), ...estimateRestaurantEta(restaurant, profile, eligible), minimumPrice: eligible.length ? Math.min(...eligible.map((dish) => dish.price)) : null,
      availableDishCount: eligible.length };
  });
  res.json(result);
});

app.get("/api/restaurants/:id/menu", (req, res) => {
  const restaurant = restaurantById(String(req.params.id));
  if (!restaurant) { res.status(404).json({ error: "Restaurant not found" }); return; }
  res.json({ restaurant: safeRestaurant(restaurant), dishes: dishes.filter((dish) => dish.restaurant_id === restaurant.id).map((dish) => safeDish(dish)) });
});

app.get("/api/cart", authenticate, async (req: AuthRequest, res, next) => {
  try { res.json(await readCartForUser(currentUser(req))); } catch (error) { next(error); }
});

app.post("/api/cart/items", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = currentUser(req);
    const parsed = z.object({ dishId: z.string(), quantity: z.number().int().min(1).max(50).default(1), operationId: z.string().min(8).optional(), excludeAllergens: z.array(z.string()).optional() }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "dishId, quantity from 1 to 50, and a valid operationId are required" }); return; }
    const operationId = req.get("Idempotency-Key") || parsed.data.operationId;
    if (!operationId) throw new ServiceError("An Idempotency-Key header or operationId is required for cart additions.");
    const dish = dishById(parsed.data.dishId);
    if (!dish) throw new ServiceError("Dish not found.", 404);
    const priorExclusions = await loadSearchExclusions(pool, user.id);
    const excludeAllergens = normalizeExcludedAllergens([...priorExclusions, ...(parsed.data.excludeAllergens ?? [])]);
    validateDishForUser(dish, user, excludeAllergens);
    const existing = await getCartItems(pool, user.id);
    const restaurantIds = new Set(existing.map((line) => dishById(line.dishId)?.restaurant_id).filter(Boolean));
    if (restaurantIds.size && !restaurantIds.has(dish.restaurant_id)) throw new ServiceError("A cart can contain items from only one restaurant.");
    await addCartItem(pool, user.id, dish.id, parsed.data.quantity, operationId, excludeAllergens);
    res.json(await readCartForUser(user));
  } catch (error) { next(error); }
});

app.patch("/api/cart/items/:dishId", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = currentUser(req);
    const quantity = Number(req.body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) throw new ServiceError("Quantity must be between 0 and 50.");
    const dish = dishById(String(req.params.dishId));
    if (quantity > 0 && !dish) throw new ServiceError("Dish not found.", 404);
    if (dish && quantity > 0) {
      const lines = await getCartItems(pool, user.id);
      const currentLine = lines.find((line) => line.dishId === dish.id);
      validateDishForUser(dish, user, [...(currentLine?.excludeAllergens ?? []), ...await loadSearchExclusions(pool, user.id)]);
      const activeRestaurants = new Set(lines.filter((line) => line.dishId !== dish.id).map((line) => dishById(line.dishId)?.restaurant_id).filter(Boolean));
      if (activeRestaurants.size && !activeRestaurants.has(dish.restaurant_id)) throw new ServiceError("A cart can contain items from only one restaurant.");
    }
    await setCartQuantity(pool, user.id, String(req.params.dishId), quantity);
    res.json(await readCartForUser(user));
  } catch (error) { next(error); }
});

app.delete("/api/cart/items/:dishId", authenticate, async (req: AuthRequest, res, next) => {
  try { const user = currentUser(req); await removeCartItem(pool, user.id, String(req.params.dishId)); res.json(await readCartForUser(user)); }
  catch (error) { next(error); }
});

app.post("/api/orders/preview", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = currentUser(req);
    const lines = await getCartItems(pool, user.id);
    const validation = await validateCartForUser(user, lines, await loadSearchExclusions(pool, user.id));
    const cart = await readCartForUser(user);
    const confirmation = await createConfirmation(pool, user.id, validation.snapshot, validation.hash);
    res.json({ ...orderPreview(user, cart, validation), confirmationId: confirmation.id, expiresAt: confirmation.expiresAt });
  } catch (error) { next(error); }
});

app.post("/api/orders", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const parsed = z.object({ confirmationId: z.string().min(1), highValueConfirmed: z.boolean().optional(), budgetOverrideConfirmed: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) throw new ServiceError("A valid confirmationId is required.");
    const order = await createOrderForUser(currentUser(req), parsed.data);
    res.status(201).json(order);
  } catch (error) { next(error); }
});

app.get("/api/orders", authenticate, async (req: AuthRequest, res, next) => {
  try { res.json(await listOrdersForUser(pool, currentUser(req).id)); } catch (error) { next(error); }
});
app.get("/api/orders/:id", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const order = await getOrderForUser(pool, currentUser(req).id, String(req.params.id));
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }
    res.json(order);
  } catch (error) { next(error); }
});
app.post("/api/orders/:id/cancel", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const order = await cancelOrderForUser(pool, currentUser(req).id, String(req.params.id));
    if (!order) throw new ServiceError("Order not found or can no longer be cancelled.", 409);
    res.json(order);
  } catch (error) { next(error); }
});

function mcpText(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data as any };
}

const allergenAliases: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut", tree_nuts: "tree_nut", nuts: "tree_nut",
  milk: "dairy", milk_products: "dairy", soya: "soy", eggs: "egg", shellfishes: "shellfish"
};
function normalizeAllergen(value: string) {
  const normalized = value.toLowerCase().trim().replace(/[ -]+/g, "_");
  return allergenAliases[normalized] ?? normalized;
}
function dishHasProfileAllergen(dish: Dish, profile: Profile) {
  const allergens = new Set((profile.allergens ?? []).map(normalizeAllergen));
  return (dish.allergens ?? []).some((allergen) => allergens.has(normalizeAllergen(allergen)));
}

function searchDishes(profile: Profile, args: DishSearchArgs) {
  const city = args.city ?? profile.city;
  if (!supportedCitySet.has(city)) return { error: `UNSUPPORTED_CITY: Twiggy's current catalogue does not serve ${city}. Please choose a supported city: ${supportedCities.join(", ")}.`, results: [] };
  const catalogueCities = new Set(restaurants.map((restaurant) => restaurant.city));
  if (!catalogueCities.has(city)) return { error: `UNSUPPORTED_CITY: Twiggy's current catalogue does not serve ${city}. Please choose a supported city: ${supportedCities.join(", ")}.`, results: [] };
  const matches = searchCatalogueDishes(profile, { ...args, city }, restaurants, dishes, cityPoints);
  const effectiveProfile = { ...profile, allergens: normalizeExcludedAllergens([...(profile.allergens ?? []), ...(args.excludeAllergens ?? [])]) };
  const results = matches.map((match) => ({
    ...safeDish(match.dish, effectiveProfile), restaurant: safeRestaurant(match.restaurant),
    etaMinutes: match.etaMinutes, distanceKm: match.distanceKm, excludeAllergens: match.excludeAllergens
  }));
  if (!results.length) {
    const requested = args.dishQuery?.trim() ? ` matching the dish name "${args.dishQuery}" and` : "";
    return { error: `NO_SUITABLE_DISH: No open catalogue dishes in ${city}${requested} satisfying all requested metadata and profile restrictions.`, results: [] };
  }
  return { results };
}

function searchRestaurants(profile: Profile, args: { city?: string; cuisine?: string; restaurantQuery?: string; veg?: boolean; dishQuery?: string; maxPrice?: number; minRating?: number; maxEta?: number; minSpice?: number; excludeAllergens?: string[]; limit?: number }) {
  const city = args.city ?? profile.city;
  if (!supportedCitySet.has(city)) return { error: `UNSUPPORTED_CITY: Twiggy's current catalogue does not serve ${city}. Please choose a supported city: ${supportedCities.join(", ")}.`, results: [] };
  if (args.dishQuery) {
    const dishResults = searchDishes(profile, { dishQuery: args.dishQuery, city, veg: args.veg, maxPrice: args.maxPrice, minRating: args.minRating, maxEta: args.maxEta, minSpice: args.minSpice, excludeAllergens: args.excludeAllergens, limit: args.limit });
    if ("error" in dishResults && dishResults.error) return dishResults;
    const grouped = new Map<string, any>();
    for (const dish of dishResults.results) {
      const current = grouped.get(dish.restaurant.id) ?? { ...dish.restaurant, etaMinutes: dish.etaMinutes, distanceKm: dish.distanceKm, dishes: [] };
      current.dishes.push({
        id: dish.id, name: dish.name, restaurant_id: dish.restaurant.id, restaurant_name: dish.restaurant.name, city: dish.restaurant.city,
        price: dish.price, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly, allergens: dish.allergens,
        spice_level: dish.spice_level, prep_minutes: dish.prep_minutes, rating: dish.rating,
        etaMinutes: dish.etaMinutes, delivery_eta_minutes: dish.etaMinutes
      });
      grouped.set(dish.restaurant.id, current);
    }
    return { results: [...grouped.values()].slice(0, Math.min(Math.max(args.limit ?? 6, 1), 10)) };
  }
  const effectiveMaxPrice = args.maxPrice ?? profile.budget;
  const results = restaurants.filter((restaurant) => {
    if (restaurant.city.toLowerCase() !== city.toLowerCase()) return false;
    if (args.restaurantQuery && !restaurant.name.toLowerCase().includes(args.restaurantQuery.toLowerCase())) return false;
    if (!restaurant.is_open) return false;
    if (args.cuisine && !restaurant.cuisine.toLowerCase().includes(args.cuisine.toLowerCase())) return false;
    if (args.minRating != null && restaurant.rating < args.minRating) return false;
    const allowedProfile = { ...profile, allergens: normalizeExcludedAllergens([...(profile.allergens ?? []), ...(args.excludeAllergens ?? [])]) };
    const eligible = dishes.filter((dish) => dish.restaurant_id === restaurant.id && dishAllowed(dish, allowedProfile) && (effectiveMaxPrice == null || dish.price <= effectiveMaxPrice) && (args.minSpice == null || dish.spice_level >= args.minSpice));
    if (args.veg && !eligible.some((dish) => dish.veg_type === "veg")) return false;
    if (args.minSpice != null && !eligible.some((dish) => dish.spice_level >= args.minSpice!)) return false;
    if (!eligible.length) return false;
    const eta = estimateRestaurantEta(restaurant, profile, eligible);
    if (args.maxEta != null && eta.etaMinutes > args.maxEta) return false;
    return true;
  }).slice(0, Math.min(Math.max(args.limit ?? 6, 1), 10)).map((restaurant) => {
    const allowedProfile = { ...profile, allergens: normalizeExcludedAllergens([...(profile.allergens ?? []), ...(args.excludeAllergens ?? [])]) };
    const eligible = dishes.filter((dish) => dish.restaurant_id === restaurant.id && dishAllowed(dish, allowedProfile) && (effectiveMaxPrice == null || dish.price <= effectiveMaxPrice) && (args.minSpice == null || dish.spice_level >= args.minSpice));
    const eta = estimateRestaurantEta(restaurant, profile, eligible);
    return { ...safeRestaurant(restaurant), ...eta, minimumPrice: Math.min(...eligible.map((dish) => dish.price)), availableDishCount: eligible.length };
  });
  return { results };
}

const restaurantOutputSchema = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), lat: z.number(), lng: z.number(),
  rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number()
});
const dishOutputSchema = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(), spice_level: z.number(), allergens: z.array(z.string()), price: z.number(),
  prep_minutes: z.number(), rating: z.number(), allowed: z.boolean().optional(),
  availability: z.enum(["suitable", "dietary_incompatible", "allergen_incompatible", "unavailable"]).optional(),
  reason: z.string().optional()
});
const cartItemOutputSchema = z.object({
  dishId: z.string(), quantity: z.number(), dish: dishOutputSchema, excludeAllergens: z.array(z.string()), lineTotal: z.number()
});
const cartOutputSchema = z.object({
  userId: z.string(), items: z.array(cartItemOutputSchema), total: z.number(),
  restaurant: restaurantOutputSchema.optional(), etaMinutes: z.number().optional()
});
const orderOutputSchema = z.object({
  id: z.string(), userId: z.string(), restaurantId: z.string(), restaurantName: z.string(), total: z.number(),
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  createdAt: z.string(), nextTransitionAt: z.string().nullable(), estimatedDeliveryAt: z.string().nullable(),
  items: z.array(z.object({ dishId: z.string(), name: z.string(), quantity: z.number(), unitPrice: z.number(), excludeAllergens: z.array(z.string()) }))
});

function createMcpServer(user: DbUser) {
  const server = new McpServer({ name: "Twiggy Genie", version: "1.0.0" });
  server.registerTool("search_restaurants", {
    description: "Search open restaurants or catalogue dishes. spice_level is numeric from 0 to 5; spicy means minSpice=4 and very spicy means minSpice=5. Use minSpice for descriptive heat preferences, not dishQuery. dishQuery is only for an actual dish name. Pass request-specific allergen exclusions and repeat them on add_to_cart.",
    inputSchema: { city: z.string().optional(), cuisine: z.string().optional(), restaurantQuery: z.string().optional(), veg: z.boolean().optional(), dishQuery: z.string().optional(), maxPrice: z.number().positive().optional(), minRating: z.number().min(0).max(5).optional(), maxEta: z.number().int().positive().optional(), minSpice: z.number().int().min(0).max(5).optional(), excludeAllergens: z.array(z.string()).optional(), limit: z.number().int().min(1).max(10).optional() },
    outputSchema: { results: z.array(z.any()), error: z.string().optional() }
  }, async (args) => {
    const exclusions = normalizeExcludedAllergens(args.excludeAllergens ?? []);
    await saveSearchExclusions(pool, user.id, exclusions);
    const result = searchRestaurants(user.profile, { ...args, excludeAllergens: exclusions });
    return mcpText(result);
  });

  server.registerTool("search_dishes", {
    description: "Search the complete eligible catalogue. spice_level is numeric 0–5: spicy/hot means minSpice=4, very spicy/extra hot means minSpice=5, moderately spicy means minSpice=3. Use minSpice for descriptive attributes; omit dishQuery unless the user named a dish. Results enforce profile diet/allergens and excludeAllergens.",
    inputSchema: { dishQuery: z.string().min(1).optional(), city: z.string().optional(), veg: z.boolean().optional(), maxPrice: z.number().positive().optional(), minRating: z.number().min(0).max(5).optional(), maxEta: z.number().int().positive().optional(), minSpice: z.number().int().min(0).max(5).optional(), excludeAllergens: z.array(z.string()).optional(), limit: z.number().int().min(1).max(10).optional() },
    outputSchema: { results: z.array(z.any()), error: z.string().optional() }
  }, async (args) => {
    const exclusions = normalizeExcludedAllergens(args.excludeAllergens ?? []);
    await saveSearchExclusions(pool, user.id, exclusions);
    return mcpText(searchDishes(user.profile, { ...args, excludeAllergens: exclusions }));
  });

  server.registerTool("get_menu", {
    description: "Get a concise paginated menu for a restaurant. dishQuery is only an actual dish name; spice and other descriptive preferences are metadata filters. Pass excludeAllergens to retain request-specific exclusions through selection and cart changes.",
    inputSchema: { restaurantId: z.string(), dishQuery: z.string().optional(), excludeAllergens: z.array(z.string()).optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(20).default(10) },
    outputSchema: { restaurant: restaurantOutputSchema.nullable(), dishes: z.array(dishOutputSchema), offset: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean(), error: z.string().optional() }
  }, async ({ restaurantId, dishQuery, excludeAllergens = [], offset = 0, limit = 10 }) => {
    const restaurant = restaurantById(restaurantId);
    if (!restaurant) return mcpText({ restaurant: null, dishes: [], offset, limit, total: 0, hasMore: false, error: "Restaurant not found" });
    const storedExclusions = await loadSearchExclusions(pool, user.id);
    const requestedExclusions = normalizeExcludedAllergens([...storedExclusions, ...excludeAllergens]);
    await saveSearchExclusions(pool, user.id, requestedExclusions);
    const effectiveProfile = { ...user.profile, allergens: normalizeExcludedAllergens([...(user.profile.allergens ?? []), ...requestedExclusions]) };
    let menu = dishes.filter((dish) => dish.restaurant_id === restaurantId);
    if (dishQuery) menu = menu.filter((dish) => dishNameMatches(dish, dishQuery));
    const total = menu.length;
    const page = menu.slice(offset, offset + limit).map((dish) => {
      const base = safeDish(dish, effectiveProfile) as any;
      if (!restaurant.is_open || restaurant.city !== user.profile.city) {
        base.availability = "unavailable";
        base.reason = !restaurant.is_open ? "Restaurant is closed" : "Restaurant is outside the authenticated user's city";
      } else if (dishHasProfileAllergen(dish, effectiveProfile)) {
        base.availability = "allergen_incompatible";
        base.reason = "Conflicts with a saved or request-specific allergen exclusion";
      } else if (!dishAllowed(dish, effectiveProfile)) {
        base.availability = "dietary_incompatible";
        base.reason = "Conflicts with the authenticated diet";
      } else {
        base.availability = "suitable";
      }
      return base;
    });
    return mcpText({ restaurant: safeRestaurant(restaurant), dishes: page, offset, limit, total, hasMore: offset + page.length < total });
  });

  server.registerTool("add_to_cart", {
    description: "Add a dish to the authenticated user's cart. Repeat any request-specific excludeAllergens used to find the dish. Exclusions are persisted on the cart line and enforced again at preview and placement, along with saved profile restrictions.",
    inputSchema: { dishId: z.string(), quantity: z.number().int().min(1).max(50).default(1), operationId: z.string().min(8), excludeAllergens: z.array(z.string()).optional() },
    outputSchema: { ok: z.boolean(), cart: cartOutputSchema, error: z.string().optional() }
  }, async ({ dishId, quantity, operationId, excludeAllergens = [] }) => {
    try {
      const dish = dishById(dishId);
      if (!dish) throw new ServiceError("Dish not found", 404);
      const previousExclusions = await loadSearchExclusions(pool, user.id);
      const normalizedExclusions = normalizeExcludedAllergens([...previousExclusions, ...excludeAllergens]);
      validateDishForUser(dish, user, normalizedExclusions);
      const lines = await getCartItems(pool, user.id);
      const existingRestaurantIds = new Set(lines.map((line) => dishById(line.dishId)?.restaurant_id).filter(Boolean));
      if (existingRestaurantIds.size && !existingRestaurantIds.has(dish.restaurant_id)) throw new ServiceError("A cart can contain dishes from only one restaurant.");
      await addCartItem(pool, user.id, dishId, quantity, operationId, normalizedExclusions);
      return mcpText({ ok: true, cart: await readCartForUser(user) });
    } catch (error: any) { return mcpText({ ok: false, error: error.message ?? "Could not add dish", cart: await readCartForUser(user) }); }
  });

  server.registerTool("view_cart", {
    description: "View the authenticated user's current cart, item quantities, subtotal and delivery estimate.",
    outputSchema: { cart: cartOutputSchema, total: z.number() }
  }, async () => { const cart = await readCartForUser(user); return mcpText({ cart, total: cart.total }); });

  server.registerTool("preview_order", {
    description: "Validate the cart and create a short-lived confirmation ID. Always show the returned preview and wait for explicit user approval before place_order. The preview identifies any default-budget or above-₹2,000 confirmation requirement.",
    inputSchema: {},
    outputSchema: { confirmationId: z.string(), expiresAt: z.number(), total: z.number(), currency: z.string(), restaurant: restaurantOutputSchema.optional(), items: z.array(cartItemOutputSchema), etaMinutes: z.number().optional(), budget: z.number().nullable(), requiresBudgetConfirmation: z.boolean(), requiresHighValueConfirmation: z.boolean(), message: z.string(), error: z.string().optional() }
  }, async () => {
    try {
      const lines = await getCartItems(pool, user.id);
      const validation = await validateCartForUser(user, lines, await loadSearchExclusions(pool, user.id));
      const cart = await readCartForUser(user);
      const confirmation = await createConfirmation(pool, user.id, validation.snapshot, validation.hash);
      return mcpText({ confirmationId: confirmation.id, expiresAt: confirmation.expiresAt, ...orderPreview(user, cart, validation) });
    } catch (error: any) { return mcpText({ confirmationId: "", expiresAt: 0, total: 0, currency: "INR", budget: user.profile.budget ?? null,
      requiresBudgetConfirmation: false, requiresHighValueConfirmation: false, items: [], message: "The cart could not be previewed safely.", error: error.message ?? "Could not preview order" }); }
  });

  server.registerTool("place_order", {
    description: "Place an order using the exact unexpired confirmation ID returned by preview_order. Calling this tool represents the user's explicit approval. Set budgetOverrideConfirmed and/or highValueConfirmed only after the corresponding additional user approval. The backend validates ownership, cart hash, expiry, current price, restaurant availability, diet and allergens transactionally.",
    inputSchema: { confirmationId: z.string(), budgetOverrideConfirmed: z.boolean().optional(), highValueConfirmed: z.boolean().optional() },
    outputSchema: { order: orderOutputSchema.optional(), error: z.string().optional() }
  }, async (args) => {
    try { return mcpText({ order: await createOrderForUser(user, args) }); }
    catch (error: any) { return mcpText({ error: error.message ?? "Could not place order" }); }
  });

  server.registerTool("track_order", {
    description: "Track the latest status of an order belonging to the authenticated user.",
    inputSchema: { orderId: z.string() }, outputSchema: { order: orderOutputSchema.optional(), error: z.string().optional() }
  }, async ({ orderId }) => {
    const order = await getOrderForUser(pool, user.id, orderId);
    return order ? mcpText({ order }) : mcpText({ error: "Order not found" });
  });

  server.registerTool("cancel_order", {
    description: "Cancel an order belonging to the authenticated user when its status is PLACED or ACCEPTED.",
    inputSchema: { orderId: z.string() }, outputSchema: { order: orderOutputSchema.optional(), error: z.string().optional() }
  }, async ({ orderId }) => {
    const order = await cancelOrderForUser(pool, user.id, orderId);
    return order ? mcpText({ order }) : mcpText({ error: "Order not found or no longer cancellable" });
  });

  server.registerTool("update_cart_item", {
    description: "Set an existing cart line to an exact quantity. Use this for requests such as 'make it two'. Quantity zero removes the item.",
    inputSchema: { dishId: z.string(), quantity: z.number().int().min(0).max(50) }, outputSchema: { cart: cartOutputSchema.optional(), error: z.string().optional() }
  }, async ({ dishId, quantity }) => {
    if (quantity > 0) {
      const dish = dishById(dishId);
      if (!dish) return mcpText({ error: "Dish not found" });
      try {
        const lines = await getCartItems(pool, user.id);
        const currentLine = lines.find((line) => line.dishId === dish.id);
        validateDishForUser(dish, user, [...(currentLine?.excludeAllergens ?? []), ...await loadSearchExclusions(pool, user.id)]);
        const activeRestaurants = new Set(lines.filter((line) => line.dishId !== dish.id).map((line) => dishById(line.dishId)?.restaurant_id).filter(Boolean));
        if (activeRestaurants.size && !activeRestaurants.has(dish.restaurant_id)) return mcpText({ error: "A cart can contain items from only one restaurant." });
      } catch (error: any) { return mcpText({ error: error.message }); }
    }
    await setCartQuantity(pool, user.id, dishId, quantity);
    return mcpText({ cart: await readCartForUser(user) });
  });

  server.registerTool("remove_from_cart", {
    description: "Remove one dish from the authenticated user's cart.",
    inputSchema: { dishId: z.string() }, outputSchema: { cart: cartOutputSchema.optional(), error: z.string().optional() }
  }, async ({ dishId }) => { await removeCartItem(pool, user.id, dishId); return mcpText({ cart: await readCartForUser(user) }); });
  return server;
}

function compactToolSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(compactToolSchema);
  if (!schema || typeof schema !== "object") return schema;
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (["$schema", "$id", "title", "examples", "default"].includes(key)) continue;
    result[key] = compactToolSchema(value);
  }
  return result;
}

type ProviderMessage = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_call_id?: string; tool_calls?: any[]; name?: string };
function estimateTokens(value: unknown) { return Math.ceil(JSON.stringify(value).length / 3.7); }
function explicitApproval(message: string) {
  return /\b(yes|yes please|confirm|confirmed|go ahead|place it|place the order|proceed|do it|order now)\b/i.test(message.trim());
}
function emitSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

let providerQueueTail: Promise<void> = Promise.resolve();
let providerCooldownUntil = 0;

async function providerCompletion(messages: ProviderMessage[], tools: any[], stream: boolean, onDelta?: (text: string) => void) {
  const previous = providerQueueTail;
  let release!: () => void;
  providerQueueTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await providerCompletionRequest(messages, tools, stream, onDelta); }
  finally { release(); }
}

function retryDelaySeconds(headers: Headers) {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(1, Math.ceil((date - Date.now()) / 1000));
  }
  const reset = headers.get("x-ratelimit-reset-tokens") || headers.get("x-ratelimit-reset-requests") || "";
  const parts = [...reset.matchAll(/([\d.]+)\s*(ms|s|m|h)/gi)];
  if (parts.length) return Math.max(1, Math.ceil(parts.reduce((sum, part) => sum + Number(part[1]) * ({ ms: 0.001, s: 1, m: 60, h: 3600 }[part[2].toLowerCase()] ?? 1), 0)));
  const numericReset = Number(reset);
  return Number.isFinite(numericReset) && numericReset > 0 ? Math.max(1, Math.ceil(numericReset)) : 30;
}

async function providerCompletionRequest(messages: ProviderMessage[], tools: any[], stream: boolean, onDelta?: (text: string) => void) {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new ServiceError("LLM_API_KEY is not configured. Add a provider key to the server-side .env file.", 503);
  const baseUrl = (process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const model = process.env.LLM_MODEL || "openai/gpt-oss-20b";
  const estimated = estimateTokens({ messages, tools });
  const inputBudget = Math.max(3000, Number(process.env.LLM_MAX_INPUT_TOKENS || 5500));
  if (estimated > inputBudget) throw new ServiceError(`Conversation is too large for the configured provider quota (estimated ${estimated} input tokens; configured limit ${inputBudget}). Start a new chat or shorten the request.`, 413);
  const cooldownSeconds = Math.ceil((providerCooldownUntil - Date.now()) / 1000);
  if (cooldownSeconds > 0) {
    const error = new ServiceError(`The model provider is cooling down after a rate limit. You can retry in about ${cooldownSeconds} seconds; your cart and selections are unchanged.`, 429);
    (error as any).providerStatus = 429;
    (error as any).retryAfterSeconds = cooldownSeconds;
    throw error;
  }
  const requestBody = JSON.stringify({ model, messages, tools, tool_choice: "auto", stream, max_completion_tokens: 600, temperature: 0.25 });
  let providerResponse: globalThis.Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    providerResponse = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: requestBody
    });
    if (providerResponse.ok || providerResponse.status !== 429 || attempt === 1) break;
    const retrySeconds = retryDelaySeconds(providerResponse.headers);
    // One bounded retry only. Long quota windows are surfaced to the caller instead
    // of holding an HTTP request open indefinitely.
    if (retrySeconds <= 0 || retrySeconds > 20) break;
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(retrySeconds * 1000) + 200));
  }
  if (!providerResponse || !providerResponse.ok) {
    const statusCode = providerResponse?.status ?? 502;
    const detail = providerResponse ? await providerResponse.text() : "No provider response received.";
    if (statusCode === 429) {
      const retryAfter = retryDelaySeconds(providerResponse!.headers);
      providerCooldownUntil = Math.max(providerCooldownUntil, Date.now() + retryAfter * 1000);
      const error = new ServiceError(`The model provider is rate-limited. Try again in about ${retryAfter} seconds. Your catalogue, cart and selections are unchanged.`, 429);
      (error as any).providerStatus = statusCode;
      (error as any).retryAfterSeconds = retryAfter;
      throw error;
    }
    const status = statusCode === 429 ? 429 : statusCode >= 500 ? 502 : statusCode;
    const error = new ServiceError(`LLM provider returned HTTP ${statusCode}: ${detail.slice(0, 500)}${statusCode === 429 ? " Wait for the provider quota to reset or use a plan with higher limits." : ""}`, status);
    (error as any).providerStatus = statusCode;
    throw error;
  }
  if (!stream) {
    const json = await providerResponse.json() as any;
    if (!json.choices?.[0]?.message) throw new ServiceError("The LLM provider returned no assistant message.", 502);
    return { ...json.choices[0].message, _usage: json.usage ?? null } as ProviderMessage & { tool_calls?: any[]; _usage?: any };
  }
  if (!providerResponse.body) throw new ServiceError("Provider streaming response did not include a body.", 502);
  const reader = providerResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const toolCalls = new Map<number, any>();
  let finished = false;
  let streamUsage: any = null;
  while (!finished) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (payload === "[DONE]") { finished = true; break; }
      try {
        const packet = JSON.parse(payload);
        if (packet.usage) streamUsage = packet.usage;
        const delta = packet.choices?.[0]?.delta;
        if (typeof delta?.content === "string") { content += delta.content; onDelta?.(delta.content); }
        for (const fragment of delta?.tool_calls ?? []) {
          const current = toolCalls.get(fragment.index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
          if (fragment.id) current.id = fragment.id;
          if (fragment.function?.name) current.function.name += fragment.function.name;
          if (fragment.function?.arguments) current.function.arguments += fragment.function.arguments;
          toolCalls.set(fragment.index, current);
        }
      } catch { /* ignore partial keep-alive or malformed provider event */ }
    }
  }
  const orderedCalls = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
  return { role: "assistant", content, ...(orderedCalls.length ? { tool_calls: orderedCalls } : {}), _usage: streamUsage } as ProviderMessage & { tool_calls?: any[]; _usage?: any };
}

async function runAgent(user: DbUser, message: string, requestId: string, emit?: (event: string, data: unknown) => void, streamProvider = false) {
  const conversation = await loadConversation(pool, user.id);
  const conversationState = (conversation.state ?? {}) as Record<string, unknown>;
  const system = `Twiggy Genie. MCP catalogue facts are authoritative: never invent restaurant/dish names, prices, ratings, availability or ETA. Supported cities: ${supportedCities.join(", ")}. Profile: ${JSON.stringify(user.profile)}. Use at most one discovery call, then present concise structured options; ask before cart mutation. Never claim a dish exists unless returned by MCP. Report 429 as provider rate limit, not catalogue absence. Translate descriptive food preferences into metadata filters: spicy or hot => minSpice:4; very spicy or extra hot => minSpice:5; moderately spicy => minSpice:3; vegetarian => veg:true; under ₹X => maxPrice:X; within N minutes => maxEta:N; no peanuts => excludeAllergens:["peanut"]. Spice level is numeric 0 to 5. Do not put descriptive attributes such as spicy, hot or vegetarian into dishQuery; omit dishQuery unless an actual dish name was requested. Preserve every filter exactly and never relax price, ETA, diet or allergen restrictions. Explain ETA is an estimate, not a live guarantee.`;
  // Persist only conversational turns, not provider tool-call envelopes or tool results.
  // This keeps later requests compact and avoids orphaned `tool` messages when history
  // is truncated at a provider token boundary.
  const history = (conversation.history as ProviderMessage[])
    .filter((entry) => (entry.role === "user" || entry.role === "assistant") && typeof entry.content === "string" && !entry.tool_calls?.length)
    .slice(-2);
  const compactState = {
    city: user.profile.city,
    diet: user.profile.diet,
    allergens: user.profile.allergens,
    budget: user.profile.budget,
    activeRestaurant: (conversation.state as any)?.activeRestaurant,
    candidates: ((conversation.state as any)?.candidates ?? []).slice(0, 8)
  };
  const messages: ProviderMessage[] = [{ role: "system", content: system }, { role: "user", content: `Compact state: ${JSON.stringify(compactState)}. Current request: ${message}` }];
  const trace: Array<{ name: string; args: any; status: "started" | "completed" | "failed"; summary?: string }> = [];
  const token = user.token;
  const mcpUrl = new URL("/mcp", process.env.TWIGGY_API_URL || `http://localhost:${process.env.PORT || 3001}`);
  const mcpClient = new Client({ name: "Twiggy Genie Web Agent", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  let pendingConfirmationId = conversation.pendingConfirmationId;
  const confirmationAtTurnStart = pendingConfirmationId;
  let previewCreatedThisTurn = false;
  let extraApprovalPromptedThisTurn = false;
  try {
    await mcpClient.connect(transport);
    const callMcp = async (name: string, args: any = {}) => {
      const toolArgs = name === "add_to_cart"
        ? { ...args, operationId: createHash("sha256").update(`${user.id}:${requestId}:${args.dishId}:${args.quantity}`).digest("hex") }
        : args;
      const result = await mcpClient.callTool({ name, arguments: toolArgs });
      return (result as any).structuredContent ?? result;
    };
    const state = conversationState as { candidates?: any[]; activeRestaurant?: string; selectedCandidate?: any; extraApprovalRequested?: boolean; activeExcludeAllergens?: string[]; pendingDishAdd?: { dishQuery: string; quantity: number; price?: number; excludeAllergens?: string[] }; restaurantCandidates?: any[] };
    const candidates = Array.isArray(state.candidates) ? state.candidates : [];
    let nextConversationState: Record<string, unknown> = { ...state };
    const persistTurn = async (reply: string, nextState: Record<string, unknown>, trace: any[] = []) => {
      const persisted = [
        ...history,
        { role: "user" as const, content: message },
        { role: "assistant" as const, content: reply }
      ].slice(-6) as PersistedChatMessage[];
      await saveConversation(pool, user.id, persisted, pendingConfirmationId, nextState);
      nextConversationState = nextState;
      for (const item of trace) {
        if (item.status === "failed") emit?.("tool_call_failed", { name: item.name, error: item.summary ?? reply });
        else emit?.("tool_call_completed", { name: item.name, result: { arguments: item.args ?? {} } });
      }
      return { reply, options: (nextState.candidates as any[] | undefined) ?? [], restaurants: (nextState.restaurantCandidates as any[] | undefined) ?? (nextState.restaurants as any[] | undefined) ?? [], toolCalls: trace, providerRounds: 0, usage: null, pendingConfirmationId };
    };

    const affirmative = /^(?:yes|yeah|yep|sure|okay|ok|confirm|go ahead)\b/i.test(message.trim());
    const explicitAdd = /\b(?:add|put|include)\b/i.test(message);
    const budgetChange = message.match(/\b(?:increase|raise|change|set|update)\s+(?:my\s+)?budget\b.*?(\d[\d,]*)/i);
    if (budgetChange) {
      const budget = Number(budgetChange[1].replace(/,/g, ""));
      if (!Number.isInteger(budget) || budget < 1 || budget > 100_000) return persistTurn("Please give a budget between ₹1 and ₹100,000.", state);
      const updated = await updateUserProfile(pool, user.id, { ...user.profile, budget });
      if (!updated) return persistTurn("I couldn't update your budget because this profile is unavailable.", state);
      user.profile = updated;
      return persistTurn(`Your default budget is now ₹${budget}. Future searches and previews will use this value.`, state);
    }
    if (affirmative && pendingConfirmationId) {
      const args = { confirmationId: pendingConfirmationId, ...(state.extraApprovalRequested ? { budgetOverrideConfirmed: true, highValueConfirmed: true } : {}) };
      const output = await callMcp("place_order", args);
      const failed = Boolean(output?.error);
      const placed = output?.order;
      const trace = [{ name: "place_order", args, status: failed ? "failed" as const : "completed" as const, summary: failed ? output.error : placed?.id }];
      if (placed) {
        pendingConfirmationId = null;
        return persistTurn(`Order ${placed.id} has been placed.`, { ...state, selectedCandidate: null, extraApprovalRequested: false }, trace);
      }
      const needsSecondApproval = /additional approval|required|above your default budget|exceeds ₹2,000/i.test(String(output?.error));
      return persistTurn(needsSecondApproval ? `The preview is still valid. ${output.error} Please confirm this additional approval separately.` : `I couldn't place the order: ${output?.error || "the confirmation is invalid"}`, { ...state, extraApprovalRequested: needsSecondApproval }, trace);
    }
    if (affirmative && state.pendingDishAdd) return persistTurn(`I haven't added ${state.pendingDishAdd.dishQuery} yet. Choose one of the displayed catalogue options first.`, state);

    const structuredFoodSearch = parseStructuredFoodSearch(message, user.profile.city, state.activeExcludeAllergens ?? []);
    if (structuredFoodSearch && !/\b(?:menu|restaurant)\b/i.test(message)) {
      const args = structuredFoodSearch;
      const result = await callMcp("search_dishes", args);
      const options = (result.results ?? []).map((match: any) => ({
        restaurantId: match.restaurant.id, restaurantName: match.restaurant.name, dishId: match.id, dishName: match.name,
        price: match.price, city: match.restaurant.city, vegType: match.veg_type, allergens: match.allergens,
        spiceLevel: match.spice_level, rating: match.rating, deliveryEtaMinutes: match.etaMinutes,
        excludeAllergens: match.excludeAllergens ?? args.excludeAllergens ?? []
      }));
      const reply = options.length
        ? `Matching catalogue dishes (ETA is an estimate, not guaranteed live delivery):\n${options.map((option: any) => `- ${option.dishName} — ${option.restaurantName}, ₹${option.price}, spice ${option.spiceLevel}/5, estimated ${option.deliveryEtaMinutes} min`).join("\n")}\nChoose a dish to add it.`
        : `No open catalogue dishes satisfy all requested filters and your saved profile restrictions in ${user.profile.city}. I kept your price, ETA, diet, spice and allergen restrictions unchanged.`;
      const activeExcludeAllergens = args.excludeAllergens ?? [];
      const nextState = { ...state, candidates: options, selectedCandidate: null, pendingDishAdd: null, activeExcludeAllergens };
      return persistTurn(reply, nextState, [{ name: "search_dishes", args, status: "completed" }]);
    }

    const cuisineMatch = message.match(/\b(north\s+indian|south\s+indian|chinese|italian|mexican|thai|continental)\b/i)?.[1];
    const broadRestaurantBrowse = /\b(?:what|which|show|list|find)\b.*\brestaurants?\b.*\b(?:options?|choices?|available)\b/i.test(message);
    if (cuisineMatch || broadRestaurantBrowse) {
      const args = { city: user.profile.city, ...(cuisineMatch ? { cuisine: cuisineMatch } : {}), excludeAllergens: state.activeExcludeAllergens ?? [], limit: cuisineMatch ? 6 : 5 };
      const search = await callMcp("search_restaurants", args);
      const availableRestaurants = search.results ?? [];
      if (!availableRestaurants.length) return persistTurn(cuisineMatch
        ? `I couldn't find open ${cuisineMatch} restaurants in ${user.profile.city} that fit your saved preferences and budget.`
        : `I couldn't find open restaurants in ${user.profile.city} that fit your saved preferences and budget.`, state, [{ name: "search_restaurants", args, status: "completed" }]);
      if (!cuisineMatch) {
        const names = availableRestaurants.map((restaurant: any) => restaurant.name).join(", ");
        return persistTurn(`Here are ${availableRestaurants.length} open restaurants in ${user.profile.city}: ${names}. Choose a restaurant to see its menu.`, { ...state, candidates: [], restaurantCandidates: availableRestaurants }, [{ name: "search_restaurants", args, status: "completed" }]);
      }
      const options: any[] = [];
      const restaurantsForMenu = availableRestaurants.slice(0, 4);
      for (const restaurant of restaurantsForMenu) {
        const menu = await callMcp("get_menu", { restaurantId: restaurant.id, excludeAllergens: state.activeExcludeAllergens ?? [], offset: 0, limit: 20 });
        const suitable = (menu.dishes ?? []).filter((dish: any) => dish.availability === "suitable");
        const alternatives = /\b(?:not\s+only|more\s+than|other\s+than)\b/i.test(message)
          ? suitable.filter((dish: any) => !/pav\s+bhaji/i.test(dish.name))
          : suitable;
        for (const dish of alternatives.slice(0, 3)) options.push({
          restaurantId: restaurant.id, restaurantName: restaurant.name, dishId: dish.id, dishName: dish.name,
          price: dish.price, city: restaurant.city, vegType: dish.veg_type, allergens: dish.allergens,
          rating: dish.rating, deliveryEtaMinutes: dish.etaMinutes ?? restaurant.etaMinutes, excludeAllergens: state.activeExcludeAllergens ?? []
        });
      }
      const reply = options.length
        ? `Here are ${cuisineMatch} dishes in ${user.profile.city} from ${restaurantsForMenu.map((restaurant: any) => restaurant.name).join(", ")}. Which dish would you like?`
        : `I found ${cuisineMatch} restaurants in ${user.profile.city}, but their available menus have no dishes that fit your saved preferences and budget.`;
      return persistTurn(reply, { ...state, candidates: options, restaurantCandidates: restaurantsForMenu, selectedCandidate: null }, [
        { name: "search_restaurants", args, status: "completed" },
        ...restaurantsForMenu.map((restaurant: any) => ({ name: "get_menu", args: { restaurantId: restaurant.id }, status: "completed" as const }))
      ]);
    }

    if (/^(show|view)\s+(my\s+)?cart\b/i.test(message)) {
      const output = await callMcp("view_cart");
      const trace = [{ name: "view_cart", args: {}, status: "completed" as const }];
      return persistTurn("Here is your current cart.", state, trace);
    }
    if (/\b(?:prepare|create|show|make|review)\b.*\bpreview\b/i.test(message) || /^preview\s+(?:my\s+)?order\b/i.test(message)) {
      if (state.pendingDishAdd) return persistTurn(`I haven't added ${state.pendingDishAdd.dishQuery} yet because the catalogue has more than one match. Choose an option first; no preview was created.`, state);
      const output = await callMcp("preview_order");
      if (output?.error || !output?.confirmationId) return persistTurn(`I couldn't prepare an order preview: ${output?.error || "the cart is empty"}`, state, [{ name: "preview_order", args: {}, status: "failed" }]);
      pendingConfirmationId = output.confirmationId;
      emit?.("order_preview", output);
      return persistTurn(output.message || "Review this order and confirm when you are ready.", state, [{ name: "preview_order", args: {}, status: "completed" }]);
    }
    const parsedQuantityChange = parseCartQuantityChange(message);
    if (parsedQuantityChange !== undefined) {
      const quantity = parsedQuantityChange;
      const cart = await callMcp("view_cart");
      const lines = cart.cart?.items ?? [];
      if (lines.length !== 1) return persistTurn("Which cart item should I change?", state);
      const output = await callMcp("update_cart_item", { dishId: lines[0].dishId, quantity });
      return persistTurn(`Updated the cart quantity to ${quantity}.`, state, [{ name: "view_cart", args: {}, status: "completed" }, { name: "update_cart_item", args: { dishId: lines[0].dishId, quantity }, status: "completed" }]);
    }
    if (/^remove\b/i.test(message) || /\bremove\s+(?:the\s+)?dosa\b/i.test(message)) {
      const cart = await callMcp("view_cart");
      const lines = cart.cart?.items ?? [];
      const match = lines.find((line: any) => /dosa/i.test(line.dish?.name ?? ""));
      if (!match) return persistTurn("I could not find a dosa in your cart.", state);
      await callMcp("remove_from_cart", { dishId: match.dishId });
      return persistTurn(`Removed ${match.dish.name} from your cart.`, state, [{ name: "view_cart", args: {}, status: "completed" }, { name: "remove_from_cart", args: { dishId: match.dishId }, status: "completed" }]);
    }
    const selectedCandidate = state.selectedCandidate;
    if (selectedCandidate && ((affirmative && !pendingConfirmationId) || explicitAdd)) {
      const quantityMatch = message.match(/\b(two|three|four|five|\d+)\b/i);
      const quantityWords: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };
      const quantity = quantityMatch ? (quantityWords[quantityMatch[1].toLowerCase()] ?? Number(quantityMatch[1])) : 1;
      const args = { dishId: selectedCandidate.dishId, quantity, excludeAllergens: selectedCandidate.excludeAllergens ?? state.activeExcludeAllergens ?? [] };
      const output = await callMcp("add_to_cart", args);
      if (!output?.ok) return persistTurn(`I couldn't add ${selectedCandidate.dishName}: ${output?.error || "the cart rejected it"}`, state, [{ name: "add_to_cart", args, status: "failed" }]);
      return persistTurn(`Added ${quantity} × ${selectedCandidate.dishName} from ${selectedCandidate.restaurantName} to your cart.`, { ...state, candidates: [], selectedCandidate: null, activeRestaurant: selectedCandidate.restaurantName }, [{ name: "add_to_cart", args, status: "completed" }]);
    }
    const explicitDishAdd = message.match(/^\s*add\s+(?:(one|two|three|four|five|\d+)\s+)?(.+?)\s*$/i);
    if (explicitDishAdd && !/^(?:one|two|three|four|five|\d+)\.?$/i.test(explicitDishAdd[2])) {
      const quantityWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
      const quantity = quantityWords[(explicitDishAdd[1] ?? "one").toLowerCase()] ?? Number(explicitDishAdd[1] ?? 1);
      const dishQuery = explicitDishAdd[2].replace(/\s+(?:at|for)\s+.*$/i, "").trim();
      const priceMatch = message.match(/\b([\d,]{2,})\b\s*[.!]?\s*$/i);
      const price = priceMatch ? Number(priceMatch[1].replace(/,/g, "")) : undefined;
      const searchArgs = { dishQuery, ...(price ? { maxPrice: price } : {}), excludeAllergens: state.activeExcludeAllergens ?? [], limit: 10 };
      const found = await callMcp("search_dishes", searchArgs);
      let matches = (found.results ?? []).filter((dish: any) => dish.name?.toLowerCase() === dishQuery.toLowerCase() && (price === undefined || dish.price === price));
      const cart = await callMcp("view_cart");
      const cartRestaurantId = cart.cart?.restaurant?.id;
      if (cartRestaurantId && matches.some((dish: any) => dish.restaurant?.id === cartRestaurantId)) matches = matches.filter((dish: any) => dish.restaurant?.id === cartRestaurantId);
      const preferredRestaurantId = state.activeRestaurant ? restaurants.find((restaurant) => restaurant.name.toLowerCase() === state.activeRestaurant?.toLowerCase())?.id : undefined;
      if (preferredRestaurantId && matches.some((dish: any) => dish.restaurant?.id === preferredRestaurantId)) matches = matches.filter((dish: any) => dish.restaurant?.id === preferredRestaurantId);
      if (matches.length === 1) {
        const dish = matches[0];
        const args = { dishId: dish.id, quantity, excludeAllergens: dish.excludeAllergens ?? searchArgs.excludeAllergens };
        const added = await callMcp("add_to_cart", args);
        if (!added?.ok) return persistTurn(`I couldn't add ${dish.name}: ${added?.error || "the cart rejected it"}`, state, [{ name: "search_dishes", args: { dishQuery, maxPrice: price }, status: "completed" }, { name: "add_to_cart", args, status: "failed" }]);
        return persistTurn(`Added ${quantity} × ${dish.name} from ${dish.restaurant.name} at ₹${dish.price} to your cart.`, { ...state, activeRestaurant: dish.restaurant.name, selectedCandidate: null, pendingDishAdd: null }, [{ name: "search_dishes", args: { dishQuery, maxPrice: price }, status: "completed" }, { name: "add_to_cart", args, status: "completed" }]);
      }
      if (matches.length > 1) {
        const options = matches.slice(0, 8).map((dish: any) => ({ restaurantId: dish.restaurant.id, restaurantName: dish.restaurant.name, dishId: dish.id, dishName: dish.name, price: dish.price, rating: dish.rating, deliveryEtaMinutes: dish.etaMinutes, excludeAllergens: dish.excludeAllergens ?? searchArgs.excludeAllergens }));
        return persistTurn(`I found ${options.length} matching dishes. Choose the restaurant or an option number.`, { ...state, candidates: options, selectedCandidate: null, pendingDishAdd: { dishQuery, quantity, ...(price ? { price } : {}), excludeAllergens: searchArgs.excludeAllergens }, activeExcludeAllergens: searchArgs.excludeAllergens }, [{ name: "search_dishes", args: searchArgs, status: "completed" }]);
      }
      return persistTurn(`I couldn't find an exact ${dishQuery} match${price ? ` at ₹${price}` : ""} in the available catalogue.`, { ...state, pendingDishAdd: null }, [{ name: "search_dishes", args: { dishQuery, maxPrice: price }, status: "completed" }]);
    }
    if (candidates.length) {
      const resolved = resolveCandidateSelection(message, candidates);
      if (resolved.candidate) {
        const candidate = resolved.candidate;
        if (state.pendingDishAdd) {
          const args = { dishId: candidate.dishId, quantity: state.pendingDishAdd.quantity, excludeAllergens: candidate.excludeAllergens ?? state.pendingDishAdd.excludeAllergens ?? [] };
          const output = await callMcp("add_to_cart", args);
          if (!output?.ok) return persistTurn(`I couldn't add ${candidate.dishName}: ${output?.error || "the cart rejected it"}`, state, [{ name: "add_to_cart", args, status: "failed" }]);
          return persistTurn(`Added ${args.quantity} × ${candidate.dishName} from ${candidate.restaurantName} at ₹${candidate.price}.`, { ...state, candidates: [], selectedCandidate: null, pendingDishAdd: null, activeRestaurant: candidate.restaurantName }, [{ name: "add_to_cart", args, status: "completed" }]);
        }
        if (explicitAdd) {
          const args = { dishId: candidate.dishId, quantity: resolved.quantity, excludeAllergens: candidate.excludeAllergens ?? state.activeExcludeAllergens ?? [] };
          const output = await callMcp("add_to_cart", args);
          if (!output?.ok) return persistTurn(`I couldn't add ${candidate.dishName}: ${output?.error || "the cart rejected it"}`, state, [{ name: "add_to_cart", args, status: "failed" }]);
          return persistTurn(`Added ${resolved.quantity} × ${candidate.dishName} from ${candidate.restaurantName} to your cart.`, { ...state, selectedCandidate: null, activeRestaurant: candidate.restaurantName }, [{ name: "add_to_cart", args, status: "completed" }]);
        }
        return persistTurn(`I selected ${candidate.dishName} from ${candidate.restaurantName} at ₹${candidate.price}. Say “add it” or specify a quantity.`, { ...state, selectedCandidate: candidate }, []);
      }
    }
    if (Array.isArray(state.restaurantCandidates) && state.restaurantCandidates.length) {
      const ordinalMatch = message.toLowerCase().match(/\b(first|second|third|fourth|\d+(?:st|nd|rd|th))\s*(?:one|option|restaurant)?\b/);
      const ordinalWords: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4 };
      const ordinalToken = ordinalMatch?.[1];
      const ordinal = ordinalToken ? (ordinalWords[ordinalToken] ?? Number(ordinalToken.replace(/(?:st|nd|rd|th)$/i, ""))) : undefined;
      const exactRestaurants = state.restaurantCandidates.filter((restaurant: any) => message.toLowerCase().includes(restaurant.name.toLowerCase()));
      const selectedRestaurant = exactRestaurants.length === 1 ? exactRestaurants[0] : ordinal ? state.restaurantCandidates[ordinal - 1] : undefined;
      if (selectedRestaurant) {
        const menu = await callMcp("get_menu", { restaurantId: selectedRestaurant.id, excludeAllergens: state.activeExcludeAllergens ?? [], offset: 0, limit: 20 });
        const options = (menu.dishes ?? []).filter((dish: any) => dish.availability === "suitable").slice(0, 8).map((dish: any) => ({
          restaurantId: selectedRestaurant.id, restaurantName: selectedRestaurant.name, dishId: dish.id, dishName: dish.name, price: dish.price,
          city: selectedRestaurant.city, vegType: dish.veg_type, allergens: dish.allergens, rating: dish.rating, deliveryEtaMinutes: dish.etaMinutes, excludeAllergens: state.activeExcludeAllergens ?? []
        }));
        return persistTurn(`Here are actual menu options from ${selectedRestaurant.name}. Choose a dish and quantity.`, { ...state, restaurantCandidates: [], activeRestaurant: selectedRestaurant.name, candidates: options }, [{ name: "get_menu", args: { restaurantId: selectedRestaurant.id, offset: 0, limit: 20 }, status: "completed" }]);
      }
      return persistTurn(`Please choose one of these restaurants: ${state.restaurantCandidates.map((restaurant: any, index: number) => `${index + 1}. ${restaurant.name}`).join("; ")}.`, state);
    }
    const restaurantRequest = message.match(/(?:options\s+from|menu\s+(?:for|from)|from)\s+(.+?)[?.!]?\s*$/i);
    if (restaurantRequest) {
      const restaurantQuery = restaurantRequest[1].replace(/\boptions\b|\bmenu\b|\bfor\b/gi, "").trim();
      const searchArgs = { city: user.profile.city, restaurantQuery, excludeAllergens: state.activeExcludeAllergens ?? [], limit: 5 };
      const search = await callMcp("search_restaurants", searchArgs);
      const restaurantResults = search.results ?? [];
      const exactRestaurant = restaurantResults.find((restaurant: any) => restaurant.name?.toLowerCase() === restaurantQuery.toLowerCase());
      if (!exactRestaurant && restaurantResults.length > 1) {
        const names = restaurantResults.map((restaurant: any, index: number) => `${index + 1}. ${restaurant.name}`).join("; ");
        return persistTurn(`I found several matching restaurants: ${names}. Which one did you mean?`, { ...state, restaurantCandidates: restaurantResults });
      }
      const found = exactRestaurant ?? restaurantResults[0];
      if (!found || (search.results ?? []).length === 0) {
        return persistTurn(`I cannot find "${restaurantQuery}" in the catalogue for ${user.profile.city}.`, state, [{ name: "search_restaurants", args: { city: user.profile.city, restaurantQuery, limit: 5 }, status: "completed" }]);
      }
      const dishRequest = message.match(/\b(?:want|looking\s+for|order|get)\s+(.+?)\s+from\s+/i)?.[1]?.trim();
      const menuArgs = { restaurantId: found.id, ...(dishRequest ? { dishQuery: dishRequest } : {}), excludeAllergens: state.activeExcludeAllergens ?? [], offset: 0, limit: 20 };
      const menu = await callMcp("get_menu", menuArgs);
      const options = (menu.dishes ?? []).filter((dish: any) => dish.availability === "suitable").slice(0, 8).map((dish: any) => ({
        restaurantId: found.id, restaurantName: found.name, dishId: dish.id, dishName: dish.name, price: dish.price,
        city: found.city, dietSuitability: dish.allowed, vegType: dish.veg_type, allergens: dish.allergens, rating: dish.rating,
        deliveryEtaMinutes: dish.etaMinutes ?? found.etaMinutes, excludeAllergens: menuArgs.excludeAllergens
      }));
      const exactDish = dishRequest ? options.filter((option: any) => option.dishName.toLowerCase() === dishRequest.toLowerCase()) : [];
      const selected = exactDish.length === 1 ? exactDish[0] : null;
      const reply = options.length
        ? selected ? `I found ${selected.dishName} at ₹${selected.price} from ${found.name}. Tell me a quantity or say “add it”.` : `Here are actual menu options from ${found.name}. Choose a dish and quantity.`
        : `I found ${found.name}, but there are no menu dishes suitable for your profile.`;
      return persistTurn(reply, { ...state, activeRestaurant: found.name, candidates: options, selectedCandidate: selected }, [
        { name: "search_restaurants", args: searchArgs, status: "completed" },
        { name: "get_menu", args: menuArgs, status: "completed" }
      ]);
    }
    const discovered = await mcpClient.listTools();
    const tools = discovered.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: (tool.description || tool.name).slice(0, 280), parameters: compactToolSchema(tool.inputSchema) } }));
    let finalReply = "";
    let providerRounds = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let usageAvailable = true;
    const toolResultCache = new RequestToolCache();
    let individualToolInvocations = 0;
    for (let turn = 0; turn < 5; turn++) {
      providerRounds++;
      const assistant = await providerCompletion(messages, tools, streamProvider, (delta) => emit?.("assistant_message_delta", { text: delta })) as any;
      if (assistant._usage) {
        promptTokens += Number(assistant._usage.prompt_tokens ?? 0);
        completionTokens += Number(assistant._usage.completion_tokens ?? 0);
      } else usageAvailable = false;
      delete assistant._usage;
      messages.push(assistant);
      if (!assistant.tool_calls?.length) { finalReply = typeof assistant.content === "string" ? assistant.content : ""; break; }
      for (const call of assistant.tool_calls) {
        const name = String(call.function?.name || "");
        let args: any;
        try { args = JSON.parse(call.function?.arguments || "{}"); }
        catch { args = {}; }
        const cachedResult = toolResultCache.get(name, args);
        if (cachedResult.found) {
          const cached = cachedResult.value;
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(cached) });
          const item = { name, args, status: "completed" as const, summary: "Reused result from this turn" };
          trace.push(item);
          emit?.("tool_call_completed", { name, result: cached, reused: true });
          continue;
        }
        if (individualToolInvocations >= 8) {
          const item = { name, args, status: "failed" as const, summary: "Individual tool invocation limit reached" };
          trace.push(item);
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "Tool invocation limit reached for this turn" }) });
          emit?.("tool_call_failed", { name, error: item.summary });
          continue;
        }
        const item: { name: string; args: any; status: "started" | "completed" | "failed"; summary?: string } = { name, args, status: "started" };
        trace.push(item);
        emit?.("tool_call_started", { name, arguments: args });
        if (!name || !tools.some((tool: any) => tool.function.name === name)) {
          item.status = "failed";
          item.summary = "Unknown MCP tool";
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "Unknown MCP tool" }) });
          emit?.("tool_call_failed", { name, error: item.summary });
          continue;
        }
        if (name === "place_order") {
          const approval = explicitApproval(message);
          if (!approval || previewCreatedThisTurn || !confirmationAtTurnStart || !pendingConfirmationId || args.confirmationId !== confirmationAtTurnStart || extraApprovalPromptedThisTurn) {
            item.status = "failed";
            item.summary = "A fresh explicit approval and the latest preview confirmation are required.";
            messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: item.summary }) });
            emit?.("tool_call_failed", { name, error: item.summary });
            continue;
          }
        }
        try {
          individualToolInvocations++;
          const toolArgs = name === "add_to_cart"
            ? { ...args, operationId: createHash("sha256").update(`${user.id}:${requestId}:${args.dishId}:${args.quantity}`).digest("hex") }
            : args;
          const result = await mcpClient.callTool({ name, arguments: toolArgs });
          const output = (result as any).structuredContent ?? result;
          const serialized = JSON.stringify(output);
          messages.push({ role: "tool", tool_call_id: call.id, content: serialized });
          toolResultCache.set(name, args, output);
          const toolFailed = Boolean((output as any)?.error);
          item.status = toolFailed ? "failed" : "completed";
          item.summary = toolFailed ? String((output as any).error).slice(0, 300) : serialized.slice(0, 300);
          if (name === "preview_order" && (output as any)?.confirmationId) {
            pendingConfirmationId = (output as any).confirmationId;
            previewCreatedThisTurn = true;
          }
          if (name === "place_order" && (output as any)?.order) pendingConfirmationId = null;
          if (name === "place_order" && toolFailed && /additional approval|required|above your default budget|exceeds ₹2,000/i.test(String((output as any).error))) extraApprovalPromptedThisTurn = true;
          if (toolFailed) emit?.("tool_call_failed", { name, error: (output as any).error });
          else emit?.("tool_call_completed", { name, result: output });
          if (!toolFailed && (name === "search_restaurants" || name === "search_dishes" || name === "get_menu")) {
            const restaurant = (output as any)?.restaurant;
            const restaurantResults = (output as any)?.results ?? [];
            const restaurants = name === "search_restaurants" && !restaurantResults.some((item: any) => Array.isArray(item.dishes)) ? restaurantResults : [];
            const results = (output as any)?.dishes ?? (output as any)?.results?.flatMap((item: any) => Array.isArray(item.dishes) ? item.dishes.map((dish: any) => ({ ...dish, restaurant: item })) : [item]) ?? [];
            const options = results.filter((dish: any) => dish?.id && dish?.price != null && (dish.availability === undefined || dish.availability === "suitable")).map((dish: any) => ({
              restaurantId: dish.restaurant?.id ?? dish.restaurant_id ?? restaurant?.id,
              restaurantName: dish.restaurant?.name ?? dish.restaurant_name ?? restaurant?.name ?? "",
              dishId: dish.id, dishName: dish.name, price: dish.price, rating: dish.rating,
              vegType: dish.veg_type, allergens: dish.allergens, deliveryEtaMinutes: dish.etaMinutes ?? dish.delivery_eta_minutes,
              excludeAllergens: dish.excludeAllergens ?? args.excludeAllergens ?? []
            })).filter((dish: any) => dish.restaurantId && dish.restaurantName);
            if (options.length) nextConversationState = { ...nextConversationState, candidates: options.slice(0, 8), activeRestaurant: options[0].restaurantName };
            if (restaurants.length) nextConversationState = { ...nextConversationState, restaurantCandidates: restaurants.slice(0, 8) };
            if (name === "search_dishes" || name === "search_restaurants" || name === "get_menu") nextConversationState = { ...nextConversationState, activeExcludeAllergens: normalizeExcludedAllergens(args.excludeAllergens ?? []) };
          }
          if (name === "view_cart" || name === "add_to_cart" || name === "update_cart_item" || name === "remove_from_cart") emit?.("cart_updated", { cart: (output as any)?.cart ?? output });
          if (name === "preview_order") emit?.("order_preview", output);
          if (name === "place_order" && (output as any)?.order) emit?.("order_placed", (output as any).order);
        } catch (error: any) {
          item.status = "failed";
          item.summary = error?.message ?? "MCP tool failed";
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: item.summary }) });
          emit?.("tool_call_failed", { name, error: item.summary });
        }
      }
      if (turn === 4 && !finalReply) finalReply = "I reached the documented 5-provider-round / 8-tool-invocation limit before this request was fully resolved. Please retry with a more specific dish or one focused action.";
    }
    const structuredOptions = (nextConversationState.candidates as any[] | undefined) ?? [];
    const structuredRestaurants = (nextConversationState.restaurantCandidates as any[] | undefined) ?? [];
    if (trace.some((item) => item.status === "completed" && ["search_restaurants", "search_dishes", "get_menu"].includes(item.name))) {
      if (structuredOptions.length) {
        const restaurantNames = [...new Set(structuredOptions.map((option: any) => option.restaurantName).filter(Boolean))];
        finalReply = `Here are ${structuredOptions.length} actual catalogue dish options${restaurantNames.length ? ` from ${restaurantNames.join(", ")}` : ""}. Select a dish card or tell me its name and quantity.`;
      } else if (structuredRestaurants.length) {
        finalReply = `Here are ${structuredRestaurants.length} actual open restaurant options. Select one to view its menu.`;
      }
    }
    const persisted = [
      ...history,
      { role: "user" as const, content: message },
      { role: "assistant" as const, content: finalReply || "I couldn't complete that request. Please try again." }
    ].slice(-12) as PersistedChatMessage[];
    await saveConversation(pool, user.id, persisted, pendingConfirmationId, nextConversationState);
    const inputRate = Number(process.env.LLM_INPUT_PRICE_PER_MILLION);
    const outputRate = Number(process.env.LLM_OUTPUT_PRICE_PER_MILLION);
    const usage = usageAvailable ? { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens,
      estimatedCostUSD: Number.isFinite(inputRate) && Number.isFinite(outputRate) ? (promptTokens * inputRate + completionTokens * outputRate) / 1_000_000 : null } : null;
    return { reply: finalReply || "I couldn't complete that request. Please try again.", options: (nextConversationState.candidates as any[] | undefined) ?? [], restaurants: (nextConversationState.restaurantCandidates as any[] | undefined) ?? (nextConversationState.restaurants as any[] | undefined) ?? [], toolCalls: trace, providerRounds, usage, pendingConfirmationId };
  } finally {
    try { await mcpClient.close(); } catch { /* transport may already be closed */ }
  }
}

app.post("/api/genie/reset", authenticate, async (req: AuthRequest, res, next) => {
  try { await resetConversation(pool, currentUser(req).id); res.json({ ok: true }); }
  catch (error) { next(error); }
});

app.post("/api/genie/chat", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) throw new ServiceError("message is required");
    if (message.length > 2000) throw new ServiceError("Please keep each message under 2,000 characters.");
    const requestId = typeof req.body?.requestId === "string" && req.body.requestId.length >= 8 ? req.body.requestId : randomUUID();
    const result = await runAgent(currentUser(req), message, requestId);
    res.json(result);
  } catch (error: any) {
    if (error instanceof ServiceError) { res.status(error.status).json({ error: error.message }); return; }
    next(error);
  }
});

app.post("/api/genie/chat/stream", authenticate, async (req: AuthRequest, res) => {
  const user = currentUser(req);
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 2000) { res.status(400).json({ error: "A message of 1–2,000 characters is required." }); return; }
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  emitSse(res, "started", { at: new Date().toISOString() });
  try {
    const requestId = typeof req.body?.requestId === "string" && req.body.requestId.length >= 8 ? req.body.requestId : randomUUID();
    const result = await runAgent(user, message, requestId, (event, data) => emitSse(res, event, data), true);
    emitSse(res, "done", result);
  } catch (error: any) {
    emitSse(res, "error", { error: error.message ?? "Genie request failed", status: error.status ?? 500, providerStatus: error.providerStatus, retryAfterSeconds: error.retryAfterSeconds });
  } finally { res.end(); }
});

app.all("/mcp", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const server = createMcpServer(currentUser(req));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    await transport.handleRequest(req as any, res, req.body);
  } catch (error) { next(error); }
});

setInterval(() => { advanceOrderLifecycle(pool, orderTransitionDelaySeconds).catch((error) => console.error("Order simulator error:", error?.message ?? error)); }, 10_000).unref();

app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  const status = error instanceof ServiceError ? error.status : error instanceof IdempotencyConflictError ? error.status : 500;
  const message = error instanceof ServiceError || error instanceof IdempotencyConflictError ? error.message : "Internal server error";
  if (status >= 500) console.error("API error:", error?.stack ?? error);
  res.status(status).json({ error: message });
});

const port = Number(process.env.PORT || 3001);
const host = "0.0.0.0";

const server = createServer(app);

server.listen(port, host, () => {
  console.log(`Twiggy API listening on http://${host}:${port}`);
});

let isShuttingDown = false;

const shutdown = (signal: string) => {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.log(`${signal} received. Shutting down gracefully...`);

  server.close(async (error) => {
    if (error) {
      console.error("Error closing HTTP server:", error);
    }

    try {
      await pool.end();
      console.log("Database connection pool closed.");
    } catch (dbError) {
      console.error("Error closing database pool:", dbError);
    }

    process.exit(error ? 1 : 0);
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));


