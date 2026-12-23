# Architecture

## Diagram

```text
React/Vite Genie ── REST ──> Express Commerce API
                                  │
MCP Inspector/Claude ── HTTP ──> Streamable MCP ─┐
                                                  ├─ shared in-memory store
                                                  │  users/tokens/carts/orders
                                                  └─ seeded dataset JSON
React/Vite Genie ── REST /api/genie/chat ──> Express orchestration
                                                     │
                                                     v
                                              external LLM API
                                                     │ tool calls
                                                     v
                                              official MCP client
                                                     │ bearer-authenticated HTTP
                                                     v
                                              same /mcp MCP server
```

## Data model

- User: id, name, email, password, profile, bearer token
- Profile: diet, allergens, city, optional budget/address
- Restaurant: supplied 120-record dataset
- Dish: supplied 3,000-record dataset
- Cart: one per user, dish IDs and quantities
- Confirmation: random ID, user, cart hash, expiry
- Order: id, user, items, total, restaurant, lifecycle status

## Key decisions

- The running application currently uses a process-local in-memory store. PostgreSQL migration SQL and a pg migration runner are prepared, but application repositories are not yet switched to PostgreSQL, and DATABASE_URL is therefore a remaining integration blocker.
- Genie is implemented with an official MCP SDK client and invokes the running `/mcp` endpoint. Commerce REST and MCP handlers share the same process-local services/store.
- The external LLM key is server-side. MCP bearer credentials are passed only to the MCP transport by the server and are not sent to the model or browser.
- Confirmation IDs are generated in code and bound to user/cart hash/expiry so `place_order` cannot reuse previews or changed carts.
- Restaurant descriptions are never inserted into prompts or instructions; only structured fields are used.
- Distance ETA uses restaurant coordinates and a city centroid for an address unavailable in the dataset.
- MCP and commerce share guardrail and store logic so MCP clients cannot bypass web-agent checks.

## Trade-offs

- Authentication is suitable for a demo; production needs password hashing, refresh/revocation, HTTPS and persistent storage.
- `/api/genie/chat` is provider-backed and has no deterministic answer fallback. Live provider/MCP operation remains blocked without `LLM_API_KEY`.
- Genuine SSE streaming and database-backed runtime storage are not complete.
- Order status advances on a timer in-process.
