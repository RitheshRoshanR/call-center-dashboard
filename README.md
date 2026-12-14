# Live Call Center Dashboard

Real-time telephony webhook ingestion service and supervisor monitoring dashboard. Receives signed call and agent lifecycle webhooks, reconstructs deterministic state from an append-only PostgreSQL event ledger, computes SLA and queue statistics, and streams live updates to the browser via Server-Sent Events (SSE).

---

## Architecture Overview

- **Backend (`backend/`)**: Node.js + TypeScript + Fastify modular monolith
  - `POST /webhooks/calls`: Raw-body HMAC-SHA256 verification (`401`), strict Zod + ISO-8601 validation (`400`), unknown event pass-through (`200`), and atomic `(run_id, event_id)` deduplication.
  - **Deterministic Event Engine**: `EventReducer`, `CallStateService`, `AgentStateService`, and `EventProjectionService` reconstruct `calls` and `agents` projections from the `events` ledger under transaction-scoped PostgreSQL advisory locks (`occurredAt ASC -> lifecycle priority -> eventId ASC`).
  - `GET /api/stats?run_id=<run_id>`: Exact contract metrics (`20.000s` vs `20.001s` SLA boundary via PostgreSQL `make_interval`, missing `call.queued` handling, unannounced agent exclusion).
  - `GET /api/runs`, `GET /api/runs/:runId/dashboard`, `GET /api/runs/:runId/calls/:callId/events`: Run history, simulated-clock dashboard snapshots, and call event timelines.
  - `GET /api/stream?run_id=<run_id>`: SSE hub with initial snapshots, debounced live updates, monotonic `id:` sequence numbers, stale-projection guards, and heartbeats.
- **Database (`PostgreSQL 16` + `Prisma ORM`)**: `events` (source of truth), `calls` (derived projection), and `agents` (derived projection).
- **Frontend (`frontend/`)**: React + TypeScript + Vite + Tailwind CSS + Recharts + Lucide React. Connects via `EventSource` with automatic reconnect recovery, snapshot deduplication, SLA alerting, and call timeline inspection.

---

## Prerequisites

- **Node.js**: `>= 22.0.0` (tested on Node `v24.11.1`, `npm 11.6.2`)
- **Docker & Docker Compose**: Docker Compose v2+ (`docker compose up -d --wait postgres`), *or* a local PostgreSQL 16+ instance matching `DATABASE_URL` in `.env`

---

## Local Setup & Start (5 Commands)

From the repository root (`call-center-dashboard/`):

```bash
# 1. Create local environment file from template
cp .env.example .env

# 2. Start local PostgreSQL and wait until ready (no external account needed)
docker compose up -d --wait postgres

# 3. Install dependencies (automatically runs prisma generate via postinstall)
npm --prefix backend install && npm --prefix frontend install

# 4. Load .env and apply PostgreSQL migrations
set -a && . ./.env && set +a && npm --prefix backend run prisma:migrate:deploy

# 5. Start backend (port 3001) and frontend (port 5173)
npm --prefix backend run dev & npm --prefix frontend run dev
```

*(Alternatively, run `npm --prefix backend run dev` and `npm --prefix frontend run dev` in two separate terminals.)*

---

## Local URLs

| Service / Endpoint | URL |
|---|---|
| **Dashboard UI** | `http://localhost:5173` |
| **Webhook Endpoint** | `http://localhost:3001/webhooks/calls` |
| **Stats Endpoint** | `http://localhost:3001/api/stats?run_id=<run_id>` |
| **SSE Stream** | `http://localhost:3001/api/stream?run_id=<run_id>` |
| **Health Check** | `http://localhost:3001/health` |

---

## Environment Variables

All required variables are documented in [`.env.example`](.env.example). **Never commit `.env` or real secrets.**

