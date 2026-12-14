import type { AgentStatus, CallState } from '../types/dashboard';
import { Badge, type BadgeTone } from './ui/Badge';

const CALL_STATUS_META: Record<CallState, { label: string; tone: BadgeTone; pulse?: boolean }> = {
  waiting: { label: 'Waiting', tone: 'warning' },
  ringing: { label: 'Ringing', tone: 'violet', pulse: true },
  in_progress: { label: 'In Progress', tone: 'info', pulse: true },
  completed: { label: 'Completed', tone: 'success' },
  abandoned: { label: 'Abandoned', tone: 'danger' },
};

const AGENT_STATUS_META: Record<AgentStatus, { label: string; tone: BadgeTone }> = {
  available: { label: 'Available', tone: 'success' },
  on_call: { label: 'On Call', tone: 'info' },
  break: { label: 'Break', tone: 'warning' },
  offline: { label: 'Offline', tone: 'neutral' },
};

export function CallStatusBadge({ status }: { status: CallState }) {
  const meta = CALL_STATUS_META[status];
  return (
    <Badge tone={meta.tone} dot pulse={meta.pulse}>
      {meta.label}
    </Badge>
  );
}

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const meta = AGENT_STATUS_META[status];
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}
