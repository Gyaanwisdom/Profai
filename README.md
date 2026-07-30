# PilotAI

An AI CFO for Nigerian micro-business owners, built on the BMONI Embedded sandbox.

PilotAI merges the owner's own sales and expense records with live BMONI wallet
activity, forecasts the cash position, and turns that forecast into plain-language
advice — then lets the owner act on it with a real, signed BMONI payment.

## Architecture

```
frontend/   React + Vite + TypeScript    → Vercel static build
backend/    Node + Express + TypeScript  → Vercel serverless function
api/        thin entrypoint that imports the Express app
```

One Vercel project serves both, so the API is same-origin — no CORS, no second
service, no separate URL to configure.

**The API is stateless.** The owner's records live in the browser
(`localStorage`) and travel in the body of each request; the server merges them
with live BMONI wallet activity, forecasts, and returns. Nothing is held between
invocations, which is what makes a serverless deployment safe here — an
in-memory store would read empty whenever a request hit a cold instance.

### How the AI layer works

`backend/src/forecast.ts` computes **every number** — exponential smoothing over
daily net flow, days-to-shortage, safe-to-spend, category anomalies, health score.
`backend/src/ai.ts` only turns those numbers into sentences.

Keeping the maths out of the model makes it auditable and stops the brief from
inventing figures. Only aggregates and category names are sent to the model —
never account numbers, wallet addresses, or BVNs.

## Local development

```bash
npm install
cp backend/.env.example backend/.env    # fill in the keys
npm run dev                             # backend :4000, frontend :5173
```

Vite proxies `/api` to `localhost:4000`, so no frontend env var is needed locally.

### Provisioning a sandbox identity

BMONI requires a fixed order: create user → create wallet → KYC → activate the NGN
rail → fund → read/move money. One command covers the first four:

```bash
npm run generate:key --workspace backend        # mints OWNER_PRIVATE_KEY
npm run setup:sandbox --workspace backend -- \
  --first-name Ada --email ada@example.com --phone +2348012345678
```

Copy the printed `BMONI_DEMO_*` values into `backend/.env`. Funding is manual —
give BMONI staff the **same phone number** used above.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/status` | Health + which credentials are configured |
| `GET /api/balance` | Live wallet balance from BMONI |
| `POST /api/forecast` | Cash-flow forecast — send `{ entries }` |
| `POST /api/brief` | AI daily brief — send `{ entries }` |
| `POST /api/ask` | Free-text question — send `{ question, entries }` |
| `GET /api/banks` · `POST /api/payout/verify` | Payee lookup |
| `POST /api/payout` | Create + sign a payout proposal (requires `confirmed: true`) |

## Deployment

One project on Vercel. `vercel.json` handles the build and routing, so there is
no dashboard build config to set.

```bash
npx vercel        # preview
npx vercel --prod # production
```

Set these as **Environment Variables** in the Vercel project (Settings →
Environment Variables), for Production and Preview:

| Variable | Notes |
|---|---|
| `BMONI_API_KEY` | Sandbox key |
| `GROQ_API_KEY` | Powers the brief and chat |
| `OWNER_PRIVATE_KEY` | Signs proposals — sandbox key only |
| `BMONI_DEMO_USER_ID` | From `setup:sandbox` |
| `BMONI_DEMO_WALLET_ID` | From `setup:sandbox` |
| `BMONI_DEMO_WALLET_ADDRESS` | From `setup:sandbox` |

`ALLOWED_ORIGINS` is not needed — the API is same-origin. Set it only if you
point a different frontend at this API.

After deploying, check `https://<your-app>.vercel.app/api/status`:

```json
{ "bmoniConfigured": true, "signerConfigured": true, "aiConfigured": true }
```

If `aiConfigured` is false the brief button stays disabled; if
`signerConfigured` is false the payment flow fails at signing.

> Environment variables are read at **runtime** by the function, so changing one
> only needs a redeploy of the function — but `VITE_*` variables (if you use any)
> are inlined at **build** time and always need a rebuild.

## Known limitations

- **The ledger lives in `localStorage`.** It is per-browser and not synced or
  backed up — clearing site data wipes it, and a different device starts empty.
  The PRD calls for Postgres/Supabase; this trades durability for a single
  zero-infrastructure deployment.
- **Payout settlement is blocked in the sandbox.** Proposals are created and
  correctly signed (1/1 approvals, 1/1 signatures), then fail at on-chain
  execution: the smart wallet is not deployed on Base Sepolia (`eth_getCode`
  returns `0x`) and sandbox KYC sits in Sumsub review. The UI reports the real
  proposal status rather than claiming success.
- **Account verification is not proof of a real payee.** The sandbox returns a
  plausible — and different — account name for any well-formed 10-digit number.
