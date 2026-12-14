# System Design — Live Call Center Dashboard

## 1. High-Level Architecture & Data Flow

```text
+-------------------+     POST /webhooks/calls      +---------------------------------------+
| Telephony Vendor  | ----------------------------> | Fastify API (Modular Monolith)        |
| (sim.mjs / Prod)  |   X-Signature: sha256=<hex>   |  1. Raw Buffer HMAC-SHA256 Check (401)|
+-------------------+                               |  2. Zod + ISO-8601 Validation (400)   |
                                                    |  3. Unknown Event Pass-Through (200)  |
+-------------------+     GET /api/stream (SSE)     |  4. EventLedger + Advisory-Locked     |
| Supervisor Browser| <---------------------------- |     Projection Replay (Tx)            |
| React + Recharts  |     GET /api/runs/:id/...     +-------------------+-------------------+
| + Tailwind + SSE  | ---------------------------->                     |
+-------------------+                                                   v
                                                    +---------------------------------------+
                                                    | PostgreSQL (Prisma ORM)               |
                                                    |  - events (source of truth ledger)    |
                                                    |  - calls  (derived projection)        |
                                                    |  - agents (derived projection)        |
                                                    +---------------------------------------+
```

**Request & streaming flow:**
1. Webhooks arrive as raw `Buffer` bytes so HMAC-SHA256 verification runs against the exact wire payload before JSON parsing.
2. Validated known events insert into `events` inside a PostgreSQL transaction using `ON CONFLICT (run_id, event_id) DO NOTHING`.
3. Newly inserted events trigger `EventProjectionService`, which acquires a transaction-scoped advisory lock per `(run_id, call_id)` or `(run_id, agent_id)`, reads that entity's event slice from `events`, reduces it deterministically via `EventReducer`, and upserts `calls` or `agents`.
4. After commit, `SseHub` coalesces bursts (80ms debounce) and pushes monotonic, serialized `snapshot` frames to clients subscribed to that `run_id`.

---

## 2. Low-Level Design

### Data Model
- **`events` (Source of Truth)**: `id`, `event_id`, `run_id`, `type`, `occurred_at` (`TIMESTAMPTZ(3)`), `call_id`, `agent_id`, `payload` (`JSONB`), `created_at`.
  - Unique constraint `(run_id, event_id)` guarantees idempotency within a run while isolating identical event IDs across runs.
  - Composite indexes on `(run_id, occurred_at)`, `(run_id, call_id)`, and `(run_id, agent_id)`.
- **`calls` (Derived Projection)**: `id`, `run_id`, `call_id`, `caller`, `queue`, `queued_at`, `ringing_at`, `answered_at`, `ended_at`, `end_reason`, `agent_id`, unique `(run_id, call_id)`.
- **`agents` (Derived Projection)**: `id`, `run_id`, `agent_id`, `name`, `status` (nullable), `status_at`, unique `(run_id, agent_id)`. Leaving `status` nullable—and never materializing agents from `call.answered`—ensures unannounced agents are excluded from `agents` metrics.

### Idempotency, Out-of-Order Handling & Deterministic Tie-Breaking
- **Idempotency**: Using `INSERT ... ON CONFLICT DO NOTHING RETURNING id` prevents PostgreSQL transaction abortion on concurrent duplicate webhooks (unlike catching `23505` inside a transaction) and skips re-projection when `0` rows return.
- **Deterministic Ordering**: `EventReducer` sorts an entity's events strictly by:
  1. `occurred_at` ascending (vendor clock, never `created_at` / `received_at`)
  2. Semantic lifecycle priority (`call.queued: 1 < call.ringing: 2 < call.answered: 3 < call.ended: 4`)
  3. `event_id` ascending (UTF-16 code-unit order)
- **Limitation**: If a vendor emits two same-type events (such as two `agent.status_changed` events) in the exact same millisecond without a monotonic sequence field, opaque `event_id` tie-breaking guarantees delivery-order independence across all permutations, but lexicographical order (`"e10" < "e2"`) may not reflect true sub-millisecond causal order.

### Call State Machine & Conflict Rules
Explicit states: `waiting`, `ringing`, `in_progress`, `completed`, `abandoned`.
- `waiting` -> `ringing | in_progress | completed | abandoned`
- `ringing` -> `in_progress | completed | abandoned`
- `in_progress` -> `completed`
- `completed`, `abandoned` -> terminal (no outbound transitions)

