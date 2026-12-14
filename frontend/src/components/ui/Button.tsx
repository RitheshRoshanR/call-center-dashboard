import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border-sky-500/40 bg-sky-500 text-slate-950 font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-sky-400 active:bg-sky-600',
  secondary:
    'border-white/10 bg-[#171B24] text-zinc-200 hover:border-white/20 hover:bg-[#1E2330] hover:text-white active:bg-[#13161E]',
  outline:
    'border-white/12 bg-transparent text-zinc-300 hover:border-white/25 hover:bg-white/[0.04] hover:text-white',
  ghost:
    'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100',
  danger:
    'border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 hover:border-rose-500/50 hover:text-white',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-md',
  md: 'h-9 px-3.5 text-xs gap-2 rounded-lg',
  icon: 'h-8 w-8 p-0 rounded-md justify-center',
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  disabled,
  leftIcon,
  rightIcon,
  className = '',
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center font-medium border transition-all duration-150 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-1 focus-visible:ring-offset-[#090B10] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
      ) : (
        leftIcon && <span className="shrink-0">{leftIcon}</span>
      )}
      {children}
      {!loading && rightIcon && <span className="shrink-0">{rightIcon}</span>}
    </button>
  );
}
