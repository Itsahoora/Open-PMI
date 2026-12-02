import React from 'react';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';

interface ProgressBarProps {
  value: number;
  max?: number;
  min?: number;
  showLabel?: boolean;
  label?: string;
  variant?: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function ProgressBar({
  value,
  max = 100,
  min = 0,
  showLabel = true,
  label,
  variant = 'primary',
  size = 'md',
  className,
}: ProgressBarProps) {
  const { formatPercent, dir } = useI18n();
  const isRtl = dir === 'rtl';
  const span = max - min || 1;
  const percentage = Math.max(0, Math.min(100, ((value - min) / span) * 100));

  const variantColors = {
    primary: 'bg-theme-accent',
    success: 'bg-theme-success',
    warning: 'bg-theme-warning',
    danger: 'bg-theme-danger',
    info: 'bg-theme-info',
  };
  const sizeClasses = { sm: 'h-1.5', md: 'h-2', lg: 'h-3' };
  const valueText = formatPercent(value, 1);

  return (
    <div className={cn('w-full', className)}>
      {(label || showLabel) && (
        <div className="mb-2 flex items-center justify-between gap-3 text-sm">
          <span className="text-theme-text-secondary">{label}</span>
          {showLabel && <span className="font-mono tabular-nums text-theme-text">{valueText}</span>}
        </div>
      )}
      <div className={cn('progress-bar', sizeClasses[size])}>
        <div
          className={cn('progress-fill', variantColors[variant])}
          style={{ width: `${percentage}%`, marginInlineStart: isRtl ? 'auto' : undefined }}
          role="progressbar"
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={valueText}
          aria-label={label}
        />
      </div>
    </div>
  );
}
