# Deploying PilotAI

One Vercel project serves everything: the React frontend as a static build, and
the Express backend as a serverless function at `/api/*`. There is no second
service and no database.

**Time to first deploy: ~5 minutes.**

---

## Before you start

You need the six secrets from `backend/.env`. Open that file now and keep it to
hand — you'll paste from it in step 3, and you should never retype or screenshot
these values.

If you don't have a provisioned sandbox identity yet, create one first:

```bash
npm run generate:key --workspace backend        # prints OWNER_PRIVATE_KEY
npm run setup:sandbox --workspace backend -- \
  --first-name Ada --email ada@example.com --phone +2348012345678
```

Copy the printed `BMONI_DEMO_*` values into `backend/.env`. Funding is manual —
give BMONI staff the **same phone number** you used above.

---

## 1. Push the code

Vercel deploys from GitHub, so the branch must be current:

```bash
git push origin master
```

## 2. Create the Vercel project

```bash
npx vercel          # first run links the project and deploys a preview
```

The CLI is already a dev dependency. Answer the prompts:

| Prompt | Answer |
|---|---|
| Set up and deploy? | **Y** |
| Which scope? | your account |
| Link to existing project? | **N** |
| Project name | `pilotai` (or anything) |
| In which directory is your code? | `./` — **the repo root, not `frontend/`** |
| Modify build settings? | **N** — `vercel.json` already defines them |

> Pointing Vercel at `frontend/` is the one mistake that breaks everything: the
> serverless function lives in `api/` at the repo root and would be skipped, so
> every `/api/*` call would 404 against the static site.

## 3. Add the environment variables

Vercel dashboard → your project → **Settings → Environment Variables**. Add all
six, ticking **Production** *and* **Preview** for each:

| Variable | Value |
|---|---|
| `BMONI_API_KEY` | from `backend/.env` |
| `GROQ_API_KEY` | from `backend/.env` |
| `OWNER_PRIVATE_KEY` | from `backend/.env` — signs wallet proposals |
| `BMONI_DEMO_USER_ID` | from `backend/.env` |
| `BMONI_DEMO_WALLET_ID` | from `backend/.env` |
| `BMONI_DEMO_WALLET_ADDRESS` | from `backend/.env` |

You do **not** need `ALLOWED_ORIGINS` (the API is same-origin) or
`VITE_API_BASE_URL` (the client calls `/api/*` relatively).

## 4. Deploy to production

```bash
npx vercel --prod
```

Environment variables added after a deploy don't apply retroactively — if you
added them in step 3, this command is what picks them up.

## 5. Verify

```bash
curl https://<your-app>.vercel.app/api/status
```

Expected:

```json
{
  "status": "ok",
  "bmoniConfigured": true,
  "signerConfigured": true,
  "aiConfigured": true,
  "session": { "bmoniUserId": "...", "smartWalletId": "...", "smartWalletAddress": "0x..." }
}
```

| If you see | Cause | Fix |
|---|---|---|
| `bmoniConfigured: false` | `BMONI_API_KEY` missing | add it, redeploy |
| `aiConfigured: false` | `GROQ_API_KEY` missing | add it, redeploy — the brief button stays disabled without it |
| `signerConfigured: false` | `OWNER_PRIVATE_KEY` missing | add it, redeploy — payments fail at signing |
| `session: {}` | `BMONI_DEMO_*` missing | add all three, redeploy — every call fails with *"No sandbox user yet"* |
| 404 on `/api/status` | project root set to `frontend/` | re-link with root `./` |

Then open the app itself. The header should show a green dot and the wallet
address; the balance tile should show the live figure, not `unavailable`.

---

## Demo-day checklist

Run through this **before** you present, not during.

1. **Open the deployed app once** a few minutes early — the first request after
   idle pays a cold start.
2. **Add your sales and expense records.** They live in this browser's
   `localStorage`, so a fresh device or a cleared cache starts empty. With no
   records the forecast reads `confidence: none` and the brief button is
   disabled — that is the single most likely way the demo looks broken.
3. **Press "Generate brief"** and confirm it returns in ~1–2s.
4. **Use the same browser and profile** you seeded. Incognito will be empty.
5. Keep demo amounts in the low thousands of naira — the sandbox wallet holds
   ₦10,000.

---

## Known limitations to state plainly

Say these out loud rather than letting a judge discover them:

- **Payout settlement is blocked in the sandbox.** Proposals are created and
  correctly signed (1/1 approvals, 1/1 signatures, correct owner address), then
  fail at on-chain execution: the smart wallet is not deployed on Base Sepolia
  (`eth_getCode` returns `0x`) and sandbox KYC sits in Sumsub review. The UI
  shows the real proposal status instead of claiming success.
- **The ledger is per-browser**, not a database. The PRD calls for
  Postgres/Supabase; this trades durability for a zero-infrastructure deploy.
- **Account verification is not proof of a real payee.** The sandbox returns a
  plausible — and different — account name for any well-formed 10-digit number.

---

## Rolling back

```bash
npx vercel ls          # list deployments
npx vercel rollback <deployment-url>
```

Or in the dashboard: **Deployments → ⋯ → Promote to Production** on the last
good build.
