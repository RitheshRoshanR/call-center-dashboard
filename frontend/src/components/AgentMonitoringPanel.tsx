import { useState } from 'react';
import { Users } from 'lucide-react';
import type {
  AgentStatus,
  AgentStatusCounts,
  DashboardAgentItem,
  DashboardCallItem,
} from '../types/dashboard';
import { formatUtcTime } from '../utils/formatters';
import { AgentStatusBadge } from './StatusBadge';
import { Panel, PanelBody, PanelHeader } from './ui/Panel';
import { SegmentedControl } from './ui/SegmentedControl';

interface AgentMonitoringPanelProps {
  counts: AgentStatusCounts;
  agents: DashboardAgentItem[];
  activeCalls?: DashboardCallItem[];
  onSelectAgent?: (agent: DashboardAgentItem) => void;
}

type AgentFilter = 'all' | AgentStatus;

function initialsFor(label: string): string {
  const parts = label.trim().split(/[\s-_]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return label.slice(0, 2).toUpperCase();
}

export function AgentMonitoringPanel({
  counts,
  agents,
  activeCalls = [],
  onSelectAgent,
}: AgentMonitoringPanelProps) {
  const [filter, setFilter] = useState<AgentFilter>('all');

  const activeCallByAgent = new Map<string, DashboardCallItem>();
  for (const call of activeCalls) {
    if (call.status === 'in_progress' && call.agent_id) {
      activeCallByAgent.set(call.agent_id, call);
    }
  }

  const totalAgents =
    counts.available + counts.on_call + counts.break + counts.offline;
  const pct = (n: number) => (totalAgents > 0 ? `${(100 * n) / totalAgents}%` : '0%');

  const filteredAgents =
    filter === 'all' ? agents : agents.filter((a) => a.status === filter);

  return (
    <Panel className="flex flex-col lg:col-span-5">
      <PanelHeader
        title="Agent Roster"
        subtitle="Latest status_changed per announced agent"
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B0D13] px-2.5 py-1 font-mono text-xs tabular-nums text-zinc-300">
            <Users className="h-3.5 w-3.5 text-zinc-400" />
            {totalAgents}
          </span>
        }
      />

      <PanelBody className="flex flex-1 flex-col gap-3.5">
        <div className="grid grid-cols-4 gap-2">
          {[
            { label: 'Available', value: counts.available, color: 'text-emerald-400' },
            { label: 'On Call', value: counts.on_call, color: 'text-sky-400' },
            { label: 'Break', value: counts.break, color: 'text-amber-400' },
            { label: 'Offline', value: counts.offline, color: 'text-zinc-400' },
          ].map((b) => (
            <div
              key={b.label}
              className="rounded-lg border border-white/[0.06] bg-[#0B0D13] px-2.5 py-2"
            >
              <div className={`font-mono text-lg font-semibold tabular-nums ${b.color}`}>
                {b.value}
              </div>
              <div className="text-[11px] text-zinc-500">{b.label}</div>
            </div>
          ))}
        </div>

        {/* Stacked capacity bar */}
        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
          <div className="bg-emerald-500 transition-all duration-300" style={{ width: pct(counts.available) }} />
          <div className="bg-sky-500 transition-all duration-300" style={{ width: pct(counts.on_call) }} />
          <div className="bg-amber-500 transition-all duration-300" style={{ width: pct(counts.break) }} />
          <div className="bg-zinc-600 transition-all duration-300" style={{ width: pct(counts.offline) }} />
        </div>

        <SegmentedControl
          ariaLabel="Filter agents by status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', count: agents.length },
            { value: 'available', label: 'Avail', count: counts.available },
            { value: 'on_call', label: 'Call', count: counts.on_call },
            { value: 'break', label: 'Break', count: counts.break },
            { value: 'offline', label: 'Off', count: counts.offline },
          ]}
        />

        <div className="flex-1 overflow-y-auto max-h-48 divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0B0D13]">
          {filteredAgents.length === 0 ? (
            <div className="flex h-36 items-center justify-center px-4 text-center text-xs text-zinc-500">
              {agents.length === 0
                ? 'No announced agents in this run'
                : 'No agents match the selected status'}
            </div>
          ) : (
            filteredAgents.map((agent) => {
              const displayName = agent.name ?? agent.agent_id;
              const currentCall = activeCallByAgent.get(agent.agent_id);
              return (
                <button
                  key={agent.agent_id}
                  type="button"
                  onClick={() => onSelectAgent?.(agent)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.05] focus-visible:outline-none"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#171B24] font-mono text-[10px] font-semibold text-zinc-300">
                      {initialsFor(displayName)}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-zinc-200">
                        {displayName}
                      </div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {agent.agent_id} · {formatUtcTime(agent.status_at)}
                        {currentCall && (
                          <span className="text-sky-300">
                            {' · '}on {currentCall.caller ?? currentCall.call_id}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <AgentStatusBadge status={agent.status} />
                </button>
              );
            })
          )}
        </div>
      </PanelBody>
    </Panel>
  );
}