| Variable | Description | Sample / Default Value (`.env.example`) |
|---|---|---|
| `NODE_ENV` | Runtime mode (`development\|test\|production`) | `development` |
| `PORT` | Backend HTTP port | `3001` |
| `HOST` | Backend bind address | `0.0.0.0` |
| `LOG_LEVEL` | Pino log level | `info` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:postgres@localhost:5432/call_center` |
| `DB_CONNECTION_LIMIT` | Prisma PostgreSQL connection pool cap | `10` |
| `DB_POOL_TIMEOUT_SECONDS` | Prisma pool checkout timeout (seconds) | `10` |
| `WEBHOOK_SECRET` | **Shared secret** for `X-Signature: sha256=<hex>` verification | `dev-webhook-secret-change-in-prod` |
| `ADMIN_API_TOKEN` | Optional Bearer token authorizing `DELETE /api/runs` (disabled when unset) | *(unset)* |
| `BODY_LIMIT_BYTES` | Maximum request payload size in bytes | `262144` |
| `REQUEST_TIMEOUT_MS` | Fastify HTTP request timeout (ms) | `15000` |
| `CONNECTION_TIMEOUT_MS` | Fastify HTTP connection idle timeout (ms) | `15000` |
| `RATE_LIMIT_WINDOW_MS` | Fixed-window rate limit interval (ms) | `60000` |
| `RATE_LIMIT_WEBHOOK_MAX` | Max requests per IP per window on `/webhooks/*` | `2000` |
| `RATE_LIMIT_API_MAX` | Max requests per IP per window on `/api/*` | `600` |
| `CORS_ORIGIN` | Allowed frontend origin(s), comma-separated | `http://localhost:5173` |
| `SLA_TARGET_SECONDS` | SLA answer threshold in seconds | `20` |
| `SLA_ALERT_THRESHOLD_PERCENT` | Dashboard alert threshold percentage | `80` |
| `VITE_API_BASE_URL` | Backend base URL used by Vite builds | `http://localhost:3001` |

---

## Database & Migration Commands

Load `.env` before running Prisma CLI commands from the repository root:

```bash
set -a && . ./.env && set +a
npm --prefix backend run prisma:migrate:deploy   # Apply committed migrations
npm --prefix backend run prisma:status           # Check migration status
npm --prefix backend run prisma:generate         # Regenerate Prisma Client
```

---

## Running Tests

```bash
# Backend: TypeScript check, build, and Vitest integration/unit suite (8 files, 43 tests)
npm --prefix backend run typecheck
npm --prefix backend run build
npm --prefix backend test

# Frontend: TypeScript check, Vite production build, and Vitest UI/hook suite (5 files, 15 tests)
npm --prefix frontend run build
npm --prefix frontend test
```

---

## Running the Simulator

With the backend running locally on `http://localhost:3001`:

```bash
# List all 10 scenarios
node simulator/sim.mjs --list

# Run clean pack, messy pack, or all checks
node simulator/sim.mjs --url http://localhost:3001/webhooks/calls --secret dev-webhook-secret-change-in-prod --pack clean
node simulator/sim.mjs --url http://localhost:3001/webhooks/calls --secret dev-webhook-secret-change-in-prod --pack messy
node simulator/sim.mjs --url http://localhost:3001/webhooks/calls --secret dev-webhook-secret-change-in-prod --pack all

# Watch the live dashboard update in real time at 3 events/sec
node simulator/sim.mjs --url http://localhost:3001/webhooks/calls --secret dev-webhook-secret-change-in-prod --pack clean --rate 3
```

---

## Deployment

Free-tier deployment manifests and instructions are included in:
- [`render.yaml`](render.yaml) — Render Blueprint (managed PostgreSQL + Node backend + static frontend)
- [`backend/Dockerfile`](backend/Dockerfile) — Multi-stage container running `prisma migrate deploy && node dist/server.js`
- [`frontend/vercel.json`](frontend/vercel.json) — SPA fallback rewrites for Vercel
- [`PRODUCTION_CHECKLIST.md`](PRODUCTION_CHECKLIST.md) — Environment matrix, deployment steps, and post-deploy verification commands

*(Note: Public hosting requires signing into your Render/Vercel/Neon account; local execution requires no external accounts.)*

---

## Time Spent

Approximately **2 hours 35 minutes** active development time (went ~35 minutes over the 2-hour target): ~1 hour 30 minutes for the core backend/PostgreSQL/SSE dashboard MVP and initial simulator verification, followed by ~1 hour 5 minutes for UI/UX enhancements (command palette, navigation tabs, skeleton states) and production-readiness security/performance hardening.
