export type CallState = 'waiting' | 'ringing' | 'in_progress' | 'completed' | 'abandoned';

export type AgentStatus = 'available' | 'on_call' | 'break' | 'offline';

export type EndReason = 'completed' | 'abandoned';

export interface StoredEventRecord {
  eventId: string;
  runId: string;
  type: string;
  occurredAt: Date;
  callId: string | null;
  agentId: string | null;
  payload: Record<string, unknown>;
}

export interface CallProjection {
  runId: string;
  callId: string;
  state: CallState;
  caller: string | null;
  queue: string | null;
  queuedAt: Date | null;
  ringingAt: Date | null;
  answeredAt: Date | null;
  endedAt: Date | null;
  endReason: EndReason | null;
  agentId: string | null;
}

export interface AgentProjection {
  runId: string;
  agentId: string;
  name: string | null;
  status: AgentStatus | null;
  statusAt: Date | null;
}
