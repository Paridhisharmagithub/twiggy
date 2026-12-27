# Twiggy Genie

**A conversational food ordering platform powered by a shared commerce backend and MCP integrations.**

Twiggy Genie lets users discover restaurants, explore menus, customize their food preferences and place orders through conversation. Users can interact with Genie through the web application or connect external MCP-compatible assistants to the same ordering capabilities.

<div align="center">

[![Twiggy Genie Homepage](docs/screenshots/homepage-twiggy.png)](https://twiggy-chi-ruby.vercel.app/)

*Explore Twiggy Genie — a smarter way to order food.*

</div>

## Live Deployment

The project is deployed and accessible through the following services.

| Service | URL |
|---|---|
| **Web Application** | [twiggy-chi-ruby.vercel.app](https://twiggy-chi-ruby.vercel.app/) |
| **Backend API** | [twiggy-4xtq.onrender.com](https://twiggy-4xtq.onrender.com/) |
| **MCP Endpoint** | [twiggy-4xtq.onrender.com/mcp](https://twiggy-4xtq.onrender.com/mcp) |
| **API Health Check** | [api/health](https://twiggy-4xtq.onrender.com/api/health) |

The frontend is hosted on Vercel, while the Express backend, commerce services and authenticated MCP server run on Render. PostgreSQL persistence is provided by Neon.

## Features

- **Restaurant discovery:** Browse restaurants and menus across six Indian cities.
- **Conversational ordering:** Find dishes using natural-language preferences, including cuisine, dietary requirements, price and delivery time.
- **Personalized profiles:** Save dietary preferences, allergens, city and budget.
- **Menu exploration:** Access a catalogue of 120 restaurants and 3,000 dishes.
- **Cart management:** Add items, update quantities, remove dishes and review order totals.
- **Order management:** Preview orders, confirm purchases, track order status and cancel eligible orders.
- **MCP integration:** Make the same commerce operations available to external MCP-compatible assistants.
- **Persistent storage:** Store accounts, sessions, carts, conversations and orders in PostgreSQL.
- **Order safeguards:** Enforce dietary restrictions, allergen checks, restaurant availability, price validation and explicit order confirmation.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express, TypeScript |
| Agent integration | OpenAI-compatible Chat Completions API |
| Tool integration | Model Context Protocol, MCP TypeScript SDK |
| Database | PostgreSQL, Neon |
| Validation | Zod |
| Testing | Vitest, API and MCP acceptance tests |
| Deployment | Vercel, Render |

## Architecture

Twiggy uses a shared backend for both the web application and external MCP clients.

```text
                    Users
                      |
           +----------+----------+
           |                     |
      Twiggy Web             External MCP
      Application              Clients
           |                     |
           +----------+----------+
                      |
                Twiggy Backend
                 Express API
                      |
           +----------+----------+
           |                     |
        REST API             MCP Server
                              Streamable
                                HTTP
           |                     |
           +----------+----------+
                      |
               Commerce Services
                      |
                  PostgreSQL
                    (Neon)
```

The web application uses the REST API for account, profile and commerce operations. Genie interacts with the authenticated MCP server to discover and execute ordering tools. External MCP clients connect to the same server and use the same backend operations.

This keeps catalogue access, cart management, order validation and confirmation rules consistent across clients.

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

Copy the example environment file:

```powershell
Copy-Item .env.example .env
```

Configure your database connection strings and provider credentials in `.env`.

**4. Apply database migrations**

```bash
npm run db:migrate
```

**5. Import the restaurant and dish catalogue**

```bash
npm run db:seed
```

**6. Start the application**

```bash
npm run dev
```

The development server starts the frontend and backend workspaces together.

## Environment Configuration

The application reads configuration from the root `.env` file.

| Variable | Description |
|---|---|
| `PORT` | Backend port. Defaults to `3001`. |
| `DATABASE_URL` | Pooled PostgreSQL connection string. |
| `DATABASE_URL_UNPOOLED` | Direct PostgreSQL connection string for migrations and seeding. |
| `DATABASE_SSL` | Enables SSL for database connections. |
| `DATABASE_POOL_MAX` | Maximum database pool connections. |
| `LLM_API_KEY` | API key for the configured model provider. |
| `LLM_BASE_URL` | OpenAI-compatible API base URL. |
| `LLM_MODEL` | Provider model identifier. |
| `LLM_MAX_INPUT_TOKENS` | Maximum input-token budget. |
| `TWIGGY_API_URL` | Backend base URL used by the server-side MCP client. |
| `VITE_API_BASE_URL` | Backend API URL used by the frontend. |
| `CORS_ORIGIN` | Comma-separated list of allowed frontend origins. |
| `DELIVERY_SPEED_KMH` | Travel-speed assumption used for ETA calculations. |
| `ORDER_TRANSITION_DELAY_SECONDS` | Delay between order status transitions. |
| `EVAL_LIMIT` | Number of evaluation scenarios to execute. |
| `EVAL_DELAY_MS` | Delay between evaluation scenarios. |
| `LLM_INPUT_PRICE_PER_MILLION` | Optional input-token pricing for cost reporting. |
| `LLM_OUTPUT_PRICE_PER_MILLION` | Optional output-token pricing for cost reporting. |

For the deployed application, the frontend and backend configuration is:

```env
# Frontend (Vercel)
VITE_API_BASE_URL=https://twiggy-4xtq.onrender.com/api

# Backend (Render)
TWIGGY_API_URL=https://twiggy-4xtq.onrender.com
CORS_ORIGIN=https://twiggy-chi-ruby.vercel.app
```

Keep database credentials and provider API keys on the backend. Do not expose them through frontend environment variables or commit `.env` to the repository.

Run the environment validation script with:

```bash
npm run env:check
```

## API Reference

The Express backend exposes REST endpoints for authentication, profiles, restaurant discovery, cart operations and order management.

### Authentication and profiles

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/auth/signup` | Create an account. |
| `POST` | `/api/auth/login` | Authenticate a user. |
| `POST` | `/api/auth/logout` | Revoke the current session. |
| `GET` | `/api/profile` | Retrieve the current user profile. |
| `PUT` | `/api/profile` | Update user preferences. |

Authenticated endpoints use bearer-token authentication:

```http
Authorization: Bearer <token>
```

### Restaurant and menu operations

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/featured` | Retrieve featured restaurants and dishes. |
| `GET` | `/api/restaurants` | Search and filter restaurants. |
| `GET` | `/api/restaurants/:id/menu` | Retrieve a restaurant menu. |

### Cart and order operations

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/cart` | View the current cart. |
| `POST` | `/api/cart/items` | Add an item to the cart. |
| `PATCH` | `/api/cart/items/:dishId` | Update item quantity. |
| `DELETE` | `/api/cart/items/:dishId` | Remove an item. |
| `POST` | `/api/orders/preview` | Validate and preview an order. |
| `POST` | `/api/orders` | Place an order using a confirmation ID. |
| `GET` | `/api/orders` | List previous orders. |
| `GET` | `/api/orders/:id` | Retrieve order details and status. |
| `POST` | `/api/orders/:id/cancel` | Cancel an eligible order. |

### Genie endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/genie/chat` | Send a conversational request. |
| `POST` | `/api/genie/chat/stream` | Receive streamed responses and tool activity using SSE. |
| `POST` | `/api/genie/reset` | Reset the current conversation. |

### Health check

The deployed backend health endpoint is:

[https://twiggy-4xtq.onrender.com/api/health](https://twiggy-4xtq.onrender.com/api/health)

It returns database connectivity and catalogue information.

## Model Context Protocol (MCP)

Twiggy exposes its commerce operations through an authenticated Streamable HTTP MCP server.

**Production MCP endpoint:**

[https://twiggy-4xtq.onrender.com/mcp](https://twiggy-4xtq.onrender.com/mcp)

MCP clients connect using the Streamable HTTP transport and provide a valid Twiggy user token through the HTTP Authorization header.

```http
Authorization: Bearer <token>
```

### Available MCP Tools

| Tool | Description |
|---|---|
| `search_restaurants` | Discover restaurants using city, cuisine and food preferences. |
| `get_menu` | Retrieve a restaurant's menu. |
| `add_to_cart` | Add dishes to the authenticated user's cart. |
| `view_cart` | Retrieve cart items and totals. |
| `preview_order` | Validate the cart and generate an order preview. |
| `place_order` | Place an order using a valid confirmation. |
| `track_order` | Retrieve the status of an order. |
| `cancel_order` | Cancel an eligible order. |

Additional helper tools:

- `search_dishes`
- `update_cart_item`
- `remove_from_cart`

The web Genie discovers the available tool schemas from the running MCP server and executes operations through the official MCP TypeScript SDK. External MCP clients use the same tools and backend services.

### Connecting an MCP Client

Configure the MCP client with:

| Setting | Value |
|---|---|
| Transport | Streamable HTTP |
| Server URL | `https://twiggy-4xtq.onrender.com/mcp` |
| Authentication | Bearer token |

For MCP Inspector, select Streamable HTTP, enter the production MCP endpoint and configure the Authorization header.

A user token can be obtained by registering or signing into the Twiggy web application. An evaluation token can also be generated through the evaluation endpoint.

## Ordering and Validation

Order placement follows an explicit preview-and-confirm workflow:

1. Validate the user's cart and its contents.
2. Generate a short-lived confirmation associated with the user and cart.
3. Present the order details, total and applicable approval requirements.
4. Obtain explicit user confirmation.
5. Validate the confirmation and create the order transactionally.

Confirmations are user-bound, expire after ten minutes and are associated with a hash of the cart contents and current prices. They cannot be reused.

Additional approval is required when an order exceeds the user's configured budget or has a total above ₹2,000.

Dietary restrictions, allergens, restaurant availability, cart consistency and current prices are validated by the backend during commerce operations.

## Catalogue

The supplied dataset contains:

- **120 restaurants**
- **3,000 dishes**
- **6 cities:** Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai.

Restaurant records include location, cuisine, coordinates, ratings and availability.

Dish records include price, dietary classification, allergens, spice level, preparation time and rating.

The dataset is located in:

```text
dataset/twiggy_genie_v1/
```

Main files:

- `restaurants.json` and `restaurants.csv`
- `dishes.json` and `dishes.csv`
- `intents.json`

The application uses a typed catalogue layer, while the seed process imports the supplied data into PostgreSQL for persistent commerce relationships.

To refresh the database after updating the catalogue:

```bash
npm run db:seed
```

## Order Lifecycle

New orders begin with the `PLACED` status and progress through:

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

Order transitions are persisted in PostgreSQL and managed by the backend lifecycle simulator.

Delivery estimates combine dish preparation time with distance-based travel calculations.

## Testing and Evaluation

Build both workspaces:

```bash
npm run build
```

Run backend unit tests:

```bash
npm run test
```

Live authentication acceptance tests:

```bash
npm run test:live:auth
```

Live MCP acceptance tests:

```bash
npm run test:live:mcp
```

Live structured Genie search acceptance tests (five natural-language prompts, actual MCP arguments/results, and request-specific allergen carry-through):

```bash
npm run test:live:search
```

End-to-end Genie ordering scenario:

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

The evaluation runner records task outcomes, safety findings, tool calls, response latency and available token usage.

Results are written to:

```text
evals/results/latest.json
evals/results/latest.md
```

Live acceptance tests and evaluations require a running backend, a configured database and valid provider credentials where applicable.

## Deployment

Twiggy is deployed using separate frontend and backend services.

**Frontend — Vercel**

[https://twiggy-chi-ruby.vercel.app/](https://twiggy-chi-ruby.vercel.app/)

| Setting | Value |
|---|---|
| Framework | Vite |
| Root Directory | Repository root |
| Install Command | `npm ci` |
| Build Command | `npm run build -w @twiggy/web` |
| Output Directory | `apps/web/dist` |

**Backend — Render**

[https://twiggy-4xtq.onrender.com/](https://twiggy-4xtq.onrender.com/)

| Setting | Value |
|---|---|
| Runtime | Node.js |
| Root Directory | Repository root |
| Build Command | `npm ci && npm run build -w @twiggy/api` |
| Start Command | `npm run start -w @twiggy/api` |

The backend connects to Neon PostgreSQL and serves both the REST API and MCP endpoint. Production environment variables are configured through the hosting service.

For a fresh deployment, apply the database migrations and seed the catalogue before serving requests. Configure the frontend origin in `CORS_ORIGIN` and verify the deployed health endpoint after deployment.
