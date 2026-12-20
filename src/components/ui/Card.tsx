import React from 'react';

export type CardVariant = 'default' | 'subtle' | 'accent' | 'dark';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  padding?: CardPadding;
  interactive?: boolean;
  as?: 'div' | 'section' | 'article';
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: 'ds-surface rounded-2xl',
  subtle: 'rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]',
  accent: 'rounded-2xl bg-[var(--bg-surface-accent)] border border-[#6558F5]/18',
  dark: 'rounded-2xl bg-[#0B1220] text-white shadow-md',
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6 sm:p-7',
};

export const Card: React.FC<CardProps> = ({
  variant = 'default',
  padding = 'md',
  interactive = false,
  as = 'div',
  className = '',
  children,
  ...props
}) => {
  const Component = as;
  return (
    <Component
      className={`${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${
        interactive ? 'ds-surface-interactive' : ''
      } ${className}`}
      {...props}
    >
      {children}
    </Component>
  );
};
