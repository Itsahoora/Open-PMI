/**
 * Experiments — the durable research record. A comparison table of real
 * runs plus an interactive lineage graph rendered from the stored
 * record's nodes (never invented relationships).
 */

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GitBranch, ArrowRight, ScrollText } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import {
  EmptyState,
  GlassButton,
  Instrument,
  LoadingPlate,
  PageHeader,
} from '../../design/primitives';
import { LineageGraph, MetricBarsChart } from '../../components/charts/PolarCharts';
import type { ExperimentRecord, LineageNode } from '../../types';
import type { ModelMetrics } from '../../types';

export function ExperimentsPage() {
  const { t, formatDate, formatNumber } = useI18n();
  const { experiments, ready, registry } = useRuntime();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<ExperimentRecord | null>(null);

  const comparisonSeries = useMemo(() => {
    return experiments
      .filter((record) => record.status === 'succeeded')
      .slice(0, 4)
      .map((record) => ({
        name: `${record.model_name} · ${record.started_at?.slice(0, 10) ?? ''} · ${record.id.slice(-6)}`,
        metrics: (record.metrics ?? {}) as Partial<ModelMetrics>,
      }));
  }, [experiments]);

  if (!ready) return <LoadingPlate />;

  return (
    <>
      <PageHeader title={t('experiments.title')} subtitle={t('experiments.subtitle')} />

      {experiments.length === 0 ? (
        <div className="glass instrument">
          <EmptyState
            title={t('experiments.none')}
            action={
              <GlassButton variant="secondary" onClick={() => navigate('/app/training')}>
                {t('observatory.action.train')}
                <ArrowRight size={14} className="rtl:rotate-180" />
              </GlassButton>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <Instrument
            title={t('experiments.title')}
            eyebrow="records"
            className="lg:col-span-7"
            actions={
              <span className="text-xs text-polar-muted">
                {t('experiments.count', { count: String(experiments.length) })}
              </span>
            }
          >
            <div className="overflow-x-auto">
              <table className="polar-table">
                <thead>
                  <tr>
                    <th>{t('common.name')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('common.accuracy')}</th>
                    <th>{t('common.duration')}</th>
                    <th>{t('common.environment')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {experiments.map((record) => (
                    <tr
                      key={record.id}
                      className={selected?.id === record.id ? 'opacity-70' : undefined}
                    >
                      <td className="strong">
                        {record.model_name}
                        {record.model_version && (
                          <span className="mono text-xs text-polar-muted ms-2 ltr-embed">
                            v{record.model_version}
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`polar-badge ${
                            record.status === 'succeeded'
                              ? 'polar-badge-pine'
                              : record.status === 'failed'
                                ? 'polar-badge-cranberry'
                                : 'polar-badge-warning'
                          }`}
                        >
                          {t(`experiments.status.${record.status}` as const)}
                        </span>
                      </td>
                      <td>
                        {record.metrics &&
                        typeof (record.metrics as Record<string, unknown>).accuracy === 'number' ? (
                          <span className="mono">
                            {formatNumber(
                              Number((record.metrics as Record<string, number>).accuracy),
                              4,
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="mono">
                        {record.duration_ms > 0 ? `${formatNumber(record.duration_ms / 1000, 1)}s` : '—'}
                      </td>
                      <td className="text-xs">{record.environment}</td>
                      <td>
                        <button
                          type="button"
                          className="polar-btn polar-btn-ghost text-xs"
                          onClick={() => setSelected(record)}
                        >
                          {t('experiments.lineage')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Instrument>

          <div className="lg:col-span-5 grid gap-4 content-start">
            {comparisonSeries.length > 0 && (
              <Instrument title={t('common.metrics')} eyebrow="comparison">
                <MetricBarsChart series={comparisonSeries} />
              </Instrument>
            )}

            {selected && (
              <Instrument
                title={t('experiments.lineage')}
                eyebrow="lineage"
                actions={
                  registry.some((entry) => entry.manifest.id === selected.model_id) ? (
                    <GlassButton
                      variant="ghost"
                      className="text-xs"
                      onClick={() => navigate(`/app/models/${selected.model_id}`)}
                    >
                      {t('experiments.openModel')}
                      <ArrowRight size={12} className="rtl:rotate-180" />
                    </GlassButton>
                  ) : undefined
                }
              >
                <p className="text-xs text-polar-muted mb-2">{t('experiments.lineageHint')}</p>
                <LineageGraph nodes={(selected.lineage ?? []) as LineageNode[]} selectedId={null} />
                <div className="mt-3 grid gap-1 text-xs">
                  {selected.artifact_hash && (
                    <div className="flex justify-between gap-2">
                      <span className="text-polar-muted">{t('experiments.hash')}</span>
                      <span className="mono ltr-embed break-all max-w-[65%]">
                        {selected.artifact_hash.slice(0, 24)}…
                      </span>
                    </div>
                  )}
                  {selected.random_seed != null && (
                    <div className="flex justify-between gap-2">
                      <span className="text-polar-muted">{t('experiments.seed')}</span>
                      <span className="mono">{selected.random_seed}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-polar-muted">{t('common.date')}</span>
                    <span>{selected.started_at ? formatDate(selected.started_at) : '—'}</span>
                  </div>
                </div>
                {selected.log_tail && (
                  <details className="mt-3">
                    <summary className="text-xs text-polar-muted cursor-pointer flex items-center gap-1.5">
                      <ScrollText size={12} />
                      {t('experiments.logTail')}
                    </summary>
                    <pre className="mono text-[0.68rem] text-polar-secondary mt-2 max-h-40 overflow-y-auto ltr-embed" dir="ltr">
                      {selected.log_tail}
                    </pre>
                  </details>
                )}
              </Instrument>
            )}

            {!selected && comparisonSeries.length === 0 && (
              <div className="glass instrument">
                <EmptyState
                  title={t('experiments.lineage')}
                  body={t('experiments.lineageHint')}
                  seasonal
                />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
