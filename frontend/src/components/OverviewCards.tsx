import type { RunStats } from '../types/dashboard';
import { Panel } from './ui/Panel';

interface OverviewCardsProps {
  stats: RunStats;
}

export function OverviewCards({ stats }: OverviewCardsProps) {
  const total = stats.total_calls;
  const completedEnded = Math.max(0, stats.answered - stats.in_progress);
  const pct = (n: number) => (total > 0 ? `${(100 * n) / total}%` : '0%');

  const metrics = [
    {
      label: 'Total Calls',
      value: stats.total_calls,
      detail: 'Distinct calls in run',
      dot: 'bg-zinc-400',
    },
    {
      label: 'Answered',
      value: stats.answered,
      detail: total > 0 ? `${Math.round((100 * stats.answered) / total)}% of total` : 'No calls yet',
      dot: 'bg-emerald-400',
    },
    {
      label: 'Abandoned',
      value: stats.abandoned,
      detail: total > 0 ? `${Math.round((100 * stats.abandoned) / total)}% drop rate` : 'No drops',
      dot: 'bg-rose-400',
    },
    {
      label: 'In Progress',
      value: stats.in_progress,
      detail: 'Active with agent',
      dot: 'bg-sky-400',
    },
    {
      label: 'Waiting',
      value: stats.waiting,
      detail: 'Queued or ringing',
      dot: 'bg-amber-400',
    },
  ];

  return (
    <Panel className="overflow-hidden">
      <div
        aria-label="Call overview metrics"
        className="grid grid-cols-2 divide-y divide-white/[0.06] sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0"
      >
        {metrics.map((metric) => (
          <div key={metric.label} className="px-5 py-4">
            <div className="flex items-center gap-2">
              <span className={`h-1.5 w-1.5 rounded-full ${metric.dot}`} />
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                {metric.label}
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-zinc-50">
              {metric.value}
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">{metric.detail}</p>
          </div>
        ))}
      </div>

      {/* Slim outcome composition bar */}
      <div className="flex h-1 w-full bg-white/[0.03]" aria-hidden="true">
        <div
          className="bg-emerald-500/80 transition-all duration-300"
          style={{ width: pct(completedEnded) }}
          title={`Completed: ${completedEnded}`}
        />
        <div
          className="bg-sky-500/80 transition-all duration-300"
          style={{ width: pct(stats.in_progress) }}
          title={`In Progress: ${stats.in_progress}`}
        />
        <div
          className="bg-amber-500/80 transition-all duration-300"
          style={{ width: pct(stats.waiting) }}
          title={`Waiting: ${stats.waiting}`}
        />
        <div
          className="bg-rose-500/80 transition-all duration-300"
          style={{ width: pct(stats.abandoned) }}
          title={`Abandoned: ${stats.abandoned}`}
        />
      </div>
    </Panel>
  );
}
