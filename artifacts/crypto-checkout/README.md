# Crypto Checkout Demo — Mesh Connect Setup

This artifact demos a crypto checkout for a "Nike Air Jordan 1 (Kids)" sneaker: connect a crypto exchange account, pay 50 USDC, and see your remaining portfolio balance — all using [Mesh Connect](https://meshconnect.com)'s **sandbox** environment.

## 1. Get Mesh sandbox credentials

1. Sign up / log in at the Mesh dashboard and switch to the **Sandbox** environment.
2. Copy your **Client ID** and **API Key (Client Secret)** — these become the `MESH_CLIENT_ID` and `MESH_API_KEY` secrets.

## 2. Register the webhook

Because this demo's backend is served from a shared API server mounted at `/api`, the webhook's real public path is:

```
https://<your-repl-domain>/api/webhook
```

Register that exact URL in the Mesh dashboard's webhook settings for the sandbox environment. Mesh will give you a **signing secret** for this webhook — that becomes the `MESH_WEBHOOK_SECRET` secret.

Mesh sends webhooks from a static sending IP, `20.22.113.37` — if you add IP allowlisting in front of this app, allow that address.

## 3. Allow this domain in the Mesh dashboard

The frontend loads the Mesh Web Link SDK client-side from a CDN. Add your Repl's domain to the Mesh dashboard's list of allowed domains/origins so the SDK will initialize.

## 4. Set the secrets

Set these three secrets in the Replit Secrets pane:

- `MESH_CLIENT_ID`
- `MESH_API_KEY`
- `MESH_WEBHOOK_SECRET`

## 5. Try it with sandbox test accounts

When the "Pay with Crypto" overlay opens, connect with a sandbox Coinbase or Binance account using:

- Username: `Mesh`
- Password: `Pass123`
- OTP / MFA code: `123456`

The demo always requests a payment of exactly 50 USDC on Ethereum to a fixed test destination address — no real funds move.

## How it works

1. **Idle** — the storefront shows the product and price.
2. **Connecting** — clicking "Pay with Crypto" mints a Mesh Link token (`POST /api/checkout/linktoken`) and opens the Mesh Link overlay; the user connects a sandbox exchange account.
3. **Pending** — once connected, the app stores the account's access token server-side (`POST /api/checkout/session`) and polls `GET /api/checkout/transfer-status/:transactionId` every ~2.5s. Mesh delivers a signed webhook to `/api/webhook` as the transfer progresses, which updates the status the frontend is polling. Once a transaction hash appears, it links to Etherscan.
4. **Portfolio** — once the transfer status is `Succeeded`, the app calls `POST /api/checkout/portfolio/:transactionId`, which uses the stored access token to read the account's current holdings from Mesh and displays them as the buyer's remaining balance.

**Webhook + poll fallback:** the Mesh webhook is the primary source of truth for transfer status, but sandbox webhooks are sometimes delayed or never arrive — so the backend also starts a ~4s poll loop against Mesh's transfer history as soon as a checkout session is created, backfilling the same status store (never downgrading a status the webhook already finalized) so the demo reliably reaches the portfolio step either way.
