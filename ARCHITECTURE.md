# Twiggy Genie — Architecture

## System overview

```mermaid
flowchart TB
  subgraph Clients
    Web[React + Vite Genie]
    External[Claude / Cursor / MCP Inspector]
  end
  subgraph API[Express TypeScript API]
    Chat[Genie orchestration]
    Mcp[MCP Streamable HTTP server /mcp]
    Commerce[Commerce services]
    Auth[Bearer session authentication]
  end
  subgraph Storage
    PG[(Neon PostgreSQL)]
    Catalog[Bundled 120 restaurant / 3,000 dish dataset]
  end
  LLM[OpenAI-compatible LLM provider]
  Web -->|REST + SSE| Chat
  Chat -->|official MCP SDK client| Mcp
  External -->|Streamable HTTP + bearer| Mcp
  Chat --> LLM
  Mcp --> Auth
  Auth --> PG
  Mcp --> Commerce
  Commerce --> PG
  Commerce --> Catalog
```

The web agent and external MCP clients use the same MCP server and tool implementations. The web agent uses the official MCP SDK client over Streamable HTTP; it does not call a duplicate Express tool bridge.

## Main request flows

### Web Genie conversation

1. The browser sends a bearer-authenticated request to `POST /api/genie/chat/stream`.
2. Express authenticates the session against `user_sessions` and loads the current profile.
3. The agent loads persisted conversation history from `user_conversations`.
4. The agent connects to `/mcp` with the same user's bearer token using the official MCP SDK client.
5. MCP tool schemas are discovered and compacted into the configured LLM provider's function schema format.
6. The provider returns assistant text and/or function calls.
7. Function calls are executed through MCP `callTool`, not direct REST commerce calls.
8. Tool results are bounded before being added to the model context; actual tool events and text deltas are streamed to the browser over SSE.
9. Conversation history and pending preview confirmation are stored in PostgreSQL.

### External MCP client

1. The client connects to `/mcp` using Streamable HTTP and `Authorization: Bearer <token>`.
2. Express validates the session and resolves the authenticated user.
3. A request-scoped MCP server registers the required tools for that user.
4. Tool callbacks call the same commerce services used by Genie and operate on that user's database records.

### Order confirmation

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie
  participant M as MCP Server
  participant DB as PostgreSQL
  U->>G: Ask for food
  G->>M: search_restaurants / get_menu
  G->>M: add_to_cart
  G->>M: view_cart
  G->>M: preview_order
  M->>DB: Store user + cart hash + expiry
  DB-->>M: Confirmation ID
  M-->>G: Order preview + confirmation ID
  G-->>U: Show items, total and ask for approval
  U->>G: Explicit yes
  G->>M: place_order(confirmationId)
  alt Budget/high-value approval is required
    M->>DB: Persist additional-approval prompt timestamp
    M-->>G: Reject first attempt; explain extra approval
    G-->>U: Ask for a separate additional confirmation
    U->>G: Explicit second yes
    G->>M: place_order(confirmationId, approval flags)
  end
  M->>DB: Lock cart + confirmation; revalidate; insert order; consume ID
  DB-->>M: Persisted order
  M-->>G: Order result
  G-->>U: Order confirmation
