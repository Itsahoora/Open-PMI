/**
 * Diagnostics — system health. Only observed values: application
 * identity, runtime and inference backend, resident sessions, Python
 * availability, storage sizes, datasets. A "copy report" button exports
 * the JSON report for issue reports.
 */

import React, { useState } from 'react';
import { Copy, AlertTriangle } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { useToast } from '../../state/toasts';
import { GlassButton, Instrument, KeyValue, LoadingPlate, PageHeader } from '../../design/primitives';
import { versionInfo } from '../../pwa/version';
import { formatBytes } from '../../types';

export function DiagnosticsPage() {
  const { t, formatDate } = useI18n();
  const { provider, capabilities, registry, ready, error } = useRuntime();
  const { toast } = useToast();
  const [report, setReport] = useState<Record<string, unknown> | null>(null);

  React.useEffect(() => {
    if (!provider) return;
    void provider.diagnostics().then((result) => {
      if (result) setReport(result as unknown as Record<string, unknown>);
    });
  }, [provider]);

  if (!ready) return <LoadingPlate />;

  const onnx = (report?.onnx_runtime ?? {}) as Record<string, unknown>;
  const python = (report?.python ?? {}) as Record<string, unknown>;
  const trainingInfo = (report?.training ?? {}) as Record<string, unknown>;
  const modelsInfo = (report?.models ?? {}) as Record<string, unknown>;
  const storageInfo = (report?.storage ?? {}) as Record<string, unknown>;
  const warnings = (report?.warnings ?? capabilities?.inferenceNotes ?? []) as string[];
  const datasets = (report?.datasets ?? []) as Array<Record<string, unknown>>;
  const loaded = registry.filter((entry) => entry.status === 'loaded').length;

  const copyReport = () => {
    void navigator.clipboard
      ?.writeText(JSON.stringify({ capabilities, report }, null, 2))
      .then(() => toast({ title: t('toast.copied'), variant: 'success' }));
  };

  return (
    <>
      <PageHeader
        title={t('diagnostics.title')}
        subtitle={t('diagnostics.subtitle')}
        actions={
          <GlassButton variant="secondary" onClick={copyReport}>
            <Copy size={14} />
            {t('diagnostics.copyReport')}
          </GlassButton>
        }
      />

      {error && (
        <div className="glass instrument mb-4 border-polar-danger/40">
          <p className="text-sm text-polar-danger">{error}</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Instrument title={t('diagnostics.app')} eyebrow="application">
          <KeyValue label={t('common.name')}>{t('app.fullName')}</KeyValue>
          <KeyValue label={t('settings.currentVersion')}>
            <span className="mono ltr-embed">{String(report?.app_version ?? '—')}</span>
          </KeyValue>
          <KeyValue label={t('diagnostics.platform')}>
            <span className="mono ltr-embed">
              {String(report?.platform ?? '—')} / {String(report?.arch ?? '—')}
            </span>
          </KeyValue>
          <KeyValue label={t('runtime.provider')}>
            {capabilities?.runtime ?? '—'}
          </KeyValue>
        </Instrument>

        <Instrument title={t('diagnostics.inference')} eyebrow="runtime">
          <KeyValue label={t('common.status')}>
            <span className={onnx.available ? 'text-polar-success' : 'text-polar-danger'}>
              {String(onnx.status ?? t('common.unknown'))}
            </span>
          </KeyValue>
          <KeyValue label={t('diagnostics.resident')}>
            <span className="mono">{String(onnx.resident_sessions ?? loaded)}</span>
          </KeyValue>
          <KeyValue label={t('runtime.webgpu') + ' / ' + t('runtime.wasm')}>
            {capabilities?.runtime === 'browser' ? (
              <span className="mono ltr-embed">
                {String(onnx.webgpu ? 'webgpu' : 'wasm')}
              </span>
            ) : (
              <span className="mono">native</span>
            )}
          </KeyValue>
          <KeyValue label={t('runtime.python')}>
            {python.available ? (
              <span className="mono ltr-embed">{String(python.command ?? 'python')}</span>
            ) : (
              t('common.unavailable')
            )}
          </KeyValue>
          {Array.isArray(python.checked) && (
            <KeyValue label={t('diagnostics.pythonChecked')}>
              <span className="mono text-xs ltr-embed">{(python.checked as string[]).join(' · ')}</span>
            </KeyValue>
          )}
        </Instrument>

        <Instrument title={t('diagnostics.models')} eyebrow="models">
          <KeyValue label={t('catalog.count', { count: String(modelsInfo.registered ?? registry.length) })}>
            <span className="mono">{String(modelsInfo.loaded ?? loaded)} loaded</span>
          </KeyValue>
          <KeyValue label={t('common.size')}>
            <span className="mono ltr-embed">
              {formatBytes(Number(modelsInfo.artifacts_bytes ?? 0))}
            </span>
          </KeyValue>
          <KeyValue label={t('training.status.running')}>
            <span className="mono">{String(trainingInfo.queued_or_running ?? 0)}</span>
          </KeyValue>
        </Instrument>

        <Instrument title={t('diagnostics.storage')} eyebrow="storage">
          <KeyValue label={t('diagnostics.datasets')}>
            <span className="text-xs">
              {datasets.map((item) => `${String(item.name)}${item.available ? ' ✓' : ' ✗'}`).join(' · ')}
            </span>
          </KeyValue>
          <KeyValue label={t('common.size')}>
            <span className="mono ltr-embed">
              {formatBytes(Number(storageInfo.models_bytes ?? storageInfo.usage_bytes ?? 0))}
            </span>
          </KeyValue>
          <KeyValue label={t('common.rows')}>
            <span className="mono ltr-embed">
              {String(storageInfo.experiment_records ?? '—')} experiment records
            </span>
          </KeyValue>
          {typeof storageInfo.mechanism === 'string' && (
            <KeyValue label={t('common.source')}>
              <span className="text-xs ltr-embed">{String(storageInfo.mechanism)}</span>
            </KeyValue>
          )}
        </Instrument>

        <Instrument
          title={t('diagnostics.warnings')}
          eyebrow="notices"
          className="lg:col-span-2"
        >
          {warnings.length === 0 ? (
            <p className="text-sm text-polar-success flex items-center gap-2">
              <span className="readout-dot" aria-hidden="true" />
              {t('diagnostics.noWarnings')}
            </p>
          ) : (
            <ul className="grid gap-2">
              {warnings.map((warning, index) => (
                <li key={index} className="flex gap-2 text-xs text-polar-warning">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                  <span className="ltr-embed break-words">{warning}</span>
                </li>
              ))}
            </ul>
          )}
        </Instrument>
      </div>

      <p className="text-xs text-polar-muted mt-4">
        {t('app.version', { version: String(report?.app_version ?? versionInfo.version) })} ·{' '}
        {report && <span>{formatDate(new Date().toISOString())}</span>}
      </p>
    </>
  );
}
