import { AlertTriangle } from 'lucide-react';
import type { RunStats } from '../types/dashboard';
import { Badge } from './ui/Badge';

interface SlaAlertBannerProps {
  stats: RunStats;
  thresholdPercent: number;
  targetSeconds: number;
}

export function SlaAlertBanner({
  stats,
  thresholdPercent,
  targetSeconds,
}: SlaAlertBannerProps) {
  const offered = stats.answered + stats.abandoned;
  if (offered === 0 || stats.sla_percent >= thresholdPercent) {
    return null;
  }

  const deficit = (thresholdPercent - stats.sla_percent).toFixed(1);

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-xl border border-rose-500/25 border-l-2 border-l-rose-500 bg-rose-500/[0.07] px-4 py-3 text-xs text-rose-100 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
        <div>
          <span className="font-semibold text-rose-100">SLA Breach Detected</span>
          <span className="mx-1.5 text-rose-400/60">·</span>
          <span className="text-rose-200/90">
            Service level at{' '}
            <span className="font-mono font-semibold tabular-nums text-white">
              {stats.sla_percent.toFixed(1)}%
            </span>{' '}
            ({deficit}% below {thresholdPercent}% target for ≤{targetSeconds}s answer time)
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Badge tone="danger">
          <span className="font-mono tabular-nums">
            {stats.answered} answered / {stats.abandoned} abandoned
          </span>
        </Badge>
      </div>
    </div>
  );
}