Conflicts handled explicitly:
- **`call.ringing` after terminal/answered (`late_after_end`)**: Ignored once `in_progress`, `completed`, or `abandoned`; terminal states cannot regress.
- **Missing `call.ringing` (`skipped_ringing`)**: `waiting -> in_progress` is directly valid.
- **Missing `call.queued`**: `call.answered` transitions directly to `in_progress` with `queued_at = null` (excluded from `avg_wait_seconds`, counted outside 20s SLA).
- **Abandoned vs. Answered**: `call.ended(abandoned)` without `call.answered` enters `abandoned` (`answered_at = null`); an already-answered call receiving a conflicting `abandoned` end event resolves to `completed` so answered calls remain counted as answered.
- **Simulated Clock**: Open call wait durations in dashboard snapshots use `MAX(occurred_at)` for the selected `run_id`, never `Date.now()`.

---

## 3. Three Technical Trade-Offs

1. **Modular Monolith + Synchronous Ledger Projection vs. Async Queue Workers**
   - *Choice*: Persist and reduce synchronously inside the webhook HTTP transaction.
   - *Why*: Eliminates queue/broker operational complexity, meets the 3s webhook timeout easily (~3–10ms per request), and guarantees `GET /api/stats` is immediately consistent right after `sim.mjs` finishes delivery.
2. **PostgreSQL Advisory-Locked Entity Replay vs. Incremental `ON CONFLICT` Column Upserts**
   - *Choice*: Lock `(run_id, call_id)` / `(run_id, agent_id)` with `pg_advisory_xact_lock` and reduce that entity's 1–5 events from `events`.
   - *Why*: Eliminates arrival-order bias on equal `occurred_at` timestamps (`>=` bugs) and makes `events` truly the single source of truth (`rebuildRunProjections` can regenerate everything). Trade-off: an extra small indexed `SELECT` per webhook.
3. **Server-Sent Events (SSE) with Snapshot Pushes vs. WebSockets**
   - *Choice*: Unidirectional SSE with debounced `snapshot` events and REST re-fetch on reconnect.
   - *Why*: Supervisor dashboards only need server-to-client updates; SSE uses standard HTTP, reconnects natively in browsers, and sending full snapshots avoids missed-delta corruption on network drops.

---

## 4. Known Limitations & Two-Day Roadmap

- **Known limitations**: Single-node in-memory `SseHub` (multi-instance backend requires Redis pub/sub for SSE fanout); per-entity replay assumes bounded events per call/agent; unauthenticated dashboard read endpoints (`/api/*`).
- **With two more days**:
  1. Add Redis/Valkey pub/sub for horizontal backend SSE fanout and rate limiting on `/webhooks/calls`.
  2. Add supervisor auth (JWT/session) + Playwright end-to-end browser CI tests for SSE drop/recovery.
  3. Add queue-level drilldowns and configurable per-queue SLA targets.

---

## 5. Scaling to 10,000 Customer Accounts at 5,000 Events/Second

To scale this architecture from single-tenant bursts to **10,000 tenants and 5,000 events/s**:
1. **Multi-Tenancy & Auth**: Add `tenant_id` to all tables and partition keys; resolve per-tenant `webhook_secret` from a cached secrets store (Redis + KMS) keyed by route/header, and enforce tenant isolation via PostgreSQL Row-Level Security or application-scoped queries.
2. **Decoupled Ingestion Tier**: Stateless Fastify edge nodes verify HMAC-SHA256, validate envelopes, publish to a partitioned message log (**Kafka / Redpanda** keyed by `(tenant_id, call_id)` or `(tenant_id, agent_id)`), and return `202 Accepted` in < 5ms. Partitioning by entity key preserves per-entity locality without distributed advisory locks.
3. **Stateful Stream Processing & Storage**:
   - Consumer workers (or Flink / Kafka Streams) deduplicate via a fast cache + partitioned PostgreSQL (`HASH(tenant_id)` or **Citus** / **TimescaleDB** hypertables on `events` with retention/archival to S3 Parquet).
   - Maintain pre-aggregated per-minute/per-run rollup counters and hot active-call/agent state in **PostgreSQL + Redis** so `GET /api/stats` reads O(1) rollups instead of scanning raw call rows.
4. **Horizontal SSE Fanout**: Workers publish lightweight `tenant_id:run_id` invalidations to **Redis Pub/Sub**, and dedicated stateless SSE gateway nodes serve tens of thousands of concurrent supervisor `EventSource` connections with coalesced snapshot pushes.
