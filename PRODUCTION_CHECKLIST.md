# Production Deployment Checklist & Guide

This project is pre-configured for zero-cost free-tier deployment using **Render** (Blueprint in `render.yaml`) or **Render/Railway + Neon PostgreSQL + Vercel** (`frontend/vercel.json`, `backend/Dockerfile`).

> **Important:** Keep the deployment running for at least **10 days** after submission. Never commit real secrets (`WEBHOOK_SECRET`, `DATABASE_URL`) to the repository.

---

## 1. Environment Variable Matrix

### Backend (`call-center-backend`)

| Variable | Required | Production Value / Example | Notes |
|---|---|---|---|
| `NODE_ENV` | Yes | `production` | Enables JSON Pino logging |
| `PORT` | Yes | `10000` (or platform-injected) | Fastify listens on `HOST:PORT` |
| `HOST` | Yes | `0.0.0.0` | Required for container/PaaS ingress |
| `LOG_LEVEL` | No | `info` | `fatal\|error\|warn\|info\|debug\|trace` |
| `DATABASE_URL` | Yes | `postgresql://user:pass@host/db?sslmode=require` | Hosted PostgreSQL (Render Postgres / Neon / Supabase) |
| `WEBHOOK_SECRET` | Yes | `openssl rand -hex 32` | Shared HMAC secret; send in assignment email, never commit |
| `ADMIN_API_TOKEN` | No | `openssl rand -hex 24` | Optional Bearer token to enable `DELETE /api/runs` (disabled when unset) |
| `CORS_ORIGIN` | Yes | `https://your-dashboard.vercel.app` | Comma-separated allowed origins (used by REST & SSE) |
| `SLA_TARGET_SECONDS` | No | `20` | Assignment SLA contract (`<= 20s`) |
| `SLA_ALERT_THRESHOLD_PERCENT` | No | `80` | Dashboard SLA alert banner threshold |

### Frontend (`call-center-frontend`)

| Variable | Required | Production Value / Example | Notes |
|---|---|---|---|
| `VITE_API_BASE_URL` | Yes | `https://your-backend.onrender.com` | Public URL of deployed Fastify backend (no trailing slash) |

---

## 2. Pre-Deployment Checklist

- [ ] Hosted PostgreSQL provisioned with persistent storage (e.g., Render PostgreSQL free/starter, Neon, or Supabase).
- [ ] `WEBHOOK_SECRET` generated securely (`openssl rand -hex 32`) and set only in host environment settings.
- [ ] `DATABASE_URL` configured in backend environment with TLS (`sslmode=require`).
- [ ] Production migrations run automatically via `npm run start:prod` (`prisma migrate deploy && node dist/server.js`).
- [ ] `CORS_ORIGIN` set to the exact deployed frontend origin (`https://...`).
- [ ] `VITE_API_BASE_URL` set in frontend build environment to the exact deployed backend origin (`https://...`).
- [ ] Health check configured on `GET /health` (returns `200` when PostgreSQL is connected, `503` otherwise).

---

## 3. Deployment Instructions (Free-Tier Option A: Render Blueprint)

1. Push the repository (`call-center-dashboard`) to GitHub (keeping real commit history).
2. In Render Dashboard: **New -> Blueprint** -> select your GitHub repository (`render.yaml` is auto-detected).
3. When prompted for `sync: false` variables:
   - On `call-center-backend`: set `WEBHOOK_SECRET` (generated secret) and `CORS_ORIGIN` (the Render static site URL `https://<your-frontend>.onrender.com`, update after first deploy if needed).
   - On `call-center-frontend`: set `VITE_API_BASE_URL` to `https://<your-backend>.onrender.com` and trigger a frontend redeploy so Vite bakes the URL into `dist/`.

## 4. Alternative Free-Tier Split (Neon PostgreSQL + Render Backend + Vercel Frontend)

1. **PostgreSQL**: Create a free Neon project (`neon.tech`) and copy the pooled/direct `DATABASE_URL`.
2. **Backend (Render Web Service or `backend/Dockerfile`)**:
   - Root Directory: `backend`
   - Build Command: `npm ci && npx prisma generate && npm run build`
   - Start Command: `npm run start:prod`
   - Health Check Path: `/health`
   - Set `NODE_ENV=production`, `DATABASE_URL`, `WEBHOOK_SECRET`, `CORS_ORIGIN`.
3. **Frontend (Vercel)**:
   - Root Directory: `frontend` (`vercel.json` handles SPA rewrites)
   - Build Command: `npm run build`, Output Directory: `dist`
   - Set `VITE_API_BASE_URL=https://<your-backend>.onrender.com`.

---

## 5. Post-Deployment Verification Commands

Replace `<BACKEND_URL>`, `<FRONTEND_URL>`, and `<WEBHOOK_SECRET>` with your live values:

1. **Health & DB connectivity:**
   ```bash
   curl -i <BACKEND_URL>/health
   ```
2. **SSE stream & CORS check:**
   ```bash
   curl -N -i -H "Origin: <FRONTEND_URL>" "<BACKEND_URL>/api/stream?run_id=smoke-check"
   ```
3. **Full simulator validation against public deployment:**
   ```bash
   node simulator/sim.mjs \
     --url <BACKEND_URL>/webhooks/calls \
     --secret <WEBHOOK_SECRET> \
     --pack all
   ```
4. **Live dashboard check:**
   Open `<FRONTEND_URL>` while running `--rate 3`:
   ```bash
   node simulator/sim.mjs \
     --url <BACKEND_URL>/webhooks/calls \
     --secret <WEBHOOK_SECRET> \
     --pack clean --rate 3
   ```
   Verify `SSE Live` status, live KPI updates, waiting durations, agent statuses, and call timelines.
