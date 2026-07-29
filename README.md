# BMONI Hackathon Demo

Modern demo app for a BMONI sandbox prototype with AI-driven insights.

## Workspace structure

- `frontend/` — React + Vite + TypeScript demo UI
- `backend/` — Node + Express + TypeScript BMONI integration server

## Setup

1. Open the workspace in VS Code.
2. Run `npm install` from the repository root.
3. Copy `backend/.env.example` to `backend/.env` and fill in sandbox credentials if available.
4. Start the backend: `npm run dev:backend`.
5. Start the frontend: `npm run dev:frontend`.

## Demo features

- Wallet connect / sandbox account linking
- Balance enquiry
- Transaction retrieval
- Payment initiation and confirmation
- API flow explanation section
- Safe test-mode backend stub support for sandbox-only development

## BMONI integration

The backend exposes sandbox-focused endpoints for:
- wallet/account linking
- balance enquiry
- transaction retrieval
- payment initiation
- payment status confirmation

The frontend calls these endpoints through `/api/*` wrappers.

## Notes

- The backend is designed for secure secret handling and can be extended with real BMONI sandbox credentials.
- Use `backend/.env` to store `BMONI_API_KEY`, `BMONI_CLIENT_ID`, `BMONI_CLIENT_SECRET`, and `BMONI_WEBHOOK_SECRET`.

## Webhook support

The backend includes a secure webhook handler at `/api/webhook`.
- It validates `x-bmoni-signature` using `BMONI_WEBHOOK_SECRET`
- Logs verified payment update events
- Is ready to be extended for payment reconciliation and status tracking

## Deployment

### Frontend

Deploy the `frontend` app to Vercel. The app reads the backend entrypoint from `VITE_API_BASE_URL`.
- Vercel build command: `npm run build`
- Output directory: `dist`
- Environment variable: `VITE_API_BASE_URL=https://<backend-host>`

### Backend

Recommended hosted backend: Render, Railway, or Heroku.
- Deploy the `backend` directory as a Node web service
- Build command: `npm install`
- Start command: `npm run start`
- Environment variables:
  - `BMONI_API_KEY`
  - `BMONI_API_SECRET` (if needed)
  - `BMONI_BASE_URL=https://embedded-dev.bmoni.com`
  - `BMONI_WEBHOOK_SECRET`
  - `PORT=4000`

### Vercel + Render setup

This repo is a monorepo. Use the Vercel dashboard to deploy the `frontend` folder directly, or use the root `vercel.json` file to target `frontend/package.json`.
On Vercel, set `VITE_API_BASE_URL` to the public backend service URL.

On Render, point the service to the `backend` folder and use the provided env file template.
