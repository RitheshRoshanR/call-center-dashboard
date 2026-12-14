import { Panel, PanelBody } from './Panel';

export interface SkeletonProps {
  className?: string;
}

/**
 * Base skeleton shimmer block respecting prefers-reduced-motion.
 */
export function Skeleton({ className = '' }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-md bg-white/[0.06] motion-safe:animate-pulse ${className}`}
    />
  );
}

/**
 * Skeleton matching OverviewCards (5-column hairline metric strip + outcome bar).
 */
export function MetricCardSkeleton() {
  return (
    <Panel className="overflow-hidden">
      <div
        aria-hidden="true"
        className="grid grid-cols-2 divide-y divide-white/[0.06] sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0"
      >
        {Array.from({ length: 5 }).map((_, idx) => (
          <div key={idx} className="px-5 py-4">
            <div className="flex items-center gap-2">
              <Skeleton className="h-2 w-2 rounded-full" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="mt-2.5 h-7 w-14" />
            <Skeleton className="mt-2 h-2.5 w-24" />
          </div>
        ))}
      </div>
      <div className="h-1 w-full bg-white/[0.04]" aria-hidden="true" />
    </Panel>
  );
}

/**
 * Skeleton matching SlaMonitoringPanel dimensions (summary strip + chart area).
 */
export function SlaPanelSkeleton() {
  return (
    <Panel className="lg:col-span-7">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="h-7 w-32 rounded-lg" />
      </div>
      <PanelBody>
        <div className="grid grid-cols-3 gap-3 rounded-lg border border-white/[0.06] bg-[#0B0D13] p-3.5">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className={idx > 0 ? 'border-l border-white/[0.06] pl-3' : ''}
            >
              <Skeleton className="h-2.5 w-20" />
              <Skeleton className="mt-2 h-6 w-16" />
            </div>
          ))}
        </div>
        <Skeleton className="mt-5 h-56 w-full rounded-lg" />
      </PanelBody>
    </Panel>
  );
}

/**
 * Skeleton matching AgentMonitoringPanel (4 buckets + capacity bar + roster rows).
 */
export function AgentListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Panel className="flex flex-col lg:col-span-5">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-7 w-12 rounded-md" />
      </div>

      <PanelBody className="flex flex-1 flex-col gap-3.5">
        <div className="grid grid-cols-4 gap-2">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-lg border border-white/[0.06] bg-[#0B0D13] px-2.5 py-2"
            >
              <Skeleton className="h-6 w-8" />
              <Skeleton className="mt-1.5 h-2.5 w-12" />
            </div>
          ))}
        </div>

        <Skeleton className="h-1.5 w-full rounded-full" />
        <Skeleton className="h-7 w-full rounded-lg" />

        <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0B0D13]">
          {Array.from({ length: rows }).map((_, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-7 w-7 rounded-md" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-2.5 w-32" />
                </div>
              </div>
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </PanelBody>
    </Panel>
  );
}

/**
 * Skeleton matching WaitingCallsPanel and RecentCallsPanel tables.
 */
export function TableSkeleton({
  rows = 4,
  showFilterBar = false,
  className = '',
}: {
  rows?: number;
  showFilterBar?: boolean;
  className?: string;
}) {
  return (
    <Panel className={className}>
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-7 w-24 rounded-md" />
      </div>

      {showFilterBar && (
        <div className="border-b border-white/[0.06] px-5 py-2.5">
          <Skeleton className="h-7 w-72 max-w-full rounded-lg" />
        </div>
      )}

      <div className="divide-y divide-white/[0.05]">
        <div className="grid grid-cols-5 gap-3 border-b border-white/[0.06] px-5 py-2.5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <Skeleton key={idx} className="h-2.5 w-14" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="grid grid-cols-5 items-center gap-3 px-5 py-3">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-14" />
            <Skeleton className="ml-auto h-3.5 w-12" />
          </div>
        ))}
      </div>
    </Panel>
  );
}

/**
 * Skeleton matching CallTimelineDrawer chronological event cards.
 */
export function TimelineSkeleton({ events = 3 }: { events?: number }) {
  return (
    <div className="space-y-4" aria-label="Loading call event timeline">
      <div className="ml-2 space-y-4 border-l border-white/10 pl-5">
        {Array.from({ length: events }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-white/[0.07] bg-[#11141B] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-3 w-36" />
            </div>
            <Skeleton className="mt-2.5 h-3 w-40" />
            <Skeleton className="mt-2.5 h-16 w-full rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Skeleton matching RunSelector and CommandPalette item rows.
 */
export function SearchResultsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-1.5 p-2" aria-label="Loading search results">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2"
        >
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-4 w-4 rounded" />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-44" />
              <Skeleton className="h-2.5 w-32" />
            </div>
          </div>
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * Full-page dashboard skeleton matching live component geometry to prevent layout shift.
 */
export function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-label="Loading dashboard telemetry">
      <MetricCardSkeleton />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SlaPanelSkeleton />
        <AgentListSkeleton />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <TableSkeleton rows={4} className="lg:col-span-5" />
        <TableSkeleton rows={5} showFilterBar className="lg:col-span-7" />
      </div>
    </div>
  );
}
