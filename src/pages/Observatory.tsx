import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Database,
  FileCode2,
  FlaskConical,
  Layers3,
  ShieldAlert,
} from 'lucide-react';
import { Badge, Button, Panel } from '../components/ui';
import { listModelCatalog } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelCatalogEntry, ProjectType } from '../types';
import { MetricBarsChart, RadarChartComponent, ConfusionMatrixChart } from '../components/charts';

const projectCopy: Record<ProjectType, { name: TranslationKey; description: TranslationKey; dataset: TranslationKey }> = {
  titanic: {
    name: 'project.titanic.name',
    description: 'project.titanic.description',
    dataset: 'project.titanic.datasetName',
  },
  diabetes: {
    name: 'project.diabetes.name',
    description: 'project.diabetes.description',
    dataset: 'project.diabetes.datasetName',
  },
};

const metricRows: Array<{ label: TranslationKey; key: 'accuracy' | 'precision' | 'recall' | 'f1_score' | 'roc_auc' }> = [
  { label: 'metric.accuracy', key: 'accuracy' },
  { label: 'metric.precision', key: 'precision' },
  { label: 'metric.recall', key: 'recall' },
  { label: 'metric.f1Score', key: 'f1_score' },
  { label: 'metric.rocAuc', key: 'roc_auc' },
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function hasValidMatrix(matrix: unknown): matrix is number[][] {
  return (
    Array.isArray(matrix) &&
    matrix.length === 2 &&
    matrix.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        row.every((cell) => isFiniteNumber(cell))
    )
  );
}

function statusVariant(status: ModelCatalogEntry['status']): 'success' | 'warning' | 'danger' {
  if (status === 'ready') return 'success';
  if (status === 'metadata_only') return 'warning';
  return 'danger';
}

function statusLabel(status: ModelCatalogEntry['status']): TranslationKey {
  if (status === 'ready') return 'status.ready';
  if (status === 'metadata_only') return 'status.metadataOnly';
  return 'status.unavailable';
}

