import type { ReactNode } from 'react';

export type BadgeTone =
  | 'neutral'
  | 'success'
  | 'info'
  | 'warning'
  | 'danger'
  | 'violet';

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
  className?: string;
}

const TONE_STYLES: Record<BadgeTone, { wrapper: string; dot: string }> = {
  neutral: {
    wrapper: 'border-white/10 bg-white/[0.04] text-zinc-300',
    dot: 'bg-zinc-400',
  },
  success: {
    wrapper: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  info: {
    wrapper: 'border-sky-500/25 bg-sky-500/10 text-sky-300',
    dot: 'bg-sky-400',
  },
  warning: {
    wrapper: 'border-amber-500/25 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  danger: {
    wrapper: 'border-rose-500/25 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
  },
  violet: {
    wrapper: 'border-violet-500/25 bg-violet-500/10 text-violet-300',
    dot: 'bg-violet-400',
  },
};

export function Badge({
  tone = 'neutral',
  dot = false,
  pulse = false,
  children,
  className = '',
}: BadgeProps) {
  const styles = TONE_STYLES[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 tracking-tight ${styles.wrapper} ${className}`}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${styles.dot}`}
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${styles.dot}`} />
        </span>
      )}
      {children}
    </span>
  );
}
