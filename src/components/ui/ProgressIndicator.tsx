import React from 'react';

export type ProgressTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

export interface ProgressIndicatorProps {
  value: number;
  max?: number;
  label?: string;
  showValue?: boolean;
  tone?: ProgressTone;
  height?: 'sm' | 'md';
  className?: string;
}

const BAR_CLASSES: Record<ProgressTone, string> = {
  accent: 'bg-[var(--accent-primary)]',
  success: 'bg-[var(--status-success)]',
  warning: 'bg-[var(--status-warning)]',
  danger: 'bg-[var(--status-danger)]',
  neutral: 'bg-slate-400',
};

export const ProgressIndicator: React.FC<ProgressIndicatorProps> = ({
  value,
  max = 100,
  label,
  showValue = false,
  tone = 'accent',
  height = 'sm',
  className = '',
}) => {
  const safeMax = Math.max(1, max);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const pct = Math.round((clamped / safeMax) * 100);

  return (
    <div className={`space-y-1.5 ${className}`}>
      {(label || showValue) && (
        <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
          {label && <span className="text-[var(--text-secondary)]">{label}</span>}
          {showValue && (
            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
              {Math.round(clamped)}/{safeMax}
            </span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-label={label || 'Progress'}
        className={`w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)] ${
          height === 'md' ? 'h-2.5' : 'h-2'
        }`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${BAR_CLASSES[tone]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
