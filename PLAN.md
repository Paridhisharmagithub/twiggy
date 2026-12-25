# Delivery checklist

- [x] Preserve the existing TypeScript / Express / React / Vite stack.
- [x] Include the supplied 120-restaurant / 3,000-dish dataset.
- [x] Add durable PostgreSQL sessions, conversations, carts, confirmations and orders.
- [x] Require PostgreSQL at runtime rather than silently using in-memory commerce state.
- [x] Add signup/login with bcrypt and expiring/revocable hashed sessions.
- [x] Keep the `/api/eval/token` contract.
- [x] Use the official MCP SDK client from Genie and the shared `/mcp` server.
- [x] Enforce cart/order validation in backend services.
- [x] Add persistent confirmation and order lifecycle handling.
- [x] Add Genie SSE transport and visible tool events.
- [x] Add landing page, profile/auth flow, chat workspace and live cart controls.
- [x] Replace the old keyword-only eval with a live agent/MCP evaluation runner.
- [x] Update README and architecture documentation.
- [ ] Run against the owner's rotated Neon/Groq credentials.
- [ ] Execute the live 25–40-intent evaluation with provider quota.
- [ ] Verify a deployed HTTPS MCP endpoint from an external MCP client.

The unchecked items require credentials/quota or external deployment access and are not represented as completed by this source archive.

## Verification performed for this source package

- [x] API TypeScript production compilation (`npm run build -w @twiggy/api`).
- [x] Frontend TypeScript check (`tsc -p apps/web/tsconfig.json --noEmit`).
- [x] Six catalogue/diet/allergen/ETA unit tests passed using the compiled Node test output.
- [ ] Full Vite production bundle on this Linux runner. The uploaded archive contained Windows-only `node_modules` optional binaries; Vite/Rollup could not load the Linux native package. Run `npm install` on the target development machine, then `npm run build`.
- [ ] Live Neon migration/seed/restart-persistence verification. No usable database credentials are included in the source package.
- [ ] Live Groq agent/MCP evaluation. A valid, rotated provider key and sufficient quota are required.
- [ ] Deployed HTTPS MCP verification. Hosting credentials and deployment access are required.
