import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Database,
  FileCode2,
  FlaskConical,
  Layers3,
  ShieldAlert,
} from 'lucide-react';
import { Panel, Badge } from '../components/ui';
import { listModelCatalog } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelCatalogEntry, ProjectType } from '../types';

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

const metricKeys: Array<[TranslationKey, 'accuracy' | 'precision' | 'recall' | 'f1_score' | 'roc_auc']> = [
  ['metric.accuracy', 'accuracy'],
  ['metric.precision', 'precision'],
  ['metric.recall', 'recall'],
  ['metric.f1Score', 'f1_score'],
  ['metric.rocAuc', 'roc_auc'],
];

export function Models() {
  const { t, formatPercent, formatDate, formatInteger } = useI18n();
  const [models, setModels] = useState<ModelCatalogEntry[] | null>(null);
  const [expanded, setExpanded] = useState<ProjectType | null>(null);

  useEffect(() => {
    let active = true;
    listModelCatalog()
      .then((entries) => active && setModels(entries))
      .catch(() => active && setModels([]));
    return () => {
      active = false;
    };
  }, []);

  if (models === null) {
    return (
      <div className="space-y-7">
        <div>
          <p className="section-kicker">{t('models.kicker')}</p>
          <h2 className="text-3xl font-bold text-theme-text">{t('models.title')}</h2>
        </div>
        <div className="panel skeleton h-48" aria-label={t('models.loading')} />
      </div>
    );
  }

  if (models.length === 0) {
    return (
      <div className="space-y-7">
        <header className="animate-card">
          <p className="section-kicker">{t('models.kicker')}</p>
          <h2 className="text-3xl font-bold text-theme-text">{t('models.title')}</h2>
          <p className="mt-2 text-sm text-theme-text-secondary">{t('models.subtitle')}</p>
        </header>
        <Panel title={t('models.emptyTitle')} subtitle={t('models.emptyText')} icon={<Activity className="h-5 w-5" />}>
          <Link to="/training" className="btn btn-primary">
            {t('observatory.observeCta')}
          </Link>
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <header className="animate-card flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="section-kicker">{t('models.kicker')}</p>
          <h2 className="text-3xl font-bold text-theme-text sm:text-4xl">{t('models.title')}</h2>
          <p className="mt-2 text-sm text-theme-text-secondary">{t('models.subtitle')}</p>
        </div>
        <Badge variant="primary" dot>
          {t('models.loadedCount', { count: formatInteger(models.length) })}
        </Badge>
      </header>

      <section className="grid gap-5">
        {models.map((model, index) => {
          const copy = projectCopy[model.project_type];
          const isExpanded = expanded === model.project_type;
          const Icon = model.project_type === 'titanic' ? FlaskConical : Activity;
          const matrix = model.metrics?.confusion_matrix;
          const validMatrix =
            Array.isArray(matrix) &&
            matrix.length === 2 &&
            matrix.every((row) => Array.isArray(row) && row.length === 2);

          return (
            <article
              key={model.project_type}
              className="panel animate-card"
              style={{ animationDelay: `${index * 0.08}s` }}
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-theme-border px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold text-theme-text">{t(copy.name)}</h3>
                    <p className="mt-1 text-xs text-theme-text-secondary">
                      {t(copy.description)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={model.status === 'ready' ? 'success' : 'danger'} dot>
                    {t(
                      model.status === 'ready'
                        ? 'status.ready'
                        : model.status === 'metadata_only'
                        ? 'status.metadataOnly'
                        : 'status.unavailable'
                    )}
                  </Badge>
                  {model.model_version && (
                    <Badge variant="neutral">{t('models.version', { version: model.model_version })}</Badge>
                  )}
                </div>
              </div>

              <div className="p-5">
                <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
                  {metricKeys.map(([label, key]) => {
                    const value = model.metrics?.[key];
                    return (
                      <div key={key} className="rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-theme-text-muted">
                          {t(label)}
                        </p>
                        <p className="mt-1 font-mono text-xl font-semibold text-theme-text" dir="ltr">
                          {typeof value === 'number' ? formatPercent(value) : '—'}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                    <p className="flex items-center gap-2 text-xs text-theme-text-muted">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('common.trainingDate')}
                    </p>
                    <p className="mt-2 text-sm font-medium text-theme-text" dir="auto">
                      {model.training_date ? formatDate(model.training_date) : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                    <p className="flex items-center gap-2 text-xs text-theme-text-muted">
                      <Layers3 className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('common.features')}
                    </p>
                    <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
                      {formatInteger(model.features.length)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                    <p className="flex items-center gap-2 text-xs text-theme-text-muted">
                      <Database className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('common.samples')}
                    </p>
                    <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
                      {model.dataset_info ? formatInteger(model.dataset_info.samples) : '—'}
                    </p>
                  </div>
                </div>

                {model.error && (
                  <p className="mt-4 flex items-start gap-2 rounded-xl border border-theme-danger/30 bg-theme-danger-dim p-3 text-xs text-theme-danger">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('observatory.error')}: {model.error}</span>
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setExpanded(isExpanded ? null : model.project_type)}
                    className="btn btn-secondary btn-sm"
                    aria-expanded={isExpanded}
                  >
                    {t(isExpanded ? 'models.collapse' : 'models.expand')}
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <Link
                    to={`/projects/${model.project_type}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-theme-accent hover:underline"
                  >
                    {t('models.openProject')}
                    <ArrowLeft className="rtl-forward h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {isExpanded && (
                  <div className="mt-5 grid gap-5 lg:grid-cols-2 animate-card">
                    <div>
                      <h4 className="mb-3 text-sm font-semibold text-theme-text">
                        {t('models.datasetDetails')}
                      </h4>
                      <dl className="space-y-2 text-xs">
                        {[
                          [t('common.dataset'), t(copy.dataset)],
                          [t('common.source'), model.dataset_info ? t(model.project_type === 'titanic' ? 'project.titanic.source' : 'project.diabetes.source') : '—'],
                          [t('common.target'), model.dataset_info ? t(model.project_type === 'titanic' ? 'project.titanic.target' : 'project.diabetes.target') : '—'],
                        ].map(([label, value]) => (
                          <div key={label} className="flex justify-between gap-4 border-b border-theme-border-light pb-2">
                            <dt className="text-theme-text-muted">{label}</dt>
                            <dd className="text-end text-theme-text">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="mt-3 text-xs leading-relaxed text-theme-text-secondary">
                        {t(model.project_type === 'titanic' ? 'project.titanic.datasetDescription' : 'project.diabetes.datasetDescription')}
                      </p>
                    </div>

                    <div>
                      <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('models.confusionMatrix')}</h4>
                      {validMatrix && matrix ? (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[18rem] text-center text-sm">
                            <thead>
                              <tr className="text-xs text-theme-text-muted">
                                <th className="p-2 text-start">{t('matrix.actualPredicted')}</th>
                                <th className="p-2">{t('matrix.negative')}</th>
                                <th className="p-2">{t('matrix.positive')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {matrix.map((row, rowIndex) => (
                                <tr key={rowIndex}>
                                  <th className="p-2 text-start text-xs text-theme-text-secondary">
                                    {t(rowIndex === 0 ? 'matrix.negative' : 'matrix.positive')}
                                  </th>
                                  {row.map((cell, cellIndex) => (
                                    <td
                                      key={cellIndex}
                                      className="p-3 font-mono text-lg font-semibold text-theme-text"
                                      style={{
                                        background: `rgb(var(--theme-accent) / ${0.08 + Math.min(cell, 100) / 500})`,
                                      }}
                                    >
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-xs text-theme-text-muted">{t('observatory.noMetrics')}</p>
                      )}
                    </div>

                    <div className="lg:col-span-2">
                      <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('models.featuresUsed')}</h4>
                      <div className="flex flex-wrap gap-2" dir="ltr">
                        {model.features.map((feature, index) => (
                          <span key={feature} className="badge badge-neutral font-mono">
                            {String(index + 1).padStart(2, '0')} · {feature}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {model.project_type === 'diabetes' && (
                  <div className="mt-5 flex items-start gap-2 rounded-xl border border-theme-warning/30 bg-theme-warning-dim p-3 text-xs text-theme-warning">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('disclaimer.full')}</span>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <Panel
        title={t('models.management')}
        subtitle={t('models.managementSubtitle')}
        icon={<FileCode2 className="h-5 w-5" />}
        className="animate-card"
      >
        <div className="grid gap-3 md:grid-cols-3">
          {[
            ['models.management1Title', 'models.management1Text'],
            ['models.management2Title', 'models.management2Text'],
            ['models.management3Title', 'models.management3Text'],
          ].map(([titleKey, textKey], index) => (
            <div
              key={titleKey}
              className="animate-card rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-4"
              style={{ animationDelay: `${index * 0.06}s` }}
            >
              <p className="text-sm font-semibold text-theme-text">{t(titleKey as TranslationKey)}</p>
              <p className="mt-2 text-xs leading-relaxed text-theme-text-secondary">
                {t(textKey as TranslationKey)}
              </p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}