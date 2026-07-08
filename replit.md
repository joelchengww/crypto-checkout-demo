# Crypto Checkout Demo

An end-to-end demo checkout flow for a "Nike Air Jordan 1 (Kids)" sneaker that settles in USDC pulled directly from a buyer's connected crypto exchange account (Coinbase/Binance sandbox), using Mesh Connect's sandbox environment.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (backend for all artifacts, mounted at `/api`)
- `pnpm --filter @workspace/crypto-checkout run dev` — run the checkout frontend (served at `/`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Required secrets: `MESH_CLIENT_ID`, `MESH_API_KEY`, `MESH_WEBHOOK_SECRET` — see `artifacts/crypto-checkout/README.md` for how to obtain and wire these up in the Mesh dashboard.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5 (`artifacts/api-server`), in-memory stores keyed by Mesh `transactionId` (no database — nothing here needs to survive a restart)
- Frontend: React + Vite (`artifacts/crypto-checkout`), Tailwind v4, shadcn/ui
- API codegen: Orval (from OpenAPI spec) — generates Zod schemas (`@workspace/api-zod`) and React Query hooks (`@workspace/api-client-react`)
- External SDK: Mesh Connect Web Link SDK, loaded at runtime via dynamic `import()` from `https://esm.sh/@meshconnect/web-link-sdk@3` (no local package/types — see `@ts-expect-error` at its import site)

## Where things live

- `lib/api-spec/openapi.yaml` — source of truth for the `/checkout/*` API contract; run codegen after editing
- `artifacts/api-server/src/lib/mesh.ts` — Mesh sandbox REST client (link tokens, holdings) and the fixed payment parameters (network, asset, destination address, amount)
- `artifacts/api-server/src/lib/checkoutStore.ts` — in-memory session/status stores
- `artifacts/api-server/src/routes/checkout/` — the four `/checkout/*` endpoints consumed by the frontend
- `artifacts/api-server/src/routes/webhook.ts` — Mesh webhook receiver (HMAC-verified), publicly reachable at `/api/webhook`
- `artifacts/crypto-checkout/src/pages/checkout.tsx` — the entire checkout flow (Idle → Connecting → Pending → Portfolio) as one page with state-driven views

## Architecture decisions

- The original spec assumed one hand-rolled Express process serving static files. Adapted to this pnpm-monorepo template instead: the shared `api-server` artifact owns all Mesh REST/webhook logic, and a dedicated `react-vite` artifact (`crypto-checkout`) owns the UI, talking to the backend through generated OpenAPI hooks. This is still "one backend process" in spirit.
- The webhook route is deliberately **not** part of the OpenAPI spec/codegen — it's server-to-server only (Mesh → us), needs the raw request body for HMAC verification, and isn't consumed by any frontend hook. It's hand-mounted in `app.ts` with `express.raw()` **before** `express.json()`.
- The portfolio endpoint takes only `transactionId` from the frontend (not the raw Mesh access token) — the server already holds the token server-side from the session step, so the browser never needs to see or persist it.
- Because the shared backend is prefixed at `/api`, the Mesh webhook's real public path is `/api/webhook`, not the literal `/webhook` some Mesh docs/examples show — register the full path in the Mesh dashboard.

## Product

A single-page checkout: shows the sneaker and price, connects a crypto exchange account via the Mesh Link overlay, pays 50 USDC, polls for on-chain confirmation (with tx hash link), then reveals the buyer's remaining exchange portfolio.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- The Mesh webhook needs the **raw** request body for signature verification — it must stay mounted before `express.json()` in `app.ts`, and any future routes that need JSON bodies must not be added ahead of it.
- Mesh Link tokens expire ~10 minutes after issuance; the frontend checks `issuedAt` and re-mints a token if it's more than 9 minutes old before opening the overlay.
- The frontend imports the Mesh Web SDK from a CDN URL at runtime (not an npm dependency) — there are no local types for it, hence the `@ts-expect-error` on that import.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See `artifacts/crypto-checkout/README.md` for Mesh dashboard setup (webhook URL, allowed domains, sandbox test credentials)
