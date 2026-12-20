import React from 'react';
import { Card } from './Card';

export interface StatCardProps {
  label: string;
  value: string | number;
  helper?: string;
  icon?: React.ReactNode;
  accent?: 'default' | 'accent' | 'success' | 'warning';
}

const VALUE_COLOR: Record<NonNullable<StatCardProps['accent']>, string> = {
  default: 'text-[var(--text-primary)]',
  accent: 'text-[var(--accent-primary)]',
  success: 'text-[var(--status-success)]',
  warning: 'text-[var(--status-warning)]',
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  helper,
  icon,
  accent = 'default',
}) => {
  return (
    <Card padding="md" interactive className="flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">{label}</span>
        {icon && <span className="text-[var(--text-muted)]">{icon}</span>}
      </div>
      <div className={`font-mono-tabular text-3xl font-bold tracking-tight ${VALUE_COLOR[accent]}`}>
        {value}
      </div>
      {helper && <p className="text-[12px] text-[var(--text-muted)]">{helper}</p>}
    </Card>
  );
};