export function Observatory() {
  const { t, formatPercent, formatDate, formatInteger } = useI18n();
  const [models, setModels] = useState<ModelCatalogEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listModelCatalog()
      .then((entries) => {
        if (!active) return;
        setModels(entries);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setModels([]);
        setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      active = false;
    };
  }, []);

  const readyCount = useMemo(
    () => (models ?? []).filter((model) => model.status === 'ready').length,
    [models]
  );

  const comparisonRows: Array<Record<string, React.ReactNode>> = metricRows.map((metric) => {
    const row: Record<string, React.ReactNode> = {
      metric: t(metric.label),
    };
    for (const model of models ?? []) {
      const value = model.metrics?.[metric.key];
      row[model.project_type] = isFiniteNumber(value) ? (
        <span className="font-mono tabular-nums" dir="ltr">{formatPercent(value)}</span>
      ) : (
        <span className="text-theme-text-muted">—</span>
      );
    }
    return { key: metric.key, ...row };
  });

  if (models === null) {
    return (
      <div className="space-y-7 animate-page">
        <header className="animate-card">
          <p className="section-kicker">{t('observatory.kicker')}</p>
          <h2 className="text-3xl font-bold text-theme-text sm:text-4xl">{t('observatory.title')}</h2>
          <p className="mt-2 text-sm text-theme-text-secondary">{t('observatory.subtitle')}</p>
        </header>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="panel skeleton h-40" aria-label={t('models.loading')} />
          <div className="panel skeleton h-40" aria-label={t('models.loading')} />
        </div>
        <div className="panel skeleton h-64" aria-label={t('common.loading')} />
      </div>
    );
  }

  return (
    <div className="space-y-7 animate-page">
      <header className="animate-card flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="section-kicker">{t('observatory.kicker')}</p>
          <h2 className="text-3xl font-bold text-theme-text sm:text-4xl">{t('observatory.title')}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-theme-text-secondary">
            {t('observatory.subtitle')}
          </p>
        </div>
        <Badge variant={readyCount === models.length && models.length > 0 ? 'success' : 'warning'} dot>
          {t('observatory.statusSummary', {
            ready: formatInteger(readyCount),
            total: formatInteger(models.length),
          })}
        </Badge>
      </header>

      {loadError && (
        <div className="panel animate-card flex items-start gap-3 border-theme-danger/30 bg-theme-danger-dim p-4 text-sm text-theme-danger">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t('observatory.error')}</p>
            <p className="mt-1 text-xs opacity-90">{loadError}</p>
          </div>
        </div>
      )}

      {models.length === 0 ? (
        <Panel
          title={t('models.emptyTitle')}
          subtitle={t('models.emptyText')}
          icon={<Activity className="h-5 w-5" />}
        >
          <Link to="/training">
            <Button variant="primary" endIcon={<ArrowLeft className="rtl-forward h-4 w-4" aria-hidden="true" />}>
              {t('observatory.observeCta')}
            </Button>
          </Link>
        </Panel>
      ) : (
        <>
          <section className="grid gap-5 lg:grid-cols-2" aria-label={t('observatory.catalog')}>
            {models.map((model, index) => {
              const copy = projectCopy[model.project_type];
              const Icon = model.project_type === 'titanic' ? FlaskConical : Activity;
              return (
                <article
                  key={model.project_type}
                  className="panel animate-card"
                  style={{ animationDelay: `${index * 0.08}s` }}
                >
                  <div className="flex items-start justify-between gap-4 border-b border-theme-border px-5 py-4">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-lg font-semibold text-theme-text">{t(copy.name)}</h3>
                        <p className="mt-1 text-xs text-theme-text-secondary">{t(copy.description)}</p>
                      </div>
                    </div>
                    <Badge variant={statusVariant(model.status)} dot>
                      {t(statusLabel(model.status))}
                    </Badge>
                  </div>
                  <div className="space-y-4 p-5">
                    <dl className="grid gap-3 sm:grid-cols-2 text-sm">
                      <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-3">
                        <dt className="text-xs text-theme-text-muted">{t('observatory.modelType')}</dt>
                        <dd className="mt-1 font-medium text-theme-text">{model.model_type}</dd>
                      </div>
                      <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-3">
                        <dt className="text-xs text-theme-text-muted">{t('observatory.runtime')}</dt>
                        <dd className="mt-1 font-medium text-theme-text">{t('common.onnxRuntime')}</dd>
                      </div>
                      <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-3 sm:col-span-2">
                        <dt className="text-xs text-theme-text-muted">{t('observatory.dataset')}</dt>
                        <dd className="mt-1 text-theme-text">
                          <span>{model.dataset_info?.name ?? t(copy.dataset)}</span>
                          {model.dataset_info && (
                            <span className="mt-1 block text-xs text-theme-text-secondary" dir="auto">
                              {t('projects.count', { count: formatInteger(model.dataset_info.samples) })} ·{' '}
                              {t('projects.featureCount', { count: formatInteger(model.dataset_info.features) })}
                            </span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    {model.error && (
                      <p className="flex items-start gap-2 rounded-xl border border-theme-danger/30 bg-theme-danger-dim p-3 text-xs text-theme-danger">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{model.error}</span>
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          <MetricBarsChart models={models} className="animate-card" />

          <RadarChartComponent models={models} className="animate-card" />

          <Panel
            title={t('observatory.compare')}
            subtitle={t('observatory.compareSubtitle')}
            icon={<Layers3 className="h-5 w-5" />}
            className="animate-card"
          >
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th className="border-b border-theme-border bg-theme-bg-tertiary px-4 py-3 text-xs font-semibold uppercase tracking-wider text-theme-text-secondary">
                      {t('observatory.metric')}
                    </th>
                    {models.map((model) => (
                      <th
                        key={model.project_type}
                        className="border-b border-theme-border bg-theme-bg-tertiary px-4 py-3 text-xs font-semibold uppercase tracking-wider text-theme-text-secondary"
                      >
                        {t(projectCopy[model.project_type].name)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((row, rowIndex) => (
                    <tr key={metricRows[rowIndex].key} className="retro-theme:hover:bg-theme-accent-dim/50 fluent-theme:hover:bg-theme-bg-tertiary">
                      <td className="border-b border-theme-border-light px-4 py-3 text-sm font-medium text-theme-text-secondary">
                        {row.metric}
                      </td>
                      {models.map((model) => (
                        <td key={model.project_type} className="border-b border-theme-border-light px-4 py-3">
                          {row[model.project_type]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title={t('observatory.confusion')}
            subtitle={t('observatory.confusionSubtitle')}
            icon={<Database className="h-5 w-5" />}
            className="animate-card"
          >
            <div className="grid gap-5 lg:grid-cols-2">
              {models.map((model, index) => (
                <ConfusionMatrixChart
                  key={model.project_type}
                  model={model}
                  className="animate-card"
                />
              ))}
            </div>
          </Panel>

          <Panel
            title={t('observatory.metadata')}
            subtitle={t('observatory.metadataSubtitle')}
            icon={<FileCode2 className="h-5 w-5" />}
            className="animate-card"
          >
            <p className="mb-5 text-sm leading-relaxed text-theme-text-secondary">{t('observatory.sourceNote')}</p>
            <div className="grid gap-5 lg:grid-cols-2">
              {models.map((model, index) => (
                <div
                  key={model.project_type}
                  className="animate-card rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4"
                  style={{ animationDelay: `${index * 0.06}s` }}
                >
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <h4 className="text-sm font-semibold text-theme-text">{t(projectCopy[model.project_type].name)}</h4>
                    <Badge variant="neutral">{t('common.onnx')}</Badge>
                  </div>
                  <dl className="space-y-2 text-xs">
                    <div className="flex justify-between gap-4 border-b border-theme-border-light pb-2">
                      <dt className="text-theme-text-muted">{t('observatory.modelType')}</dt>
                      <dd className="text-end text-theme-text">{model.model_type}</dd>
                    </div>
                    <div className="flex justify-between gap-4 border-b border-theme-border-light pb-2">
                      <dt className="text-theme-text-muted">{t('common.version')}</dt>
                      <dd className="text-end font-mono text-theme-text" dir="ltr">
                        {model.model_version ?? '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4 border-b border-theme-border-light pb-2">
                      <dt className="text-theme-text-muted">{t('observatory.trained')}</dt>
                      <dd className="text-end text-theme-text" dir="auto">
                        {model.training_date ? formatDate(model.training_date) : '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4 border-b border-theme-border-light pb-2">
                      <dt className="text-theme-text-muted">{t('observatory.features')}</dt>
                      <dd className="text-end font-mono text-theme-text" dir="ltr">
                        {formatInteger(model.features.length)}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-4">
                    <p className="mb-2 text-xs font-medium text-theme-text-muted">{t('models.featuresUsed')}</p>
                    <div className="flex flex-wrap gap-2" dir="ltr">
                      {model.features.map((feature, featureIndex) => (
                        <span key={`${model.project_type}-${feature}`} className="badge badge-neutral font-mono text-[11px]">
                          {String(featureIndex + 1).padStart(2, '0')} · {feature}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          <div className="animate-card flex justify-end">
            <Link to="/training">
              <Button variant="primary" endIcon={<ArrowLeft className="rtl-forward h-4 w-4" aria-hidden="true" />}>
                {t('observatory.observeCta')}
              </Button>
            </Link>
          </div>
        </>
      )}
    </div>
  );
}