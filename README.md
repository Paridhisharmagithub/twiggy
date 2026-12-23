# Twiggy Genie

Twiggy Genie is a TypeScript commerce backend, Streamable HTTP MCP server, and React web agent for ordering from the supplied 120-restaurant dataset.

## Run locally

Requires Node.js 20+.

```bash
npm install
npm run dev
```

- Web app: http://localhost:5173
- API: http://localhost:3001
- MCP: http://localhost:3001/mcp

Create an eval user and bearer token:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use the returned token as `Authorization: Bearer <token>`.

## MCP client

Configure Claude Desktop/Cursor/MCP Inspector with URL `http://localhost:3001/mcp` and a bearer token. The server exposes exactly:
`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

`preview_order` creates a ten-minute, user-bound confirmation ID. `place_order` accepts only an unexpired ID whose cart hash still matches; an ID is consumed once.

## Test logins

No built-in test login is required. Use `/api/eval/token`, or sign up with `/api/auth/signup`. The eval token endpoint creates fresh isolated users.

## Feature status

- Commerce search/menu/cart/order lifecycle: implemented
- Per-user bearer auth/profile: implemented
- Streamable HTTP MCP tools: implemented
- React LLM chat/tool trace/live cart: implemented (provider-backed, non-mock)
- Server guardrails: diet/allergen/closed restaurant/budget/confirmation checks implemented
- 25-intent eval runner: included
- WebSocket/SSE tracking and voice/group-order bonuses: not implemented

## Eval

With the API running:

```bash
npm run eval
```

The runner covers the first 25 supplied intents and reports task success, constraint violations, average tool calls, latency, and LLM cost (currently $0 in the local deterministic runner).

No genuine live-LLM evaluation result is published yet. The previous deterministic 96% figure was not an LLM/MCP end-to-end result and has been removed from acceptance claims.

## Environment

Copy `.env.example` to `.env` and configure:

- `LLM_API_KEY`: API key for the external model provider.
- `LLM_BASE_URL`: OpenAI-compatible chat-completions base URL (default `https://api.openai.com/v1`).
- `LLM_MODEL`: model/deployment name (default `gpt-4o-mini`).
- `PORT`: API port (default `3001`).
- `TWIGGY_API_URL`: internal commerce API URL used by the agent tool bridge.
- `DATABASE_URL`: PostgreSQL connection string (required for prepared PostgreSQL migrations).
- `DATABASE_SSL`: set `true` for providers requiring TLS with a permissive certificate mode.

Genie uses provider tool calling for chat. It is not functional until `LLM_API_KEY` is set. The web app calls `/api/genie/chat`; the server executes typed commerce/MCP-style tools and sends the results back to the model.
Genie discovers tools and invokes the actual `/mcp` endpoint through the official MCP SDK client. `/api/genie/chat` is not a REST tool bridge.

## AI usage log

AI assistance was used to scaffold and implement the TypeScript application. The dataset remains the source of seed records. Genie requires an external OpenAI-compatible LLM API configured through the environment; its tool loop is not a deterministic mock response.
