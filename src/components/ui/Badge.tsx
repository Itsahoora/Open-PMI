import React from 'react';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'signal';
  className?: string;
  dot?: boolean;
}

export function Badge({ children, variant = 'neutral', className, dot }: BadgeProps) {
  const { dir } = useI18n();
  const isRtl = dir === 'rtl';

  const variantClasses = {
    primary: 'badge-primary',
    success: 'badge-success',
    warning: 'badge-warning',
    danger: 'badge-danger',
    info: 'badge-info',
    neutral: 'badge-neutral',
    signal: 'badge-signal',
  };

  return (
    <span className={cn('badge', variantClasses[variant], className)}>
      {dot && (
        <span
          className={cn(
            isRtl ? 'ms-1.5' : 'me-1.5',
            'h-1.5 w-1.5 rounded-full',
            variant === 'primary' && 'bg-theme-accent',
            variant === 'success' && 'bg-theme-success',
            variant === 'warning' && 'bg-theme-warning',
            variant === 'danger' && 'bg-theme-danger',
            variant === 'info' && 'bg-theme-info',
            variant === 'neutral' && 'bg-theme-text-muted',
            variant === 'signal' && 'bg-theme-signal',
          )}
        />
      )}
      {children}
    </span>
  );
}