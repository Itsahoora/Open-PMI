'use client';

import React from 'react';
import {
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { useI18n, type TranslationKey } from '../../i18n';
import type { ModelCatalogEntry, ProjectType } from '../../types';

interface RadarChartProps {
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

const projectNames: Record<ProjectType, string> = {
  titanic: 'project.titanic.name',
  diabetes: 'project.diabetes.name',
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function getMetricValue(metrics: ModelCatalogEntry['metrics'], key: string): number | null {
  if (!metrics) return null;
  const val = metrics[key as keyof typeof metrics];
  return isFiniteNumber(val) ? val : null;
}

export function RadarChartComponent({ models, className }: RadarChartProps) {
  const { t, dir } = useI18n();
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

  const radarData = metricConfig.map((metric) => {
    const entry: Record<string, string | number> = { metric: t(metric.label as TranslationKey) };
    for (const model of readyModels) {
      const value = getMetricValue(model.metrics, metric.key);
      entry[model.project_type] = typeof value === 'number' ? value * 100 : 0;
    }
    return entry;
  });

  return (
    <div className={className} role="img" aria-label={t('observatory.scores')}>
      <div className="panel p-5">
        <h4 className="mb-4 text-sm font-semibold text-theme-text">{t('observatory.scores')}</h4>
        <p className="mb-4 text-xs text-theme-text-muted">{t('observatory.scaleNote')}</p>
        <div style={{ height: 280 }}>
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart cx="50%" cy="50%" outerRadius="75%" data={radarData}>
              <PolarGrid
                gridType="polygon"
                stroke="rgb(var(--theme-border) / 0.5)"
                radialLines={false}
              />
              <PolarAngleAxis
                dataKey="metric"
                tick={{ fontSize: 11, fill: 'rgb(var(--theme-text-secondary))', fontWeight: 500 }}
                tickFormatter={(value) => t(value as any)}
              />
              <PolarRadiusAxis
                domain={[0, 100]}
                tickCount={5}
                angle={isRtl ? 180 : 90}
                tick={{ fontSize: 10, fill: 'rgb(var(--theme-text-muted))' }}
                tickFormatter={(value) => `${value}%`}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgb(var(--theme-panel))',
                  border: '1px solid rgb(var(--theme-border))',
                  borderRadius: 'var(--radius-control)',
                  boxShadow: 'var(--shadow-elevation-lg)',
                }}
                labelFormatter={(label) => t(label as any)}
                formatter={(value: unknown) => [typeof value === 'number' ? `${value.toFixed(1)}%` : '—', 'Score']}
              />
              <Legend
                wrapperStyle={{ paddingTop: '8px' }}
                iconType="circle"
                iconSize={8}
                formatter={(name) => t(name as any)}
              />
              {readyModels.map((model) => (
                <Radar
                  key={model.project_type}
                  name={t(projectNames[model.project_type] as any)}
                  dataKey={model.project_type}
                  stroke={projectColors[model.project_type] || '#19D3B4'}
                  fill={projectColors[model.project_type] || '#19D3B4'}
                  fillOpacity={0.12}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5, strokeWidth: 2 }}
                />
              ))}
            </RadarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-xs text-theme-text-muted">
          {readyModels.map((model) => (
            <span key={model.project_type} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: projectColors[model.project_type] }}
              />
              {t(projectNames[model.project_type] as any)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}