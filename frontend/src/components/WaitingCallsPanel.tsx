import { ChevronRight, Clock, PhoneIncoming } from 'lucide-react';
import type { DashboardCallItem } from '../types/dashboard';
import { formatWaitSeconds } from '../utils/formatters';
import { CallStatusBadge } from './StatusBadge';
import { Badge } from './ui/Badge';
import { Panel, PanelBody, PanelHeader } from './ui/Panel';

interface WaitingCallsPanelProps {
  calls: DashboardCallItem[];
  slaTargetSeconds: number;
  onSelectCall: (call: DashboardCallItem) => void;
}

export function WaitingCallsPanel({
  calls,
  slaTargetSeconds,
  onSelectCall,
}: WaitingCallsPanelProps) {
  return (
    <Panel className="lg:col-span-5">
      <PanelHeader
        title="Waiting Queue"
        subtitle="Live wait time against run's simulated clock"
        actions={
          <Badge tone={calls.length > 0 ? 'warning' : 'neutral'}>
            <Clock className="h-3 w-3" />
            <span className="font-mono tabular-nums">{calls.length} queued</span>
          </Badge>
        }
      />

      <PanelBody className="p-0">
        {calls.length === 0 ? (
          <div className="m-5 flex h-44 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] text-xs text-zinc-500">
            <PhoneIncoming className="h-4 w-4 text-zinc-600" />
            <span>Queue is clear — no callers waiting</span>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.06] bg-[#11141B]">
                <tr className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
                  <th className="py-2.5 pl-5 pr-3">Caller</th>
                  <th className="py-2.5 pr-3">Queue</th>
                  <th className="py-2.5 pr-3">Wait</th>
                  <th className="py-2.5 pr-3">Agent</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {calls.map((call) => {
                  const overSla = (call.wait_seconds ?? 0) > slaTargetSeconds;
                  return (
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
                      <td className="py-2.5 pl-5 pr-3 font-mono text-zinc-200">
                        {call.caller ?? call.call_id}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-300">
                        {call.queue ?? '—'}
                      </td>
                      <td
                        className={`py-2.5 pr-3 font-mono font-medium tabular-nums ${
                          overSla ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        {formatWaitSeconds(call.wait_seconds)}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-300">
                        {call.agent_name ?? call.agent_id ?? (
                          <span className="text-zinc-500">Unassigned</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <CallStatusBadge status={call.status} />
                          <ChevronRight className="h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}
