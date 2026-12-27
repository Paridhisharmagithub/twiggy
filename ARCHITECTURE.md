# Twiggy Genie — System Architecture

## 1. Overview

Twiggy Genie is a conversational food-ordering platform built around a shared commerce backend and an authenticated Model Context Protocol (MCP) server.

It provides two ways to interact with the same food-ordering system:

- **Genie Web Agent:** A conversational interface where users discover food, manage their cart and place orders.
- **External MCP Clients:** Assistants such as Claude, ChatGPT and Cursor can connect to Twiggy's remote MCP endpoint and access its commerce tools.

Both interfaces use the same catalogue, commerce services, authentication and persistent data. This ensures that ordering rules and user-specific operations remain consistent regardless of the client.

## 2. Deployment Architecture

Twiggy is deployed using three primary services:

| Component | Technology | Deployment |
|---|---|---|
| Web application | React, TypeScript, Vite | [Vercel](https://twiggy-chi-ruby.vercel.app/) |
| Commerce API and MCP server | Node.js, Express, TypeScript | [Render](https://twiggy-4xtq.onrender.com/) |
| Persistent database | PostgreSQL | Neon |

**Production endpoints**

- Web application: https://twiggy-chi-ruby.vercel.app/
- Backend API: https://twiggy-4xtq.onrender.com/
- MCP endpoint: https://twiggy-4xtq.onrender.com/mcp
- Health check: https://twiggy-4xtq.onrender.com/api/health

The frontend communicates with the backend over HTTPS. The backend hosts both the REST API and Streamable HTTP MCP server, while Neon PostgreSQL stores application and commerce data.

## 3. High-Level Architecture

```mermaid
flowchart TB
    subgraph Clients
        WEB["Twiggy Web Application"]
        EXTERNAL["External MCP Clients"]
    end

    subgraph Backend["Express and TypeScript Backend"]
        API["REST API"]
        GENIE["Genie Orchestration"]
        MCP["Streamable HTTP MCP Server"]
        AUTH["Bearer Session Authentication"]
        COMMERCE["Commerce Services"]
    end

    subgraph Storage
        DB[("Neon PostgreSQL")]
        CATALOG["Typed Restaurant and Dish Catalogue"]
    end

    LLM["OpenAI-Compatible LLM Provider"]

    WEB -->|"HTTPS REST and SSE"| API
    API --> GENIE
    API --> AUTH
    GENIE -->|"Official MCP SDK Client"| MCP
    GENIE -->|"Tool-calling requests"| LLM
    EXTERNAL -->|"HTTPS and Bearer Token"| MCP
    MCP --> AUTH
    AUTH --> COMMERCE
    COMMERCE --> DB
    COMMERCE --> CATALOG
```

### Component responsibilities

**Web application**

Provides the user interface for authentication, profile management, restaurant discovery, conversational ordering, cart management and order tracking. Genie responses and tool activity are streamed to the browser using Server-Sent Events (SSE).

**REST API**

Handles account operations, profile updates, catalogue access, cart operations and order management. It also exposes the Genie chat endpoints.

**Genie orchestration**

Interprets user requests, maintains conversational state, discovers available MCP tools and coordinates their execution. It uses the configured LLM provider for natural-language understanding and tool selection.

**MCP server**

Exposes the commerce operations through authenticated Streamable HTTP. It registers tools for the authenticated user and executes operations against the shared commerce services.

**Commerce services**

Implement the business rules for catalogue discovery, cart mutations, order validation, confirmations, order creation and lifecycle transitions.

**PostgreSQL**

Stores users, profiles, sessions, carts, orders, confirmations and conversation state.

## 4. Request Flows

### 4.1 Genie Web Agent

The web agent uses the same MCP server exposed to external clients. It does not maintain a separate commerce-tool implementation.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Web as Web Application
    participant API as Express API
    participant Agent as Genie
    participant MCP as MCP Server
    participant DB as PostgreSQL

    User->>Web: Submit a food request
    Web->>API: POST /api/genie/chat/stream
    API->>API: Authenticate user
    API->>Agent: Start agent turn
    Agent->>MCP: Connect through MCP SDK
    Agent->>MCP: Discover and call tools
    MCP->>DB: Read and update user data
    DB->>MCP: Return structured results
    MCP->>Agent: Return tool results
    Agent->>Web: Stream text and tool events
    Web->>User: Display response and cart updates
```

The request flow is:

1. The browser submits a message to the authenticated Genie streaming endpoint.
2. Express validates the bearer session and resolves the user profile.
3. Genie loads persisted conversation history and structured selection state.
4. The agent connects to the local `/mcp` endpoint using the official MCP TypeScript SDK.
5. Tool definitions are discovered from the MCP server and provided to the configured LLM provider.
6. The agent executes selected operations through MCP `callTool`.
7. Tool activity and assistant text are streamed to the browser.
8. Conversation history, pending confirmations and structured selections are persisted in PostgreSQL.

### 4.2 External MCP Clients

External assistants connect directly to Twiggy's deployed MCP endpoint.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Client as External MCP Client
    participant MCP as Twiggy MCP Server
    participant Auth as Authentication
    participant Commerce as Commerce Services
    participant DB as PostgreSQL

    User->>Client: Request food
    Client->>MCP: Connect using Streamable HTTP
    MCP->>Auth: Validate Bearer Token
    Auth->>DB: Resolve user session
    DB->>Auth: Return authenticated user
    Auth->>MCP: User context
    Client->>MCP: Invoke commerce tool
    MCP->>Commerce: Execute operation
    Commerce->>DB: Read or update records
    DB->>Commerce: Return result
    Commerce->>MCP: Structured result
    MCP->>Client: Tool response
    Client->>User: Present result
```

Each incoming MCP request is authenticated independently. The MCP server creates a request-scoped server instance for the authenticated user, and tool callbacks operate on that user's records.

External clients therefore use the same business logic and database as Genie.

## 5. Order Confirmation Architecture

Order placement is designed as an explicit preview-and-confirm workflow. A model response alone cannot authorize a purchase.

### Confirmation sequence

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Genie
    participant MCP
    participant DB as PostgreSQL

    User->>Genie: Request food
    Genie->>MCP: Search catalogue and retrieve menu
    MCP->>DB: Read catalogue and profile constraints
    DB->>MCP: Return matching records
    MCP->>Genie: Structured dish options
    User->>Genie: Select a dish
    Genie->>MCP: Add item to cart
    Genie->>MCP: View cart
    Genie->>MCP: Preview order
    MCP->>DB: Store cart snapshot and expiry
    DB->>MCP: Return confirmation ID
    MCP->>Genie: Order preview
    Genie->>User: Show items, total and request approval
    User->>Genie: Confirm order
    Genie->>MCP: Place order with confirmation ID
    MCP->>DB: Lock and validate confirmation
    DB->>DB: Create order and clear cart
    DB->>MCP: Persisted order
    MCP->>Genie: Order result
    Genie->>User: Confirm successful placement
```

### Confirmation record

The confirmation ID is generated and stored by the backend when `preview_order` is called.

Each confirmation is associated with:

- The authenticated user.
- A sorted snapshot of cart items and quantities.
- Current item prices stored in integer paise.
- A hash of the cart snapshot.
- An expiry timestamp.
- A one-time-use marker.
- Additional approval state, when required.

Confirmations expire after ten minutes. Only the latest unused preview remains valid, and cart or profile mutations invalidate outstanding confirmations.

### Transactional order placement

When `place_order` is called, the backend:

1. Begins a PostgreSQL transaction.
2. Locks the user's cart and confirmation record.
3. Validates confirmation ownership and expiry.
4. Checks whether the confirmation has already been used.
5. Revalidates cart contents, current prices, restaurant availability and dietary restrictions.
6. Verifies that the cart still matches the preview snapshot.
7. Checks additional budget and high-value approval requirements.
8. Inserts the order and its items.
9. Marks the confirmation as consumed and clears the cart.
10. Commits the transaction.

This prevents expired, replayed, cross-user or stale confirmations from placing orders.

### Additional approval

Two additional approval conditions are enforced:

- **Default budget:** Orders exceeding the user's configured budget require explicit budget approval.
- **High-value orders:** Orders above ₹2,000 require additional confirmation.

The backend records when an additional approval was requested and only accepts the corresponding approval on a separate subsequent confirmation request.

## 6. Agent State and Selection Handling

Genie's conversational state is persisted per user in PostgreSQL.

The stored state includes:

- Recent conversation history.
- Restaurant and dish candidates returned by MCP.
- Candidate ordering as presented to the user.
- Selected dish information and stable catalogue IDs.
- Pending dish additions and requested quantities.
- Active restaurant context.
- Pending order confirmation references.

Candidate selection is resolved against the records previously shown to the user, rather than asking the model to reconstruct catalogue IDs or prices.

For example, when a user selects an option by number, name or price, Genie resolves the selection against the stored candidate list. Subsequent quantity changes and cart additions use the selected dish ID.

Ambiguous selections are clarified before a cart mutation takes place.

The user's saved profile budget is the authoritative default budget. Searches and order previews use the same stored profile value, while cart totals are calculated using current item prices and quantities.

## 7. Data Model

The commerce schema uses relational ownership and foreign-key relationships to keep user data isolated.

```mermaid
erDiagram
    USERS ||--|| PROFILES : has
    USERS ||--o{ USER_SESSIONS : owns
    USERS ||--|| CARTS : owns
    CARTS ||--o{ CART_ITEMS : contains
    RESTAURANTS ||--o{ DISHES : offers
    DISHES ||--o{ CART_ITEMS : referenced_by
    USERS ||--o{ ORDER_CONFIRMATIONS : creates
    USERS ||--o{ ORDERS : places
    RESTAURANTS ||--o{ ORDERS : receives
    ORDERS ||--o{ ORDER_ITEMS : contains
    DISHES ||--o{ ORDER_ITEMS : referenced_by
    USERS ||--|| USER_CONVERSATIONS : maintains
    USERS ||--o{ CART_OPERATIONS : performs
```

### Key tables

| Table | Responsibility |
|---|---|
| `users` | Account identity and password hash. |
| `profiles` | City, address, diet, allergens and default budget. |
| `user_sessions` | Hashed bearer tokens, expiry and revocation. |
| `restaurants` | Restaurant catalogue records. |
| `dishes` | Dish details, dietary attributes and prices. |
| `carts` | One persistent cart per user. |
| `cart_items` | Dish IDs and quantities in a cart. |
| `order_confirmations` | Cart snapshots, confirmation expiry and approval state. |
| `orders` | Order ownership, status and delivery estimates. |
| `order_items` | Order item quantities and price snapshots. |
| `user_conversations` | Conversation history and structured agent state. |
| `cart_operations` | Idempotency records for cart additions. |

### Data ownership

A user owns their profile, session history, cart, confirmations, orders and conversation state.

Private database queries are scoped using the authenticated user's ID. User identity is obtained from the validated bearer session, not from model-generated tool arguments.

## 8. MCP Tool Architecture

The MCP server exposes the required commerce contract using typed input and output schemas.

| Tool | Responsibility |
|---|---|
| `search_restaurants` | Discover available restaurants using location and preferences. |
| `get_menu` | Retrieve a restaurant's menu with filtering and pagination. |
| `add_to_cart` | Add a dish to the authenticated user's cart. |
| `view_cart` | Retrieve cart contents and totals. |
| `preview_order` | Validate a cart and create a confirmation ID. |
| `place_order` | Place an order using a valid confirmation ID. |
| `track_order` | Retrieve an order's current status. |
| `cancel_order` | Cancel an eligible order. |

Additional helper tools:

- `search_dishes`
- `update_cart_item`
- `remove_from_cart`

Tool definitions are registered using the official MCP TypeScript SDK. Genie discovers the schemas from the running MCP server and invokes tools through the SDK client.

### Cart operation idempotency

`add_to_cart` requires an operation ID.

Genie derives a stable key from the authenticated user, request ID and exact dish and quantity arguments. PostgreSQL enforces uniqueness for the user/operation pair and stores the request hash.

Replaying the same operation does not add the item again. Reusing an operation ID with different arguments is rejected.

External MCP clients should provide a unique operation ID for each intended addition and reuse it when retrying that same operation.

## 9. Catalogue and Search

The supplied dataset contains:

- 120 restaurants.
- 3,000 dishes.
- 40 sample user intents.
- Six supported cities: Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai.

Restaurant records contain city, cuisine, coordinates, opening availability and descriptive information.

Dish records contain price, vegetarian classification, Jain suitability, spice level, allergens, preparation time and rating.

### Catalogue loading

The typed application catalogue is loaded from the supplied JSON data. The seed process imports restaurant and dish records into PostgreSQL using upserts.

The application catalogue is used for restaurant and dish discovery. PostgreSQL maintains commerce relationships, foreign keys, carts and order records.

Restaurant descriptions are treated as untrusted input. They are excluded from model-facing MCP results so that instructions embedded in catalogue text cannot influence the agent's system instructions or tool execution.

## 10. Guardrail Enforcement

Safety and commerce constraints are enforced in backend operations rather than relying exclusively on model instructions.

| Constraint | Enforcement |
|---|---|
| User isolation | Bearer-session authentication and user-scoped database queries. |
| Dietary preferences | Dish compatibility checks before cart mutations and order placement. |
| Jain suitability | Requires both a vegetarian dish and `jain_friendly=true`. |
| Allergens | Normalized allergen matching and backend validation. |
| Restaurant availability | Closed restaurants are excluded from search and checked again during ordering. |
| Single-restaurant cart | Cart mutations reject incompatible restaurant additions. |
| Price consistency | Current catalogue/database prices are compared with the preview snapshot. |
| Order confirmation | User-bound, expiring, single-use confirmation IDs. |
| High-value approval | Separate approval above ₹2,000. |
| Prompt injection | Untrusted restaurant descriptions are excluded from model-facing tool results. |

Dietary and allergen checks are repeated during final order placement. This protects against a dish becoming invalid after its initial discovery.

## 11. Delivery ETA Calculation

The delivery estimate combines dish preparation time and distance-based travel time.

Restaurant coordinates are available in the supplied dataset. Since the user's profile does not contain validated delivery coordinates, the current implementation uses the selected city's centroid as the delivery point.

The travel calculation uses Haversine distance and a configurable travel-speed assumption.

- Restaurant search uses the minimum preparation time among qualifying dishes.
- Cart and order estimates use the maximum preparation time among selected dishes.

The result is a deterministic delivery estimate used consistently by search, cart and order operations.

## 12. Order Lifecycle

Orders are persisted in PostgreSQL and move through the following states:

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

When an order is created, the backend stores its current status and `next_transition_at` timestamp.

A background simulator periodically advances orders whose transition timestamps are due. Each transition is persisted, allowing the process to resume pending transitions after an application restart.

Cancellation is permitted while an order is in `PLACED` or `ACCEPTED` status.

## 13. Streaming and Tool Observability

Genie's streaming endpoint is:

```http
POST /api/genie/chat/stream
```

It uses Server-Sent Events to communicate assistant responses and execution activity to the frontend.

Events include:

- Assistant text deltas.
- Tool execution started.
- Tool execution completed.
- Tool execution failed.
- Cart updates.
- Order previews.
- Order placement results.
- Final response.

The frontend uses these events to render conversational responses, show tool activity and keep the cart panel synchronized with backend operations.

## 14. Security Design

- Passwords are hashed using bcrypt.
- Random session tokens are stored as SHA-256 hashes.
- Sessions expire after 24 hours and can be revoked.
- REST and MCP operations resolve users through authenticated sessions.
- User-private queries are scoped to the authenticated user.
- Bearer tokens are used for authentication, not included in LLM prompts or tool descriptions.
- Confirmation IDs are random, expiring, user-bound, cart-bound and single-use.
- Database credentials and provider API keys remain in server-side environment variables.

## 15. Engineering Decisions

**One commerce backend for every client**

Genie and external MCP clients use the same MCP tools and commerce implementation. This avoids maintaining separate ordering rules for different interfaces.

**Backend-owned order confirmation**

The confirmation ID is generated and validated by the backend, where ownership, expiry, cart consistency and approval requirements can be enforced transactionally.

**Persistent conversation state**

Candidate selections and pending actions are stored alongside conversation history. This allows multi-turn interactions to refer to actual catalogue records instead of reconstructing previous selections.

**Database-backed commerce**

Users, carts, confirmations and orders remain persistent across service restarts. Order placement and cart operations use database-level constraints and transactions to protect consistency.

**Untrusted catalogue content**

Restaurant descriptions are not included in model-facing tool responses. Structured catalogue attributes are used as the source of truth for discovery and ordering.

**Deterministic order lifecycle**

Order statuses are driven by persisted transition timestamps rather than relying on an in-memory timer for each order.

## 16. Verification

The repository includes:

- Backend unit tests.
- API and frontend production builds.
- Live authentication acceptance tests.
- MCP SDK acceptance tests.
- End-to-end Genie ordering tests.
- A sample-intent evaluation runner.

Run the project build and tests from the repository root:

```bash
npm run build
npm run test
```

Live acceptance commands:

```bash
npm run test:live:auth
npm run test:live:mcp
npm run test:live:assignment
npm run eval
```

The evaluation runner exercises the agent, MCP tool flow and commerce operations using the supplied sample intents. It records task outcomes, constraint violations, tool calls, latency and available token usage.

Results are written to:

```text
evals/results/latest.json
evals/results/latest.md
```

Live checks require the deployed or locally running API, a configured PostgreSQL database and valid provider credentials where applicable.