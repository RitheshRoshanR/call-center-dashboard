# AI Usage Notes

## Tools Used
- **Antigravity (Gemini)**: Used interactively across Stages 1–10 for requirements analysis, project scaffolding, Prisma schema design, TypeScript/Fastify backend modules, React + Tailwind + Recharts dashboard components, Vitest unit/integration tests, and drafting documentation.

## Two Places Where AI Output Was Incorrect or Overridden

1. **Fastify Encapsulated Plugin Error-Handler Ordering (Stage 3)**:
   - *What happened*: The initial `app.ts` setup registered `createWebhookRoutes()` *before* `app.setErrorHandler()`. Because Fastify plugins inherit the parent error handler active at registration time, invalid JSON and invalid `occurred_at` webhook payloads fell back to Fastify's default `400 Bad Request` payload instead of our centralized `INVALID_JSON` / `INVALID_TIMESTAMP` responses.
   - *Fix*: Caught immediately by `webhooks.test.ts`; moved `setNotFoundHandler` and `setErrorHandler` above route plugin registration in `backend/src/app.ts`.

2. **Arrival-Order Bias in Incremental SQL Upserts & SSE Single-Origin CORS (Stages 4 & 9)**:
   - *What happened*:
     - Stage 3 initially used incremental `INSERT ... ON CONFLICT DO UPDATE` with `>=` timestamp checks (`processor.ts`). That breaks delivery-order independence when two events share the exact same `occurred_at` millisecond and duplicates projection logic outside the domain layer.
     - Stage 6's `stream/routes.ts` initially took only `corsOrigin.split(',')[0]`, which would reject multi-origin production configurations (`localhost` + deployed frontend).
   - *Override*: Replaced `processor.ts` with advisory-locked ledger replay through `EventReducer` (`occurredAt -> lifecycle priority -> eventId`) in `EventProjectionService`, and updated `stream/routes.ts` to match `request.headers.origin` against all configured origins with `Vary: Origin`.

## One Part Substantially Rewritten / Owned Directly
- **Deterministic State Conflict Rules & Test Verification**: Explicitly defined and verified the 5-state call transition table (`waiting`, `ringing`, `in_progress`, `completed`, `abandoned`), terminal-state protection against late `call.ringing`, answered-vs-abandoned precedence (`processing.test.ts` conflicting `call.ended` resolution), `postinstall` Prisma Client generation for clean-clone reproducibility, and direct validation against unmodified `simulator/sim.mjs` across multiple seeds.
