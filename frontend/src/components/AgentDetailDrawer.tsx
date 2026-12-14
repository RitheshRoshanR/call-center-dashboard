import { useEffect } from 'react';
import { ChevronRight, Phone, X } from 'lucide-react';
import type { DashboardAgentItem, DashboardCallItem } from '../types/dashboard';
import { formatIsoTimestamp, formatWaitSeconds } from '../utils/formatters';
import { AgentStatusBadge, CallStatusBadge } from './StatusBadge';
import { Button } from './ui/Button';

interface AgentDetailDrawerProps {
  agent: DashboardAgentItem | null;
  calls: DashboardCallItem[];
  onSelectCall: (call: DashboardCallItem) => void;
  onClose: () => void;
}

export function AgentDetailDrawer({
  agent,
  calls,
  onSelectCall,
  onClose,
}: AgentDetailDrawerProps) {
  useEffect(() => {
    if (!agent) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [agent, onClose]);

  if (!agent) {
    return null;
  }

  const agentCalls = calls.filter((c) => c.agent_id === agent.agent_id);
  const activeCall = agentCalls.find((c) => c.status === 'in_progress') ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Agent details for ${agent.name ?? agent.agent_id}`}
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0E1117] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h3 className="truncate text-sm font-semibold text-zinc-100">
                {agent.name ?? agent.agent_id}
              </h3>
              <AgentStatusBadge status={agent.status} />
            </div>
            <p className="mt-1 font-mono text-xs text-zinc-400">
              {agent.agent_id}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close agent details"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-white/[0.06] bg-[#11141B] px-5 py-3.5 text-xs">
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-500">
              Status Updated
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-200">
              {formatIsoTimestamp(agent.status_at)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-500">
              Calls Handled (Run)
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-200">
              {agentCalls.length}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeCall && (
            <div className="rounded-lg border border-sky-500/25 bg-sky-500/[0.07] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-sky-300">
                  Active Call
                </span>
                <CallStatusBadge status={activeCall.status} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-mono text-zinc-100">
                    {activeCall.caller ?? activeCall.call_id}
                  </div>
                  <div className="font-mono text-[11px] text-zinc-400">
                    {activeCall.call_id} · {activeCall.queue ?? '—'}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onSelectCall(activeCall);
                  }}
                >
                  Timeline
                </Button>
              </div>
            </div>
          )}

          <div>
            <h4 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
              Assigned Calls in Run
            </h4>

            {agentCalls.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] py-8 text-xs text-zinc-500">
                <Phone className="h-4 w-4 text-zinc-600" />
                <span>No calls assigned to this agent in this run</span>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#11141B]">
                {agentCalls.map((call) => (
                  <button
                    key={call.call_id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectCall(call);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-zinc-200">
                        {call.caller ?? call.call_id}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                        {call.call_id} · wait {formatWaitSeconds(call.wait_seconds)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <CallStatusBadge status={call.status} />
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
