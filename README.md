# Twiggy Genie

Twiggy Genie is an AI-assisted food ordering application built around a shared commerce backend and an authenticated Model Context Protocol (MCP) server. A user can chat with Genie in the web app or connect an external MCP client to the same food-ordering tools.

## What's included

- Responsive landing page, sign-up/sign-in and profile setup.
- Genie chat workspace with streamed assistant text, visible MCP tool activity and a live cart.
- Dataset-backed restaurant and dish catalogue (120 restaurants, 3,000 dishes).
- Express/TypeScript commerce API and a Streamable HTTP MCP endpoint at `/mcp`.
- Eight required MCP tools plus cart-editing helper tools.
- Neon/PostgreSQL persistence for accounts, sessions, carts, confirmations, conversation history and orders.
- Backend-enforced diet, allergen, restaurant availability, price and confirmation checks.
- Database-backed order lifecycle simulator.
- Live-agent evaluation runner for the supplied sample intents.

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for request flows, database model, safety boundaries and implementation decisions.

## Requirements

- Node.js 20 or newer (Node 22 LTS recommended).
- npm.
- A PostgreSQL database. Neon is supported and is the intended hosted database.
- A provider API key for an OpenAI-compatible Chat Completions endpoint. The example configuration targets Groq.

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in `DATABASE_URL` and (for Genie) `LLM_API_KEY`.

   PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Apply database migrations:

   ```bash
   npm run db:migrate
   ```

4. Import the supplied catalogue:

   ```bash
   npm run db:seed
   ```

5. Start the API and web app:

   ```bash
   npm run dev
   ```

The web app is available at `http://localhost:5173`; the API is at `http://localhost:3001`; the MCP endpoint is `http://localhost:3001/mcp`.

> The ZIP distributed with this source intentionally does not include `.env`, `node_modules`, compiled output or Git metadata. Run `npm install` on your machine so native dependencies are installed for your operating system.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Express port (default `3001`). |
| `VITE_API_BASE_URL` | Optional frontend API base URL. Defaults to `/api` for the Vite proxy; set to `https://your-api-host/api` when frontend and API are deployed separately. |
| `TWIGGY_API_URL` | Public/base URL used by the server-side Genie MCP client. Locally `http://localhost:3001`. |
| `CORS_ORIGIN` | Comma-separated allowed browser origins. |
| `DATABASE_URL` | Pooled PostgreSQL/Neon connection URI used by normal API requests. Required; the API refuses to start without it. |
| `DATABASE_URL_UNPOOLED` | Direct/unpooled PostgreSQL/Neon URI used by migrations and catalogue seeding. Required by `db:migrate` and `db:seed`. |
| `DATABASE_SSL` | Set `true` for Neon/TLS connections. |
| `DATABASE_POOL_MAX` | PostgreSQL pool maximum (default `8`). |
| `DELIVERY_SPEED_KMH` | Configurable travel-speed assumption for ETA (default `30`). |
| `ORDER_TRANSITION_DELAY_SECONDS` | Delay between persisted order status transitions (default `45`, minimum `1`). |
| `EVAL_LIMIT` | Number of live sample intents to run (default `25`, maximum `40`). |
| `EVAL_DELAY_MS` | Delay between evaluation scenarios (default `8000` ms). |
| `LLM_API_KEY` | Server-side key for the configured model provider. |
| `LLM_BASE_URL` | OpenAI-compatible API base URL (default `https://api.groq.com/openai/v1`). |
| `LLM_MODEL` | Provider model identifier. |
| `LLM_MAX_INPUT_TOKENS` | Prompt input token budget (default `5500`; application minimum `3000`). |
| `LLM_INPUT_PRICE_PER_MILLION` | Optional provider input-token price in USD per million tokens. |
| `LLM_OUTPUT_PRICE_PER_MILLION` | Optional provider output-token price in USD per million tokens. |

Run `npm run env:check` from the repository root to check required credentials, PostgreSQL URL formats, and Neon pooled/direct hostname roles. The command reports variable names and validation status only; it never prints configured values. Production must provide the database URLs and all three `LLM_*` provider settings. Missing provider credentials return a clear service error; Twiggy does not switch to a mock provider.

### Live acceptance commands

- `npm run test:live:auth` creates fresh Neon-backed users and checks evaluation profiles, valid/invalid tokens, profile edits, per-user cart isolation, and session revocation.
- `npm run test:live:mcp` uses the official MCP SDK, exercises the catalogue/cart/order tools, waits for one persisted lifecycle transition, and cancels its test order. It requires a running API and a working Neon connection.
- `npm run test:live:assignment` runs the exact eight-turn Genie order scenario. It uses the configured Groq provider and can create an order if the scenario reaches explicit confirmation.
- `npm run eval` runs up to `EVAL_LIMIT` live Genie scenarios and writes `evals/results/latest.json` and `latest.md`. A provider HTTP 429 marks the remaining scenarios blocked and stops further provider calls.

