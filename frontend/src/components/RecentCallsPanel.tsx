import { useState } from 'react';
import { ChevronRight, History } from 'lucide-react';
import type { CallState, DashboardCallItem } from '../types/dashboard';
import { formatWaitSeconds } from '../utils/formatters';
import { CallStatusBadge } from './StatusBadge';
import { Panel, PanelBody, PanelHeader } from './ui/Panel';
import { SearchInput } from './ui/SearchInput';
import { SegmentedControl } from './ui/SegmentedControl';

interface RecentCallsPanelProps {
  calls: DashboardCallItem[];
  onSelectCall: (call: DashboardCallItem) => void;
}

type StatusFilter = 'all' | CallState;

export function RecentCallsPanel({ calls, onSelectCall }: RecentCallsPanelProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();

  const statusCounts = calls.reduce(
    (acc, call) => {
      acc[call.status] = (acc[call.status] ?? 0) + 1;
      return acc;
    },
    {} as Partial<Record<CallState, number>>,
  );

  const filteredCalls = calls.filter((call) => {
    if (filter !== 'all' && call.status !== filter) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      call.call_id.toLowerCase().includes(normalizedQuery) ||
      (call.caller ?? '').toLowerCase().includes(normalizedQuery) ||
      (call.agent_name ?? call.agent_id ?? '').toLowerCase().includes(normalizedQuery) ||
      (call.queue ?? '').toLowerCase().includes(normalizedQuery)
    );
  });

  return (
    <Panel className="w-full min-w-0 lg:col-span-7">
      <PanelHeader
        title="Recent Calls"
        subtitle="Click or press Enter on any call to inspect its event ledger"
        actions={
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Filter caller, call ID, agent..."
            aria-label="Filter recent calls"
            className="w-full sm:w-52"
          />
        }
      />

      <div className="border-b border-white/[0.06] px-5 py-2.5">
        <SegmentedControl
          ariaLabel="Filter recent calls by status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', count: calls.length },
            { value: 'waiting', label: 'Waiting', count: statusCounts.waiting ?? 0 },
            { value: 'ringing', label: 'Ringing', count: statusCounts.ringing ?? 0 },
            { value: 'in_progress', label: 'In Progress', count: statusCounts.in_progress ?? 0 },
            { value: 'completed', label: 'Completed', count: statusCounts.completed ?? 0 },
            { value: 'abandoned', label: 'Abandoned', count: statusCounts.abandoned ?? 0 },
          ]}
        />
      </div>

      <PanelBody className="p-0">
        <div className="h-[340px] w-full overflow-hidden">
          {filteredCalls.length === 0 ? (
            <div className="flex h-full items-center justify-center p-5">
              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] text-xs text-zinc-500">
                <History className="h-4 w-4 text-zinc-600" />
                <span>No calls match the current filter</span>
              </div>
            </div>
          ) : (
            <div className="h-full w-full overflow-x-auto overflow-y-auto">
              <table className="w-full min-w-[540px] table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-[34%]" />
                  <col className="w-[19%]" />
                  <col className="w-[17%]" />
                  <col className="w-[15%]" />
                  <col className="w-[15%]" />
                </colgroup>
                <thead className="sticky top-0 z-10 border-b border-white/[0.06] bg-[#11141B]">
                  <tr className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
                    <th className="py-2.5 pl-5 pr-3">Caller</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 pr-3">Agent</th>
                    <th className="py-2.5 pr-3">Queue</th>
                    <th className="py-2.5 pl-3 pr-5 text-right">Wait</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredCalls.map((call) => (
                    <tr
                      key={call.call_id}
                      tabIndex={0}
                      onClick={() => onSelectCall(call)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectCall(call);
                        }
                      }}
                      className="group cursor-pointer transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.05] focus-visible:outline-none"
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="truncate font-mono text-zinc-200">
                          {call.caller ?? 'Unknown'}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          {call.call_id}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <CallStatusBadge status={call.status} />
                      </td>
                      <td className="truncate py-2.5 pr-3 text-zinc-300">
                        {call.agent_name ?? call.agent_id ?? '—'}
                      </td>
                      <td className="truncate py-2.5 pr-3 text-zinc-300">
                        {call.queue ?? '—'}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums text-zinc-200">
                        <span className="inline-flex items-center gap-1.5">
                          {formatWaitSeconds(call.wait_seconds)}
                          <ChevronRight className="h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </PanelBody>
    </Panel>
  );
}
