import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Pool, PoolClient } from "pg";
import type { Profile } from "./store.js";

export type DbUser = {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  profile: Profile;
  token: string;
};
export type CartLine = { dishId: string; quantity: number; excludeAllergens: string[] };
export type ChatMessage = { role: "user" | "assistant" | "tool"; content: string | null; tool_call_id?: string; tool_calls?: any[]; name?: string };

export class IdempotencyConflictError extends Error {
  readonly status = 409;
  constructor() { super("Idempotency key was already used for a different cart operation."); }
}

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => `tw_${randomBytes(32).toString("hex")}`;
const safeProfile = (row: any): Profile => ({
  diet: row.diet,
  allergens: Array.isArray(row.allergens) ? row.allergens : [],
  city: row.city,
  budget: row.budget == null ? undefined : Number(row.budget),
  address: row.address ?? undefined
});

async function insertSession(client: PoolClient, userId: string, token: string) {
  await client.query(
    `INSERT INTO user_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')`,
    [tokenHash(token), userId]
  );
}

export async function createEvalUser(pool: Pool, profile: Profile): Promise<DbUser> {
  const id = randomUUID();
  const token = newToken();
  const email = `eval-${randomUUID()}@twiggy.local`;
  const passwordHash = await bcrypt.hash(randomBytes(24).toString("hex"), 12);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO users(id,name,email,password_hash,token_hash,token_expires_at)
       VALUES($1,$2,$3,$4,$5,now()+interval '24 hours')`,
      [id, "Eval User", email, passwordHash, tokenHash(token)]
    );
    await client.query(
      `INSERT INTO profiles(user_id,diet,allergens,city,budget,address) VALUES($1,$2,$3::jsonb,$4,$5,$6)`,
      [id, profile.diet, JSON.stringify(profile.allergens ?? []), profile.city, profile.budget ?? null, profile.address ?? null]
    );
    await client.query("INSERT INTO carts(user_id) VALUES($1)", [id]);
    await insertSession(client, id, token);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return { id, name: "Eval User", email, passwordHash, profile, token };
}

export async function createAccount(pool: Pool, input: { name: string; email: string; password: string; profile: Profile }) {
  const id = randomUUID();
  const token = newToken();
  const passwordHash = await bcrypt.hash(input.password, 12);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO users(id,name,email,password_hash,token_hash,token_expires_at)
       VALUES($1,$2,$3,$4,$5,now()+interval '24 hours')`,
      [id, input.name.trim(), input.email.toLowerCase().trim(), passwordHash, tokenHash(token)]
    );
    await client.query(
      `INSERT INTO profiles(user_id,diet,allergens,city,budget,address) VALUES($1,$2,$3::jsonb,$4,$5,$6)`,
      [id, input.profile.diet, JSON.stringify(input.profile.allergens ?? []), input.profile.city, input.profile.budget ?? null, input.profile.address ?? null]
    );
    await client.query("INSERT INTO carts(user_id) VALUES($1)", [id]);
    await insertSession(client, id, token);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return { id, name: input.name.trim(), email: input.email.toLowerCase().trim(), passwordHash, profile: input.profile, token };
}

export async function loginAccount(pool: Pool, email: string, password: string) {
  const result = await pool.query(
    `SELECT u.id,u.name,u.email,u.password_hash,p.diet,p.allergens,p.city,p.budget,p.address
     FROM users u JOIN profiles p ON p.user_id=u.id WHERE lower(u.email)=lower($1) LIMIT 1`, [email.trim()]
  );
  if (!result.rowCount || !(await bcrypt.compare(password, result.rows[0].password_hash))) return undefined;
  const row = result.rows[0];
  const token = newToken();
  await pool.query("INSERT INTO user_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')", [tokenHash(token), row.id]);
  return { id: row.id, name: row.name, email: row.email, passwordHash: row.password_hash, profile: safeProfile(row), token } satisfies DbUser;
}