Acceptance checks run on 2026-12-26: 22 unit tests passed; API and frontend production builds passed; Neon migrations completed; seeding reported 120 restaurants and 3,000 dishes; authentication smoke checks passed; and the official MCP SDK check found all eight required tools, created a ₹613 order from `D2101` and `D2106`, observed `PLACED` → `ACCEPTED` with `ORDER_TRANSITION_DELAY_SECONDS=2`, then cancelled it. The 25-case Genie evaluation executed one scenario (failed its expected outcome) and marked 24 blocked after Groq HTTP 429. The exact eight-turn Genie acceptance flow was blocked at its first turn by the same provider rate limit. No deployment was performed.

Do not commit `.env` or put provider/database credentials in frontend environment variables. For Neon, use the pooled connection string from the Neon dashboard for `DATABASE_URL` and the direct connection string for `DATABASE_URL_UNPOOLED`. Both must be valid PostgreSQL URIs; branch IDs and host IP addresses are not substitutes for them.

## Database and catalogue

Migrations are in `apps/api/migrations`. They create the relational commerce schema and durable session/conversation tables. `npm run db:migrate` is safe to rerun: applied migration names are tracked in `schema_migrations`.

The seed script imports the supplied JSON catalogue into `restaurants` and `dishes`. It uses upserts so rerunning the script refreshes the dataset without duplicating records. The runtime search/menu layer reads the bundled, typed dataset; the database copy is used by commerce foreign keys and order snapshots. Re-run the seed command after changing dataset files.

The dataset is in `dataset/twiggy_genie_v1/`:

- `restaurants.json` / `restaurants.csv`
- `dishes.json` / `dishes.csv`
- `intents.json`
- `README.md`

## Authentication

### Create an evaluation user

The required evaluation contract is implemented:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{"token":"tw_..."}
```

The endpoint creates a fresh database user/profile/cart and a 24-hour bearer session. Use the token with `Authorization: Bearer <token>`.

Normal accounts use:

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/profile`
- `PUT /api/profile`

Passwords are bcrypt-hashed. Session tokens are stored as SHA-256 hashes and expire after 24 hours. User-specific cart/order/conversation reads are always scoped to the authenticated user.

## REST endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Database and catalogue health. |
| `POST` | `/api/eval/token` | Create a fresh evaluation user and return a token. |
| `POST` | `/api/auth/signup` | Register a user. |
| `POST` | `/api/auth/login` | Sign in. |
| `POST` | `/api/auth/logout` | Revoke the current bearer session. |
| `GET/PUT` | `/api/profile` | Read/update user preferences. |
| `GET` | `/api/restaurants` | Search/filter restaurants, including ETA. |
| `GET` | `/api/restaurants/:id/menu` | Read a restaurant menu. |
| `GET/POST` | `/api/cart`, `/api/cart/items` | Read/add cart items. |
| `PATCH/DELETE` | `/api/cart/items/:dishId` | Set quantity or remove an item. |
| `POST` | `/api/orders/preview` | Validate cart and create a confirmation. |
| `POST` | `/api/orders` | Place order using a confirmation ID. |
| `GET` | `/api/orders` | List the user's orders. |
| `GET` | `/api/orders/:id` | Track an order. |
| `POST` | `/api/orders/:id/cancel` | Cancel an eligible order. |
| `POST` | `/api/genie/chat` | Non-streaming agent response (evaluation/integration use). |
| `POST` | `/api/genie/chat/stream` | SSE agent response and tool activity. |
| `POST` | `/api/genie/reset` | Clear the current conversation and pending confirmation. |
| `POST/GET/DELETE` | `/mcp` | Authenticated Streamable HTTP MCP transport. |

## MCP tools

Required tools:

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

The server also exposes `update_cart_item` and `remove_from_cart` to support natural-language edits. `add_to_cart` requires an `operationId`; clients must reuse the same value when retrying the same addition. PostgreSQL records the user/key pair and rejects reuse with different dish or quantity arguments. The web Genie derives this key from the authenticated user, request ID and item arguments. The web Genie discovers tool schemas from the running MCP server and calls tools through the official MCP TypeScript SDK client. It does not maintain a separate REST tool bridge.

### Connect an MCP client

Use the deployed HTTPS URL (or local `http://localhost:3001/mcp`) and provide a bearer token in the MCP client's HTTP authorization/header configuration:

```http
Authorization: Bearer <token>
```

For MCP Inspector, choose Streamable HTTP, enter the MCP URL, and configure the Authorization header. Create a test token using `/api/eval/token` first. For Claude Desktop or Cursor, use their remote MCP/server configuration UI or supported HTTP transport configuration and pass the same header. Client configuration formats vary by release; keep the token in the client's secret/header configuration, not in source code.

