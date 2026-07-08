---
name: Mesh webhook raw-body middleware scoping
description: express.raw() for webhook HMAC verification must be scoped to the exact webhook path, not a shared route prefix.
---

When a webhook needs the raw request body for HMAC signature verification (e.g. Mesh Connect, Stripe-style webhooks), mount `express.raw({ type: "*/*" })` on the **exact** webhook path (e.g. `/api/webhook`), not on a shared prefix like `/api`.

**Why:** `app.use("/api", express.raw(...), webhookRouter)` matches every `/api/*` request, not just the webhook. Sibling JSON routes under the same prefix then receive a `Buffer` instead of a parsed object when they run after this raw parser but before `express.json()`, silently breaking their body parsing (safeParse fails, requests return 400 with no obvious cause).

**How to apply:** Mount as `app.use("/api/webhook", express.raw({ type: "*/*" }), webhookRouter)` with the webhook router's own route defined at `"/"`, and mount the general `express.json()` afterward for everything else. Verify with a curl POST to a sibling JSON route after wiring this up — a false-negative 400 is the tell.