export async function findUserByToken(pool: Pool, token: string): Promise<DbUser | undefined> {
  const result = await pool.query(
    `SELECT u.id,u.name,u.email,u.password_hash,p.diet,p.allergens,p.city,p.budget,p.address
     FROM user_sessions s JOIN users u ON u.id=s.user_id JOIN profiles p ON p.user_id=u.id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() LIMIT 1`, [tokenHash(token)]
  );
  if (!result.rowCount) return undefined;
  const row = result.rows[0];
  return { id: row.id, name: row.name, email: row.email, passwordHash: row.password_hash, profile: safeProfile(row), token };
}

export async function revokeSession(pool: Pool, token: string) {
  await pool.query("UPDATE user_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL", [tokenHash(token)]);
}

export async function updateUserProfile(pool: Pool, userId: string, profile: Profile) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE profiles SET diet=$2,allergens=$3::jsonb,city=$4,budget=$5,address=$6 WHERE user_id=$1`,
      [userId, profile.diet, JSON.stringify(profile.allergens ?? []), profile.city, profile.budget ?? null, profile.address ?? null]
    );
    await invalidateConfirmations(client, userId);
    const result = await client.query("SELECT diet,allergens,city,budget,address FROM profiles WHERE user_id=$1", [userId]);
    await client.query("COMMIT");
    return result.rowCount ? safeProfile(result.rows[0]) : undefined;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export async function getCartItems(pool: Pool, userId: string): Promise<CartLine[]> {
  const result = await pool.query("SELECT dish_id,quantity,excluded_allergens FROM cart_items WHERE user_id=$1 ORDER BY dish_id", [userId]);
  return result.rows.map((row) => ({ dishId: row.dish_id, quantity: Number(row.quantity), excludeAllergens: Array.isArray(row.excluded_allergens) ? row.excluded_allergens : [] }));
}

async function invalidateConfirmations(client: PoolClient, userId: string) {
  await client.query("UPDATE order_confirmations SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
}

export async function addCartItem(pool: Pool, userId: string, dishId: string, quantity: number, operationId: string, excludeAllergens: string[] = []) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const normalizedExclusions = [...new Set(excludeAllergens)].sort();
    const requestHash = createHash("sha256").update(JSON.stringify({ dishId, quantity, excludeAllergens: normalizedExclusions })).digest("hex");
    const operation = await client.query(
      `INSERT INTO cart_operations(user_id,operation_id,request_hash) VALUES($1,$2,$3)
       ON CONFLICT(user_id,operation_id) DO NOTHING RETURNING operation_id`, [userId, operationId, requestHash]
    );
    if (!operation.rowCount) {
      const prior = await client.query("SELECT request_hash FROM cart_operations WHERE user_id=$1 AND operation_id=$2 FOR UPDATE", [userId, operationId]);
      if (!prior.rowCount || prior.rows[0].request_hash !== requestHash) throw new IdempotencyConflictError();
      await client.query("COMMIT");
      return getCartItems(pool, userId);
    }
    await client.query("INSERT INTO carts(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING", [userId]);
    await client.query(
      `INSERT INTO cart_items(user_id,dish_id,quantity,excluded_allergens) VALUES($1,$2,$3,$4::jsonb)
       ON CONFLICT(user_id,dish_id) DO UPDATE SET quantity=cart_items.quantity+EXCLUDED.quantity,
         excluded_allergens=cart_items.excluded_allergens || EXCLUDED.excluded_allergens`,
      [userId, dishId, quantity, JSON.stringify(normalizedExclusions)]
    );
    await client.query("UPDATE carts SET updated_at=now() WHERE user_id=$1", [userId]);
    await invalidateConfirmations(client, userId);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  return getCartItems(pool, userId);
}

export async function setCartQuantity(pool: Pool, userId: string, dishId: string, quantity: number) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (quantity <= 0) await client.query("DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2", [userId, dishId]);
    else await client.query("INSERT INTO cart_items(user_id,dish_id,quantity) VALUES($1,$2,$3) ON CONFLICT(user_id,dish_id) DO UPDATE SET quantity=EXCLUDED.quantity", [userId, dishId, quantity]);
    await client.query("UPDATE carts SET updated_at=now() WHERE user_id=$1", [userId]);
    await invalidateConfirmations(client, userId);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  return getCartItems(pool, userId);
}

export async function removeCartItem(pool: Pool, userId: string, dishId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2", [userId, dishId]);
    await client.query("UPDATE carts SET updated_at=now() WHERE user_id=$1", [userId]);
    await invalidateConfirmations(client, userId);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  return getCartItems(pool, userId);
}

export async function clearCart(pool: Pool, userId: string, client?: PoolClient) {
  if (client) {
    await client.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
    await client.query("UPDATE carts SET updated_at=now() WHERE user_id=$1", [userId]);
  } else {
    await pool.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
  }
}

export async function saveConversation(pool: Pool, userId: string, history: ChatMessage[], pendingConfirmationId: string | null, state: unknown = {}) {
  await pool.query(
    `INSERT INTO user_conversations(user_id,history,pending_confirmation_id,state,updated_at)
     VALUES($1,$2::jsonb,$3,$4::jsonb,now()) ON CONFLICT(user_id) DO UPDATE SET history=EXCLUDED.history,
     pending_confirmation_id=EXCLUDED.pending_confirmation_id,state=EXCLUDED.state,updated_at=now()`,
    [userId, JSON.stringify(history.slice(-20)), pendingConfirmationId, JSON.stringify(state)]
  );
}

export async function loadConversation(pool: Pool, userId: string) {
  const result = await pool.query("SELECT history,pending_confirmation_id,state FROM user_conversations WHERE user_id=$1", [userId]);
  if (!result.rowCount) return { history: [] as ChatMessage[], pendingConfirmationId: null as string | null, state: {} as Record<string, unknown> };
  const row = result.rows[0];
  return { history: (row.history ?? []) as ChatMessage[], pendingConfirmationId: row.pending_confirmation_id as string | null, state: (row.state ?? {}) as Record<string, unknown> };
}

export async function saveSearchExclusions(pool: Pool, userId: string, exclusions: string[]) {
  await pool.query(
    `INSERT INTO user_conversations(user_id,history,pending_confirmation_id,state,updated_at)
     VALUES($1,'[]'::jsonb,NULL,jsonb_build_object('activeExcludeAllergens',$2::jsonb),now())
     ON CONFLICT(user_id) DO UPDATE SET state=jsonb_set(COALESCE(user_conversations.state,'{}'::jsonb),'{activeExcludeAllergens}',$2::jsonb,true),updated_at=now()`,
    [userId, JSON.stringify(exclusions)]
  );
}

export async function loadSearchExclusions(pool: Pool, userId: string) {
  const result = await pool.query("SELECT state->'activeExcludeAllergens' AS exclusions FROM user_conversations WHERE user_id=$1", [userId]);
  const exclusions = result.rows[0]?.exclusions;
  return Array.isArray(exclusions) ? exclusions.filter((value): value is string => typeof value === "string") : [];
}

export async function createConfirmation(pool: Pool, userId: string, snapshot: Array<{ dishId: string; quantity: number; pricePaise: number; excludeAllergens?: string[] }>, cartHash: string) {
  const id = `CONF-${randomUUID().replace(/-/g, "").slice(0, 24).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT user_id FROM carts WHERE user_id=$1 FOR UPDATE", [userId]);
    // Only the latest preview remains usable, even when the cart contents are unchanged.
    await client.query("UPDATE order_confirmations SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
    await client.query(
      `INSERT INTO order_confirmations(id,user_id,cart_hash,cart_snapshot,expires_at,high_value_confirmed,budget_override_confirmed)
       VALUES($1,$2,$3,$4::jsonb,$5,false,false)`,
      [id, userId, cartHash, JSON.stringify(snapshot), expiresAt]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return { id, expiresAt: expiresAt.getTime() };
}

export async function getOrderForUser(pool: Pool, userId: string, orderId: string) {
  const order = await pool.query(
    `SELECT o.id,o.user_id,o.restaurant_id,o.total_paise,o.status,o.next_transition_at,o.created_at,o.estimated_delivery_at,r.name AS restaurant_name
     FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.id=$1 AND o.user_id=$2`, [orderId, userId]
  );
  if (!order.rowCount) return undefined;
  const items = await pool.query(
    `SELECT oi.dish_id,oi.quantity,oi.price_paise,oi.excluded_allergens,d.name FROM order_items oi JOIN dishes d ON d.id=oi.dish_id WHERE oi.order_id=$1 ORDER BY d.name`, [orderId]
  );
  const row = order.rows[0];
  return {
    id: row.id, userId: row.user_id, restaurantId: row.restaurant_id, restaurantName: row.restaurant_name,
    total: Number(row.total_paise) / 100, status: row.status, createdAt: new Date(row.created_at).toISOString(),
    nextTransitionAt: row.next_transition_at ? new Date(row.next_transition_at).toISOString() : null,
    estimatedDeliveryAt: row.estimated_delivery_at ? new Date(row.estimated_delivery_at).toISOString() : null,
    items: items.rows.map((item) => ({ dishId: item.dish_id, name: item.name, quantity: Number(item.quantity), unitPrice: Number(item.price_paise) / 100, excludeAllergens: Array.isArray(item.excluded_allergens) ? item.excluded_allergens : [] }))
  };
}

export async function listOrdersForUser(pool: Pool, userId: string) {
  const result = await pool.query("SELECT id FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20", [userId]);
  const orders = [];
  for (const row of result.rows) {
    const order = await getOrderForUser(pool, userId, row.id);
    if (order) orders.push(order);
  }
  return orders;
}

export async function cancelOrderForUser(pool: Pool, userId: string, orderId: string) {
  const result = await pool.query(
    `UPDATE orders SET status='CANCELLED',next_transition_at=NULL,cancelled_at=now()
     WHERE id=$1 AND user_id=$2 AND status IN ('PLACED','ACCEPTED') RETURNING id`, [orderId, userId]
  );
  return result.rowCount ? getOrderForUser(pool, userId, orderId) : undefined;
}

export async function advanceOrderLifecycle(
  pool: Pool,
  transitionDelaySeconds = 45
) {
  if (
    !Number.isFinite(transitionDelaySeconds) ||
    transitionDelaySeconds < 1
  ) {
    throw new Error("transitionDelaySeconds must be a positive number.");
  }

  await pool.query(
    `UPDATE orders SET
       status = CASE status
         WHEN 'PLACED' THEN 'ACCEPTED'
         WHEN 'ACCEPTED' THEN 'PREPARING'
         WHEN 'PREPARING' THEN 'OUT_FOR_DELIVERY'
         WHEN 'OUT_FOR_DELIVERY' THEN 'DELIVERED'
         ELSE status
       END,
       next_transition_at = CASE status
         WHEN 'OUT_FOR_DELIVERY' THEN NULL
         ELSE now() + ($1::double precision * interval '1 second')
       END
     WHERE next_transition_at IS NOT NULL
       AND next_transition_at <= now()
       AND status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`,
    [transitionDelaySeconds]
  );
}

export async function resetConversation(pool: Pool, userId: string) {
  await pool.query(
    `INSERT INTO user_conversations(user_id,history,pending_confirmation_id,state) VALUES($1,'[]'::jsonb,NULL,'{}'::jsonb)
     ON CONFLICT(user_id) DO UPDATE SET history='[]'::jsonb,pending_confirmation_id=NULL,
       state=jsonb_build_object('activeExcludeAllergens',COALESCE(user_conversations.state->'activeExcludeAllergens','[]'::jsonb)),updated_at=now()`, [userId]
  );
  await pool.query("UPDATE order_confirmations SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
}
