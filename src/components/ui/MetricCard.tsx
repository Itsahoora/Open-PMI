import React from 'react';
import { cn } from '../../utils/cn';

interface MetricCardProps {
  label: string;
  value: string | number;
  change?: string;
  changeType?: 'positive' | 'negative' | 'neutral' | 'warning';
  icon?: React.ReactNode;
  className?: string;
}

export function MetricCard({
  label,
  value,
  change,
  changeType = 'neutral',
  icon,
  className,
}: MetricCardProps) {
  const changeClasses = {
    positive: 'text-theme-success',
    negative: 'text-theme-danger',
    neutral: 'text-theme-text-muted',
    warning: 'text-theme-warning',
  };

  return (
    <div className={cn('metric-card stat-card', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="metric-label">{label}</p>
          <p className="metric-value mt-1 truncate" dir="auto">
            {value}
          </p>
        </div>
        {icon && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent shadow-sm">
            {icon}
          </span>
        )}
      </div>
      {change && (
        <p className={cn('mt-3 flex items-center gap-1.5 text-xs font-medium', changeClasses[changeType])}>
          <span aria-hidden="true">◆</span>
          <span>{change}</span>
        </p>
      )}
    </div>
  );
}
