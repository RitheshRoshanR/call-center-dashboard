export type CallState = 'waiting' | 'ringing' | 'in_progress' | 'completed' | 'abandoned';

export type AgentStatus = 'available' | 'on_call' | 'break' | 'offline';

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

export interface RunSummary {
  run_id: string;
  total_calls: number;
  event_count: number;
  latest_occurred_at: string | null;
  last_received_at: string;
}

export interface DashboardCallItem {
  call_id: string;
  caller: string | null;
  queue: string | null;
  status: CallState;
  agent_id: string | null;
  agent_name: string | null;
  queued_at: string | null;
  ringing_at: string | null;
  answered_at: string | null;
  ended_at: string | null;
  end_reason: 'completed' | 'abandoned' | null;
  wait_seconds: number | null;
}

export interface DashboardAgentItem {
  agent_id: string;
  name: string | null;
  status: AgentStatus;
  status_at: string | null;
}

export interface SlaTrendPoint {
  index: number;
  label: string;
  occurred_at: string;
  sla_percent: number;
  avg_wait_seconds: number;
  offered_calls: number;
}

export interface RunDashboardSnapshot {
  run_id: string;
  simulated_now: string | null;
  sla_target_seconds: number;
  sla_alert_threshold_percent: number;
  stats: RunStats;
  waiting_calls: DashboardCallItem[];
  recent_calls: DashboardCallItem[];
  agents: DashboardAgentItem[];
  sla_trend: SlaTrendPoint[];
}

export interface CallTimelineEvent {
  event_id: string;
  run_id: string;
  type: string;
  occurred_at: string;
  call_id: string | null;
  agent_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';