### Confirmation design

`preview_order` creates a cryptographically random, user-bound confirmation record with a ten-minute expiry and a hash of the sorted cart contents and current item prices. Creating a new preview invalidates any older unused preview for that user. Every cart/profile mutation also invalidates outstanding confirmations. `place_order` locks the confirmation and cart rows in one database transaction, verifies ownership, expiry, one-time use, cart hash, current price, restaurant availability and safety constraints, then writes the order and items and clears the cart. A replay or cross-user confirmation is rejected.

For a total over the user's default budget, `place_order` requires `budgetOverrideConfirmed`. For a total above ₹2,000, it requires `highValueConfirmed`. If either additional approval is required, the backend persists the fact that the extra-approval request was raised, rejects a same-turn retry, and accepts the corresponding flag only on a later confirmation request using the same valid preview. Genie also prevents placing an order in the same agent turn that generated its preview. External MCP clients must make a separate follow-up tool call after showing the additional-approval requirement to their user.

## Safety controls

Diet/allergen checks run in commerce services, not only in the model prompt. The checks are repeated before cart mutations and final order placement. Allergen matching normalizes common variants (for example, `peanuts` to `peanut`, `milk` to `dairy`, and `soya` to `soy`). Restaurant descriptions are excluded from model-facing tool results because the dataset includes prompt-injection strings. Menu tool results contain structured dish fields only.

Jain suitability requires a vegetarian dish with `jain_friendly=true`. Vegetarians cannot receive egg/non-vegetarian dishes; eggetarians can receive vegetarian/egg dishes; non-vegetarians can receive all declared types, subject to allergens.

ETA is prep time plus distance-based travel time. The dataset has restaurant coordinates, but the profile only provides a city/address and no validated delivery coordinates or geocoder. The current model uses the city centroid as the delivery point; this is an estimate, not a live map-routing ETA. For cart/order ETA, the longest selected dish preparation time is used.

## Order lifecycle

New orders start as `PLACED`. The persistent simulator advances eligible orders through `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED`, using `next_transition_at` timestamps in PostgreSQL. Pending transitions are not lost on a process restart. Cancellation is permitted while `PLACED` or `ACCEPTED`; later stages are not cancellable.

## Tests and evaluation

Build:

```bash
npm run build
```

Unit tests:

```bash
npm run test
```

The live evaluation calls the actual evaluation-token endpoint, `/api/genie/chat`, MCP tool loop, cart and order APIs. Start the API first, configure a working model key/quota, then run:

```bash
npm run eval
```

By default it runs the first 25 supplied intents. To run all 40:

```bash
EVAL_LIMIT=40 npm run eval
```

To slow the evaluation between provider scenarios, set `EVAL_DELAY_MS` (default `8000`). Provider calls are token-bounded and serialized per API process. A short `Retry-After`/reset window is retried once; longer windows are surfaced and shared as a cooldown so incoming chats do not keep hitting the provider. Restaurant browsing, cuisine browsing, exact dish selection, cart changes, previews and confirmations use deterministic MCP paths and do not call Groq. The script writes `evals/results/latest.json` and `evals/results/latest.md`. It records success/failure, safety findings, tool calls, latency and token usage when returned by the provider. Cost is only calculated when token usage is returned and both token-price environment variables are configured; otherwise cost is reported as unavailable rather than fabricated.

## Deployment

- Deploy the Vite frontend to Vercel and set `VITE_API_BASE_URL=https://your-api-host/api` when the API is hosted separately. Configure the backend `CORS_ORIGIN` to the deployed frontend origin.
- Deploy the Express API to a Node hosting service such as Render or Railway.
- Configure the production Neon `DATABASE_URL`, `DATABASE_SSL=true`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `TWIGGY_API_URL` and `CORS_ORIGIN` on the backend.
- Run `npm run db:migrate` and `npm run db:seed` against the production database.
- Verify `/api/health` reports database connected and the expected 120/3,000 catalogue counts.
- Verify `/mcp` over HTTPS with a fresh evaluation token using a real MCP client.

This source package is deployment-ready in structure, but it has not been deployed from this environment. Live Neon, Groq, Vercel/Render credentials and provider quota must be configured by the project owner.

## Current limitations

- Delivery ETA uses city-centroid distance estimation, not a live routing provider.
- Live order tracking is refreshed by the UI through polling; order-status push over SSE/WebSocket is not included.
- Voice ordering, group orders, weather suggestions and cross-order preference memory are not included; they are bonus features.
- The live LLM/MCP evaluation requires a working provider API key and sufficient quota. No live success percentage is claimed by this source archive.
