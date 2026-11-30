import React from 'react';
import { cn } from '../../utils/cn';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'signal';
  className?: string;
  dot?: boolean;
}

export function Badge({ children, variant = 'neutral', className, dot }: BadgeProps) {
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
            'me-1.5 h-1.5 w-1.5 rounded-full',
            variant === 'primary' && 'bg-theme-accent',
            variant === 'success' && 'bg-theme-success',
            variant === 'warning' && 'bg-theme-warning',
            variant === 'danger' && 'bg-theme-danger',
            variant === 'info' && 'bg-theme-info',
            variant === 'neutral' && 'bg-theme-text-muted'
          )}
        />
      )}
      {children}
    </span>
  );
}