/**
 * Polar Glass primitives — the small shared vocabulary every workspace
 * uses. Kept intentionally small: panels, page headers, status badges,
 * empty states, readouts, glass buttons/inputs.
 */

import React from 'react';
import { useI18n } from '../i18n';
import { Snowflake } from 'lucide-react';
import type { ModelStatus } from '../types';

export function Instrument({
  title,
  eyebrow,
  actions,
  children,
  className = '',
  as: Tag = 'section',
}: {
  title?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  as?: 'section' | 'aside' | 'div';
}) {
  return (
    <Tag className={`instrument glass ${className}`}>
      {(title || actions) && (
        <div className="instrument-title">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            {title && <h3>{title}</h3>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div>
        <h1 className="display-title">{title}</h1>
        {subtitle && <p className="text-polar-secondary mt-1 text-sm max-w-prose">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

export function GlassButton({
  variant = 'secondary',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}) {
  return (
    <button type="button" className={`polar-btn polar-btn-${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Readout({
  label,
  value,
  state = 'ok',
  mono = true,
}: {
  label: string;
  value: React.ReactNode;
  state?: 'ok' | 'warn' | 'error';
  mono?: boolean;
}) {
  return (
    <div>
      <div className={`${mono ? 'readout' : ''} flex items-center`}>
        <span className="readout-dot" data-state={state} aria-hidden="true" />
        {value}
      </div>
      <div className="readout-label">{label}</div>
    </div>
  );
}

export function StatusBadge({ status }: { status: ModelStatus }) {
  const { t } = useI18n();
  const map: Record<ModelStatus, string> = {
    loaded: 'polar-badge-accent',
    discovered: 'polar-badge-pine',
    broken: 'polar-badge-cranberry',
    missing_artifact: 'polar-badge-warning',
  };
  return (
    <span className={`polar-badge ${map[status]}`}>
      {t(`catalog.status.${status}` as const)}
    </span>
  );
}

export function TaskBadge({ task }: { task: string }) {
  const { t } = useI18n();
  const key = task.split('_')[0];
  return <span className="polar-badge">{t(`catalog.task.${key}` as never)}</span>;
}

export function EmptyState({
  title,
  body,
  action,
  seasonal = true,
}: {
  title: string;
  body?: string;
  action?: React.ReactNode;
  seasonal?: boolean;
}) {
  return (
    <div className="empty-state">
      {seasonal && (
        <Snowflake size={28} className="mx-auto text-polar-accent" aria-hidden="true" />
      )}
      <p className="empty-title">{title}</p>
      {body && <p className="text-sm max-w-sm mx-auto">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function KeyValue({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-polar-border/15 last:border-0">
      <span className="text-xs text-polar-muted shrink-0">{label}</span>
      <span className="text-sm text-polar-text text-end break-all">{children}</span>
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function LoadingPlate() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4">
      <div className="frost-spinner" role="status" aria-label={t('common.loading')} />
      <p className="text-polar-muted text-xs">{t('common.loading')}</p>
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="glass instrument border-polar-danger/40" role="alert">
      <p className="text-sm text-polar-text">{t('common.error')}</p>
      <p className="text-xs text-polar-muted mt-1 break-words">{message}</p>
      {onRetry && (
        <div className="mt-3">
          <GlassButton variant="secondary" onClick={onRetry}>
            {t('common.retry')}
          </GlassButton>
        </div>
      )}
    </div>
  );
}
