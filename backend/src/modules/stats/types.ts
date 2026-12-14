export interface AgentStatusCounts {
  available: number;
  on_call: number;
  break: number;
  offline: number;
}

export interface RunStats {
  total_calls: number;
  answered: number;
  abandoned: number;
  in_progress: number;
  waiting: number;
  avg_wait_seconds: number;
  sla_percent: number;
  agents: AgentStatusCounts;
}

export interface CallStatsRow {
  queuedAt: Date | null;
  answeredAt: Date | null;
  endedAt: Date | null;
  endReason: string | null;
}

export interface AgentStatsRow {
  status: string | null;
}
