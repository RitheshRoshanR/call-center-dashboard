-- CreateIndex
CREATE INDEX "events_run_id_call_id_idx" ON "events"("run_id", "call_id");

-- CreateIndex
CREATE INDEX "events_run_id_agent_id_idx" ON "events"("run_id", "agent_id");
