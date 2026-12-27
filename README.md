# Twiggy Genie

**Food ordering through conversation.**

Twiggy Genie is a food ordering platform where users can discover restaurants, explore menus, build carts and manage orders through a conversational interface. The same commerce capabilities are available to external assistants through an authenticated Model Context Protocol (MCP) server.

Built around a shared backend, Twiggy provides a consistent ordering experience across its web application and MCP integrations.

## Features

- **Restaurant discovery:** Browse restaurants across six cities and explore their menus.
- **Natural-language ordering:** Find dishes using preferences such as cuisine, dietary requirements, spice level, price and delivery time.
- **Personalized profiles:** Save dietary preferences, allergens, location and budget.
- **Cart management:** Add items, update quantities, remove dishes and review totals.
- **Order management:** Preview orders, confirm purchases, track order status and cancel eligible orders.
- **MCP integration:** Expose the same authenticated commerce operations to external MCP-compatible clients.
- **Persistent accounts and orders:** Store users, sessions, conversations, carts and orders in PostgreSQL.
- **Order safeguards:** Validate dietary restrictions, allergens, restaurant availability, cart contents and order confirmations on the backend.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express, TypeScript |
| Agent orchestration | OpenAI-compatible Chat Completions API |
| Tool integration | Model Context Protocol (MCP), TypeScript SDK |
| Database | PostgreSQL, Neon |
| Validation | Zod |
| Testing | Vitest, live API and MCP acceptance tests |
| Deployment | Vercel, Render |

## Architecture

Twiggy uses one commerce backend for both the web application and external MCP clients.

```text
                  Users
                    |
          +---------+---------+
          |                   |
      Twiggy Web          External MCP
       Application           Clients
          |                   |
          +---------+---------+
                    |
             Twiggy Backend
              Express API
                    |
          +---------+---------+
          |                   |
       REST API          MCP Server
          |             Streamable HTTP
          |                   |
          +---------+---------+
                    |
             Commerce Services
                    |
              PostgreSQL
                 Neon
```

The web application communicates with the REST API for account, profile and commerce operations. Genie uses the authenticated MCP tools for conversational ordering. External MCP clients connect to the same server and operate on the same commerce services and user-specific data.

This keeps catalogue access, cart operations, order validation and confirmation rules consistent across clients.

## Project Structure

```text
twiggy/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── db.ts
│   │   │   ├── neonRepository.ts
│   │   │   ├── store.ts
│   │   │   └── selection.ts
│   │   ├── migrations/
│   │   └── test/
│   │
│   └── web/
│       ├── src/
│       ├── index.html
│       └── vite.config.ts
│
├── dataset/
│   └── twiggy_genie_v1/
│       ├── restaurants.json
│       ├── restaurants.csv
│       ├── dishes.json
│       ├── dishes.csv
│       └── intents.json
│
├── evals/
│   └── results/
│
├── scripts/
├── .env.example
├── package.json
└── README.md
```

## Getting Started

### Prerequisites

- Node.js 20.19 or later (Node.js 22 LTS recommended).
- npm.
- PostgreSQL database (Neon recommended).
- API credentials for the configured language-model provider.

### Installation

**1. Clone the repository**

```bash
git clone https://github.com/Paridhisharmagithub/twiggy.git
cd twiggy
```

**2. Install dependencies**

```bash
npm ci
```

**3. Configure environment variables**

Copy the example file:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Configure the database and provider credentials in `.env` before proceeding.

**4. Set up the database**

```bash
npm run db:migrate
npm run db:seed
```

**5. Start the application**

```bash
npm run dev
```

The application will be available at:

| Service | Local URL |
|---|---|
| Web application | http://localhost:5173 |
| Backend API | http://localhost:3001 |
| MCP endpoint | http://localhost:3001/mcp |
| Health check | http://localhost:3001/api/health |

## Environment Configuration

The application reads configuration from the root `.env` file.