```

A confirmation is bound to a single user and sorted cart snapshot including current integer-paise prices. It expires after ten minutes and can be consumed once. Only the latest preview remains valid. Add/remove/quantity/profile updates invalidate outstanding confirmations. Genie cannot call place_order in the same turn that created the preview. If budget or high-value approval is needed, the backend persists the prompt timestamp and requires a later tool call, preventing an immediate retry in the same turn. Order placement runs transactionally and checks current prices, cart contents, profile constraints and restaurant availability.

Candidate selections are stored as catalogue records in the user's PostgreSQL conversation state, in the exact order shown. Numbered, ID, price and name selections resolve against that stored list. A uniquely named dish request may set a selected candidate; later quantity and add commands use its stable dish ID. Ambiguous add requests persist their requested name, price and quantity and block order preview until the user selects a matching result. Restaurant-name searches with multiple similar matches ask the user to choose before fetching a menu. Restaurant and cuisine browsing, cart view, quantity changes, exact dish additions, preview and confirmation use MCP directly without a Groq request. Model calls are serialized per API process; provider 429/reset headers establish a cooldown so queued and later requests do not keep contacting the provider during that window.

The `profiles.budget` value is the authoritative persistent default budget. Budget change requests update that profile value through the backend; catalogue search and order preview read the same stored value, while cart totals come from current database prices and quantities.

`add_to_cart` requires an operation ID. Genie derives a stable key from the authenticated user, client request ID and exact dish/quantity. The database records a request hash under a unique user/key constraint; replay returns the current cart without adding quantity again, and reusing a key for different arguments is rejected. External MCP clients should provide a unique operation ID per intended addition and reuse that ID for retries.

## Data model

```mermaid
erDiagram
  USERS ||--|| PROFILES : has
  USERS ||--o{ USER_SESSIONS : authenticates
  USERS ||--|| CARTS : owns
  CARTS ||--o{ CART_ITEMS : contains
  RESTAURANTS ||--o{ DISHES : offers
  DISHES ||--o{ CART_ITEMS : referenced_by
  USERS ||--o{ ORDER_CONFIRMATIONS : previews
  USERS ||--o{ ORDERS : places
  RESTAURANTS ||--o{ ORDERS : receives
  ORDERS ||--o{ ORDER_ITEMS : contains
  DISHES ||--o{ ORDER_ITEMS : snapshots
  USERS ||--|| USER_CONVERSATIONS : stores
```

Key tables:

- `users`: account identity and bcrypt password hash.
- `profiles`: diet, allergen list, city, default budget and address.
- `user_sessions`: SHA-256 token hash, expiry and revocation timestamp.
- `restaurants`, `dishes`: normalized catalogue columns plus source JSON.
- `carts`, `cart_items`: one persistent cart per user.
- `order_confirmations`: user-bound confirmation, cart hash/snapshot, expiry, used timestamp, approval flags and separate-approval prompt timestamps.
- `orders`, `order_items`: durable order lifecycle and immutable price-at-order item rows.
- `user_conversations`: bounded agent history, structured candidate/pending-action state and pending confirmation reference.
- `cart_operations`: durable `(user_id, operation_id)` uniqueness and request hash for additive cart mutations.

## Dataset

The supplied JSON dataset is loaded as typed application catalogue data and imported into PostgreSQL by `apps/api/src/seed.ts`. The import uses upserts. The source includes 120 restaurants, 3,000 dishes and 40 sample intents. Restaurant descriptions are untrusted and are intentionally omitted from model-facing MCP responses because some contain prompt-injection text.

## Guardrail enforcement

- Diet and allergens are validated before add/update cart and again during order placement.
- Allergen strings are normalized for common spelling variants.
- Jain means `veg_type=veg` and `jain_friendly=true`.
- Closed restaurants are excluded from search and revalidated when adding and placing.
- The current price from the seeded database is compared with the preview snapshot.
- The user default budget and the ₹2,000 high-value threshold require separate, backend-recorded additional approval stages before order placement.
- The model cannot select another user because user identity comes from the bearer session, never a tool argument.
- Tool results are bounded and restaurant description text is not passed to the LLM.

## Delivery ETA

The dataset has restaurant latitude/longitude, but the profile has no validated delivery coordinates or geocoding service. Twiggy currently uses a centroid for the selected city as the delivery point and Haversine distance plus a configurable speed assumption in `travelMinutes`. Restaurant search uses the minimum preparation time among qualifying dishes; cart/order estimates use the maximum preparation time among selected dishes. It is a deterministic approximation, not live directions.

## Order lifecycle

New records are `PLACED` and receive `next_transition_at`. A background worker updates due records in PostgreSQL through `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED`. The next transition timestamp is durable, so pending transitions resume after a process restart. Cancellation is allowed only at `PLACED` and `ACCEPTED`.

## Streaming

`POST /api/genie/chat/stream` returns SSE events for assistant text deltas, tool start/completion/failure, cart updates, preview and order placement. The current order tracking UI polls order records; live tracking push is a future improvement.

## Security boundaries

- Passwords are bcrypt-hashed.
- Random session tokens are stored only as SHA-256 hashes and expire after 24 hours.
- Every user-private query includes the authenticated `user_id`.
- MCP bearer tokens remain on the server-side MCP transport; they are never sent to the LLM or browser.
- Confirmation IDs are random, expiring, user-bound, cart-bound and single-use.
- Environment secrets are server-side and excluded from source control.

## Trade-offs and remaining external verification

- PostgreSQL is required at runtime; the server does not silently fall back to in-memory commerce storage.
- Catalogue discovery uses the bundled typed dataset while commerce records/foreign keys and orders are persisted in PostgreSQL.
- ETA is city-centroid-based because delivery coordinates are not available.
- Live provider behavior depends on a working compatible API key and quota. The live evaluator executes the full agent/MCP path, but its result must be run by the owner with credentials.
- The project has not been deployed from this source-modification environment. Production DNS, HTTPS and external MCP-client access must be verified after deployment.
