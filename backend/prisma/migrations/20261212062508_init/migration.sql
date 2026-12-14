-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "call_id" TEXT,
    "agent_id" TEXT,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "call_id" TEXT NOT NULL,
    "caller" TEXT,
    "queue" TEXT,
    "queued_at" TIMESTAMPTZ(3),
    "ringing_at" TIMESTAMPTZ(3),
    "answered_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" TEXT,
    "agent_id" TEXT,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "name" TEXT,
    "status" TEXT,
    "status_at" TIMESTAMPTZ(3),

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "events_run_id_idx" ON "events"("run_id");

-- CreateIndex
CREATE INDEX "events_call_id_idx" ON "events"("call_id");

-- CreateIndex
CREATE INDEX "events_agent_id_idx" ON "events"("agent_id");

-- CreateIndex
CREATE INDEX "events_occurred_at_idx" ON "events"("occurred_at");

-- CreateIndex
CREATE INDEX "events_run_id_occurred_at_idx" ON "events"("run_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "events_run_id_event_id_key" ON "events"("run_id", "event_id");

-- CreateIndex
CREATE INDEX "calls_run_id_idx" ON "calls"("run_id");

-- CreateIndex
CREATE INDEX "calls_call_id_idx" ON "calls"("call_id");

-- CreateIndex
CREATE INDEX "calls_agent_id_idx" ON "calls"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "calls_run_id_call_id_key" ON "calls"("run_id", "call_id");

-- CreateIndex
CREATE INDEX "agents_run_id_idx" ON "agents"("run_id");

-- CreateIndex
CREATE INDEX "agents_agent_id_idx" ON "agents"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agents_run_id_agent_id_key" ON "agents"("run_id", "agent_id");
