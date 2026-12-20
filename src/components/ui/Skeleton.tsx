import React from 'react';

export interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`animate-pulse rounded-lg bg-slate-200/75 ${className}`}
  />
);

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6" aria-label="Loading dashboard" role="status">
    <div className="space-y-2">
      <Skeleton className="h-8 w-64 rounded-xl" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="ds-surface rounded-2xl p-5 space-y-3">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-36" />
        </div>
      ))}
    </div>
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="ds-surface rounded-2xl p-6 space-y-4 lg:col-span-7">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-4/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>
      <div className="space-y-4 lg:col-span-5">
        {[1, 2].map((i) => (
          <div key={i} className="ds-surface rounded-2xl p-5 space-y-2.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-5 w-11/12" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
    <span className="sr-only">Loading workspace intelligence…</span>
  </div>
);

export const ArticleGridSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="grid gap-4 md:grid-cols-2" aria-label="Loading articles" role="status">
    {Array.from({ length: count }, (_, idx) => (
      <div key={idx} className="ds-surface rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <div className="space-y-1.5 flex-1">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    ))}
    <span className="sr-only">Loading articles…</span>
  </div>
);
