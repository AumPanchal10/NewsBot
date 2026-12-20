import React from 'react';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, { text: string; dot: string }> = {
  neutral: { text: 'text-[var(--text-secondary)]', dot: 'bg-slate-400' },
  accent: { text: 'text-[var(--accent-primary)]', dot: 'bg-[var(--accent-primary)]' },
  success: { text: 'text-[var(--status-success)]', dot: 'bg-[var(--status-success)]' },
  warning: { text: 'text-[var(--status-warning)]', dot: 'bg-[var(--status-warning)]' },
  danger: { text: 'text-[var(--status-danger)]', dot: 'bg-[var(--status-danger)]' },
  info: { text: 'text-[var(--status-info)]', dot: 'bg-[var(--status-info)]' },
};

/** Clean typographic status indicator (avoids noisy pill enclosures on static metadata). */
export const Badge: React.FC<BadgeProps> = ({
  tone = 'neutral',
  dot = false,
  children,
  className = '',
}) => {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[12px] font-semibold leading-none whitespace-nowrap ${styles.text} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${styles.dot}`} aria-hidden="true" />}
      {children}
    </span>
  );
};
