'use client';

import React from 'react';
import { useI18n, type TranslationKey } from '../../i18n';
import type { ModelCatalogEntry, ProjectType } from '../../types';

interface MetricBarsChartProps {
  models: ModelCatalogEntry[];
  className?: string;
}

const metricConfig = [
  { key: 'accuracy', label: 'metric.accuracy' },
  { key: 'precision', label: 'metric.precision' },
  { key: 'recall', label: 'metric.recall' },
  { key: 'f1_score', label: 'metric.f1Score' },
  { key: 'roc_auc', label: 'metric.rocAuc' },
];

const projectColors: Record<ProjectType, string> = {
  titanic: '#19D3B4',
  diabetes: '#FFB547',
};

const projectNames: Record<ProjectType, 'project.titanic.name' | 'project.diabetes.name'> = {
  titanic: 'project.titanic.name',
  diabetes: 'project.diabetes.name',
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function getMetricValue(metrics: ModelCatalogEntry['metrics'], key: string): number | null {
  if (!metrics) return null;
  const val = metrics[key as keyof typeof metrics];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function MetricBarsChart({ models, className }: MetricBarsChartProps) {
  const { t, formatPercent, dir } = useI18n();
  const isRtl = dir === 'rtl';

  const readyModels = models.filter((m) => m.status === 'ready' && m.metrics);
  const hasData = readyModels.length > 0;

  if (!hasData) {
    return (
      <div className={className} role="img" aria-label={t('observatory.noMetrics')}>
        <div className="panel p-8 text-center">
          <p className="text-theme-text-muted">{t('observatory.noMetrics')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={className} role="img" aria-label={t('observatory.scores')}>
      <div className="panel p-5">
        <h4 className="mb-4 text-sm font-semibold text-theme-text">{t('observatory.scores')}</h4>
        <p className="mb-5 text-xs text-theme-text-muted">{t('observatory.scaleNote')}</p>
        <div className="space-y-6">
          {metricConfig.map((metric, metricIndex) => (
            <div
              key={metric.key}
              className="animate-card"
              style={{ animationDelay: `${metricIndex * 0.04}s` }}
            >
              <p className="mb-3 text-sm font-semibold text-theme-text">{t(metric.label as TranslationKey)}</p>
              <div className="space-y-3">
                {readyModels.map((model) => {
                  const value = getMetricValue(model.metrics, metric.key);
                  const valid = value !== null;
                  const width = valid ? Math.max(0, Math.min(100, (value as number) * 100)) : 0;
                  const label = `${t(projectNames[model.project_type] as TranslationKey)} — ${t(metric.label as TranslationKey)}: ${valid ? formatPercent(value as number) : '—'}`;
                  return (
                    <div
                      key={`${metric.key}-${model.project_type}`}
                      className="grid gap-2 sm:grid-cols-[11rem_minmax(0,1fr)_5rem] sm:items-center"
                    >
                      <p className="text-xs text-theme-text-secondary">{t(projectNames[model.project_type] as TranslationKey)}</p>
                      <div
                        role="img"
                        aria-label={label}
                        className="chart-track"
                        style={{ transformOrigin: isRtl ? 'right center' : 'left center' }}
                      >
                        <div
                          className="bar-fill"
                          style={{
                            width: `${width}%`,
                            background: `linear-gradient(90deg, ${projectColors[model.project_type]}, ${projectColors[model.project_type]}CC)`,
                            transformOrigin: isRtl ? 'right center' : 'left center',
                          }}
                        />
                        <span className="sr-only">{label}</span>
                      </div>
                      <p className="font-mono text-xs tabular-nums text-theme-text text-end" dir="ltr">
                        {valid ? formatPercent(value as number) : '—'}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}