import React from 'react';
import { cn } from '../../utils/cn';

interface PanelProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  variant?: 'default' | 'elevated' | 'hover';
}

export function Panel({
  title,
  subtitle,
  icon,
  children,
  actions,
  className,
  variant = 'default',
}: PanelProps) {
  const variantClasses = {
    default: 'panel',
    elevated: 'panel-elevated',
    hover: 'panel-hover',
  };

  return (
    <section className={cn(variantClasses[variant], 'animate-card', className)}>
      <div className="flex items-start justify-between gap-4 border-b border-theme-border px-5 py-4">
        <div className="flex items-start gap-3">
          {icon && (
            <span
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-theme-accent-dim text-theme-accent shadow-sm"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-theme-text truncate">{title}</h3>
            {subtitle && <p className="mt-1 text-sm text-theme-text-secondary truncate">{subtitle}</p>}
          </div>
        </div>
        {actions && <div className="flex-shrink-0 ms-4">{actions}</div>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}
