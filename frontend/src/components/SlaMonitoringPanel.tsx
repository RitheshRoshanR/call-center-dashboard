import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { RunStats, SlaTrendPoint } from '../types/dashboard';
import { formatWaitSeconds } from '../utils/formatters';
import { Panel, PanelBody, PanelHeader } from './ui/Panel';
import { SegmentedControl } from './ui/SegmentedControl';

interface SlaMonitoringPanelProps {
  stats: RunStats;
  trend: SlaTrendPoint[];
  targetSeconds: number;
  thresholdPercent: number;
}

type ChartSeries = 'sla_percent' | 'avg_wait_seconds';

export function SlaMonitoringPanel({
  stats,
  trend,
  targetSeconds,
  thresholdPercent,
}: SlaMonitoringPanelProps) {
  const [series, setSeries] = useState<ChartSeries>('sla_percent');

  const offered = stats.answered + stats.abandoned;
  const isHealthy = offered === 0 || stats.sla_percent >= thresholdPercent;
  const isSlaMode = series === 'sla_percent';

  return (
    <Panel className="lg:col-span-7">
      <PanelHeader
        title="Service-Level Monitoring"
        subtitle={`Target: answered within ≤${targetSeconds}s · Threshold: ${thresholdPercent}%`}
        actions={
          <SegmentedControl
            ariaLabel="Select telemetry chart metric"
            value={series}
            onChange={setSeries}
            options={[
              { value: 'sla_percent', label: 'SLA %' },
              { value: 'avg_wait_seconds', label: 'Avg Wait' },
            ]}
          />
        }
      />

      <PanelBody>
        <div className="grid grid-cols-3 gap-3 rounded-lg border border-white/[0.06] bg-[#0B0D13] p-3.5">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
              Current SLA
            </div>
            <div
              className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                offered === 0
                  ? 'text-zinc-300'
                  : isHealthy
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {stats.sla_percent.toFixed(1)}%
            </div>
          </div>

          <div className="border-l border-white/[0.06] pl-3">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
              Avg Wait Time
            </div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-100">
              {formatWaitSeconds(stats.avg_wait_seconds)}
            </div>
          </div>

          <div className="border-l border-white/[0.06] pl-3">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
              Offered Calls
            </div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-200">
              {offered}
            </div>
          </div>
        </div>

        <div
          tabIndex={-1}
          className="mt-5 h-56 w-full select-none [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none [&_*:focus]:outline-none [&_svg]:outline-none"
        >
          {trend.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-white/[0.08] text-xs text-zinc-500">
              Trend visualization populates once calls are answered or abandoned
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={trend}
                accessibilityLayer={false}
                margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="telemetryFill" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={isSlaMode ? '#38bdf8' : '#f59e0b'}
                      stopOpacity={0.22}
                    />
                    <stop
                      offset="95%"
                      stopColor={isSlaMode ? '#38bdf8' : '#f59e0b'}
                      stopOpacity={0.0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(255,255,255,0.06)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#71717a', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                  minTickGap={26}
                />
                <YAxis
                  domain={isSlaMode ? [0, 100] : [0, 'auto']}
                  tickFormatter={(v: number) => (isSlaMode ? `${v}%` : `${v}s`)}
                  tick={{ fill: '#71717a', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D13',
                    borderColor: 'rgba(255,255,255,0.12)',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: '#f4f4f5',
                    boxShadow: '0 10px 25px rgba(0,0,0,0.6)',
                  }}
                  formatter={(value) => {
                    const num = typeof value === 'number' ? value : Number(value ?? 0);
                    return isSlaMode
                      ? [`${num.toFixed(1)}%`, 'Cumulative SLA']
                      : [`${num.toFixed(1)}s`, 'Cumulative Avg Wait'];
                  }}
                  labelFormatter={(label, payload) => {
                    const first = payload?.[0]?.payload as SlaTrendPoint | undefined;
                    return first
                      ? `${String(label ?? '')} UTC · ${first.offered_calls} offered`
                      : `${String(label ?? '')} UTC`;
                  }}
                />
                <ReferenceLine
                  y={isSlaMode ? thresholdPercent : targetSeconds}
                  stroke="#f43f5e"
                  strokeDasharray="4 4"
                  strokeOpacity={0.65}
                />
                <Area
                  type="monotone"
                  dataKey={series}
                  stroke={isSlaMode ? '#38bdf8' : '#f59e0b'}
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#telemetryFill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </PanelBody>
    </Panel>
  );
}
