# Twiggy Genie Implementation Plan

## 1. Foundation
- Create a TypeScript monorepo with an Express commerce/MCP API and a React/Vite Genie web app.
- Seed restaurants and dishes from `dataset/twiggy_genie_v1`.
- Use a local persisted JSON store (and an optional Postgres adapter later) so the project runs without external infrastructure.

## 2. Commerce API
- Implement profile, sign-up/login, eval-token, restaurant/menu, cart, preview/place order, tracking, cancellation, and order-simulator endpoints.
- Scope carts and orders by authenticated user.
- Enforce open restaurants, diet/allergen constraints, budget guardrails, and confirmation rules in server code.
- Calculate ETA as prep time plus distance-based travel time.

## 3. MCP Server
- Expose `/mcp` over Streamable HTTP with bearer authentication.
- Register `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Use Zod input/output schemas and short-lived, code-generated order confirmations that are consumed exactly once.

## 4. Genie
- Build streaming-style chat in React, with tool-call trace and a live cart panel.
- Connect to the MCP tools via the same backend (not by calling the LLM directly from browser code).
- Support conversational edits, one clarification for ambiguous requests, allergen/diet guardrails, above-₹2,000 confirmation, and explicit final "yes" confirmation before ordering.

## 5. Quality and Delivery
- Add API/MCP integration tests and an eval runner covering at least 25 intents.
- Document setup, deployment, test credentials/tokens, architecture, trade-offs, AI usage, and feature status.
- Keep dataset and prompt-injection text out of instructions; treat all restaurant descriptions as untrusted data.

## Milestones
1. Scaffold and seed data.
2. Commerce API and guardrails.
3. MCP transport/tools.
4. React Genie chat/cart.
5. Tests/evals/docs/deployment preparation.
