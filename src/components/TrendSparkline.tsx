import React, { useId } from 'react';
import type { TrendMovementStatus } from '../shared/types';

export interface SparklinePoint {
  date: string;
  label: string;
  count: number;
}

interface TrendSparklineProps {
  points: SparklinePoint[];
  movement?: TrendMovementStatus;
  height?: number;
  showAxisLabels?: boolean;
}

export const TrendSparkline: React.FC<TrendSparklineProps> = ({
  points,
  movement = 'Stable',
  height = 56,
  showAxisLabels = true,
}) => {
  const gradientId = useId();
  if (!points || points.length === 0) return null;

  const strokeColor =
    movement === 'Rising'
      ? '#21A67A'
      : movement === 'Declining'
        ? '#DC5555'
        : movement === 'New'
          ? '#6558F5'
          : movement === 'Single-source'
            ? '#B45309'
            : '#64748B';

  const width = 260;
  const padX = 6;
  const padTop = 8;
  const padBottom = showAxisLabels ? 18 : 6;
  const chartHeight = height - padTop - padBottom;
  const maxVal = Math.max(2, ...points.map((p) => p.count));
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;

  const coords = points.map((p, i) => {
    const x = padX + i * stepX;
    const ratio = maxVal > 0 ? p.count / maxVal : 0;
    const y = padTop + chartHeight - ratio * chartHeight;
    return { ...p, x, y };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + chartHeight).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + chartHeight).toFixed(1)} Z`
      : '';

  return (
    <div className="w-full" aria-label="7-day coverage sparkline">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        role="img"
        aria-label={`Coverage over ${points.length} days: ${points.map((p) => `${p.label} ${p.count}`).join(', ')}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.20" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Subtle baseline and mid guide */}
        <line
          x1={padX}
          y1={padTop + chartHeight}
          x2={width - padX}
          y2={padTop + chartHeight}
          stroke="#E5EAF2"
          strokeWidth="1"
        />
        <line
          x1={padX}
          y1={padTop + chartHeight / 2}
          x2={width - padX}
          y2={padTop + chartHeight / 2}
          stroke="#F1F5F9"
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {coords.map((c) => (
          <g key={c.date}>
            <circle cx={c.x} cy={c.y} r="2.75" fill="#FFFFFF" stroke={strokeColor} strokeWidth="1.5">
              <title>{`${c.label} (${c.date}): ${c.count} ${c.count === 1 ? 'story' : 'stories'}`}</title>
            </circle>
            {showAxisLabels && (
              <text
                x={c.x}
                y={height - 3}
                textAnchor="middle"
                fontSize="9"
                fill="#94A3B8"
              >
                {c.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};