| Variable | Description |
|---|---|
| `PORT` | Backend port. Defaults to `3001`. |
| `DATABASE_URL` | Pooled PostgreSQL connection string. |
| `DATABASE_URL_UNPOOLED` | Direct PostgreSQL connection string for migrations and seeding. |
| `DATABASE_SSL` | Enables SSL for database connections. |
| `DATABASE_POOL_MAX` | Maximum database pool connections. |
| `LLM_API_KEY` | Provider API key used by Genie. |
| `LLM_BASE_URL` | OpenAI-compatible API base URL. |
| `LLM_MODEL` | Model identifier. |
| `TWIGGY_API_URL` | Public backend URL used by the server-side MCP client. |
| `CORS_ORIGIN` | Allowed frontend origins, separated by commas. |
| `VITE_API_BASE_URL` | Backend API base URL used by the frontend. |
| `DELIVERY_SPEED_KMH` | Travel-speed assumption used for delivery estimates. |
| `ORDER_TRANSITION_DELAY_SECONDS` | Delay between simulated order status transitions. |
| `LLM_MAX_INPUT_TOKENS` | Maximum input-token budget for provider requests. |
| `EVAL_LIMIT` | Number of evaluation scenarios to execute. |
| `EVAL_DELAY_MS` | Delay between evaluation scenarios. |

Additional optional pricing variables are available for token-cost reporting:

- `LLM_INPUT_PRICE_PER_MILLION`
- `LLM_OUTPUT_PRICE_PER_MILLION`

For local development, `TWIGGY_API_URL` should point to `http://localhost:3001`. For production, use the deployed backend URL.

Run the environment validation script with:

```bash
npm run env:check
```

## API Reference

The Express API provides the following operations.

### Authentication and profiles

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/signup` | Create an account. |
| POST | `/api/auth/login` | Authenticate a user. |
| POST | `/api/auth/logout` | Revoke the current session. |
| GET | `/api/profile` | Retrieve the current profile. |
| PUT | `/api/profile` | Update profile preferences. |

Authenticated routes use bearer-token authentication:

```http
Authorization: Bearer <token>
```

### Restaurants and menus

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/featured` | Retrieve featured restaurants and dishes. |
| GET | `/api/restaurants` | Search and filter restaurants. |
| GET | `/api/restaurants/:id/menu` | Retrieve a restaurant's menu. |

### Cart and orders

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/cart` | View the current cart. |
| POST | `/api/cart/items` | Add an item to the cart. |
| PATCH | `/api/cart/items/:dishId` | Update item quantity. |
| DELETE | `/api/cart/items/:dishId` | Remove an item. |
| POST | `/api/orders/preview` | Validate and preview an order. |
| POST | `/api/orders` | Place an order using a confirmation ID. |
| GET | `/api/orders` | List previous orders. |
| GET | `/api/orders/:id` | Retrieve order details and status. |
| POST | `/api/orders/:id/cancel` | Cancel an eligible order. |

### Genie

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/genie/chat` | Send a conversational request. |
| POST | `/api/genie/chat/stream` | Receive streamed responses and tool activity through SSE. |
| POST | `/api/genie/reset` | Reset the current conversation. |

### Health

```http
GET /api/health
```

Returns database connectivity and catalogue information.

## Model Context Protocol (MCP)

Twiggy exposes its commerce operations through a Streamable HTTP MCP endpoint:

```text
http://localhost:3001/mcp
```

In production, use the deployed HTTPS backend URL followed by `/mcp`.

Every MCP connection requires an authenticated user token in the HTTP Authorization header.

### Available Tools

| Tool | Description |
|---|---|
| `search_restaurants` | Find restaurants using location, cuisine and other preferences. |
| `get_menu` | Retrieve a restaurant's menu. |
| `add_to_cart` | Add a dish to the authenticated user's cart. |
| `view_cart` | Retrieve cart items and totals. |
| `preview_order` | Validate the cart and create an order preview. |
| `place_order` | Place an order using a valid confirmation. |
| `track_order` | Retrieve the status of an order. |
| `cancel_order` | Cancel an eligible order. |

Additional helper tools:

- `search_dishes`
- `update_cart_item`
- `remove_from_cart`

### Connecting an MCP Client

Configure the client with:

| Setting | Value |
|---|---|
| Transport | Streamable HTTP |
| Server URL | `https://<backend-domain>/mcp` |
| Authorization | `Bearer <user-token>` |

A token can be obtained by registering or signing into a Twiggy account. An evaluation token can also be created through `POST /api/eval/token`.

For MCP Inspector, select Streamable HTTP and provide the endpoint and Authorization header.

The MCP server uses the same authenticated backend operations as Genie, so external clients do not require a separate commerce integration.

## Ordering and Validation

Order placement follows an explicit preview-and-confirm process:

1. Validate the user's cart and its contents.
2. Generate a short-lived confirmation linked to the user and cart.
3. Present the order details and total.
4. Obtain explicit user confirmation.
5. Validate the confirmation and create the order transactionally.

Confirmations are bound to the user and a hash of the cart contents. They expire after ten minutes and cannot be reused.

Additional approval is required when an order exceeds the user's configured budget or has a total above ₹2,000.

The backend enforces dietary preferences, declared allergens, restaurant availability, single-restaurant cart rules and current catalogue prices during commerce operations.

## Catalogue

The supplied dataset contains:

- **120 restaurants**
- **3,000 dishes**
- **6 supported cities:** Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai.
- Restaurant metadata, coordinates, cuisines and opening availability.
- Dish metadata including price, dietary classification, allergens, spice level, preparation time and rating.

Dataset files are located in:

```text
dataset/twiggy_genie_v1/
```

The JSON files are used by the application's typed catalogue layer. The database seed process imports the catalogue into PostgreSQL for persistent commerce relationships.

To refresh the database after updating the dataset:

```bash
npm run db:seed
```

## Order Lifecycle

Orders move through the following statuses:

```text
PLACED
   |
ACCEPTED
   |
PREPARING
   |
OUT_FOR_DELIVERY
   |
DELIVERED
```

Eligible orders can be cancelled while their status is `PLACED` or `ACCEPTED`.

Order transitions are persisted in PostgreSQL, allowing the simulator to continue after application restarts.

Delivery estimates combine preparation time with distance-based travel calculations.

## Testing

Build both workspaces:

```bash
npm run build
```

Run backend unit tests:

```bash
npm run test
```

Run live authentication acceptance tests:

```bash
npm run test:live:auth
```

Run live MCP acceptance tests:

```bash
npm run test:live:mcp
```

Run the end-to-end assignment scenario:

```bash
npm run test:live:assignment
```

Run the conversational evaluation suite:

```bash
npm run eval
```

To execute all 40 supplied evaluation scenarios:

```bash
EVAL_LIMIT=40 npm run eval
```

The evaluation runner records task outcomes, safety findings, tool calls, response latency and available token usage. Results are written to:

```text
evals/results/latest.json
evals/results/latest.md
```

Live acceptance tests and evaluations require a running API, a configured database and valid provider credentials where applicable.

## Deployment

Twiggy can be deployed with the frontend and backend hosted separately.

### Frontend — Vercel

| Setting | Value |
|---|---|
| Framework | Vite |
| Root Directory | Repository root |
| Install Command | `npm ci` |
| Build Command | `npm run build -w @twiggy/web` |
| Output Directory | `apps/web/dist` |

Set the frontend environment variable:

```env
VITE_API_BASE_URL=https://<backend-domain>/api
```

### Backend — Render

| Setting | Value |
|---|---|
| Runtime | Node.js |
| Root Directory | Repository root |
| Build Command | `npm ci && npm run build -w @twiggy/api` |
| Start Command | `npm run start -w @twiggy/api` |

Configure the production database, provider credentials and backend URLs in the service's environment settings.

Set `CORS_ORIGIN` to the exact deployed frontend origin. For multiple frontend origins, separate them with commas.

Run database migrations and catalogue seeding against the production database before serving traffic. Verify the `/api/health` endpoint and the MCP endpoint after deployment.

