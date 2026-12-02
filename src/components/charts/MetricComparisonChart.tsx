'use client';

import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { useI18n } from '../../i18n';
import type { ModelCatalogEntry, ProjectType } from '../../types';

interface MetricComparisonChartProps {
  models: ModelCatalogEntry[];
  metric: 'accuracy' | 'precision' | 'recall' | 'f1_score' | 'roc_auc';
  title: string;
  subtitle?: string;
  className?: string;
}

const metricLabels: Record<string, string> = {
  accuracy: 'metric.accuracy',
  precision: 'metric.precision',
  recall: 'metric.recall',
  f1_score: 'metric.f1Score',
  roc_auc: 'metric.rocAuc',
};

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

export function MetricComparisonChart({
  models,
  metric,
  title,
  subtitle,
  className,
}: MetricComparisonChartProps) {
  const { t, formatPercent, dir } = useI18n();
  const isRtl = dir === 'rtl';

  const chartData = models.map((model) => {
    const value = model.metrics?.[metric];
    return {
      name: t(projectNames[model.project_type] as any),
      value: typeof value === 'number' ? value * 100 : 0,
      hasValue: typeof value === 'number',
      projectType: model.project_type,
    };
  });

  const hasAnyData = chartData.some((d) => d.hasValue);

  if (!hasAnyData) {
    return (
      <div className={className} role="img" aria-label={t('observatory.noMetrics')}>
        <div className="panel p-8 text-center">
          <p className="text-theme-text-muted">{t('observatory.noMetrics')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={className} role="img" aria-label={title}>
      <div className="panel p-5">
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-theme-text">{title}</h4>
          {subtitle && <p className="mt-1 text-xs text-theme-text-muted">{subtitle}</p>}
        </div>
        <div style={{ height: 240 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout={isRtl ? 'vertical' : 'horizontal'}
              margin={{ top: 10, right: 10, left: isRtl ? 60 : 40, bottom: isRtl ? 40 : 30 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgb(var(--theme-border) / 0.5)"
                vertical={!isRtl}
                horizontal={isRtl}
              />
              <XAxis
                type="number"
                domain={[0, 'dataMax + 15']}
                tickFormatter={(value) => `${value.toFixed(0)}%`}
                tick={{ fontSize: 11, fill: 'rgb(var(--theme-text-muted))' }}
                axisLine={{ stroke: 'rgb(var(--theme-border))' }}
                tickLine={{ stroke: 'rgb(var(--theme-border))' }}
                orientation={isRtl ? 'top' : 'bottom'}
                reversed={isRtl}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={isRtl ? 80 : 60}
                tick={{ fontSize: 12, fill: 'rgb(var(--theme-text))', fontWeight: 500 }}
                axisLine={{ stroke: 'rgb(var(--theme-border))' }}
                tickLine={false}
                orientation={isRtl ? 'right' : 'left'}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgb(var(--theme-panel))',
                  border: '1px solid rgb(var(--theme-border))',
                  borderRadius: 'var(--radius-control)',
                  boxShadow: 'var(--shadow-elevation-lg)',
                }}
                labelStyle={{ color: 'rgb(var(--theme-text))' }}
                formatter={(value: unknown, name: unknown) => [
                  typeof value === 'number' ? `${value.toFixed(1)}%` : '—',
                  typeof name === 'string' ? metricLabels[name as string] : metricLabels[metric]
                ]}
                labelFormatter={(name) => t(name as any)}
              />
              <Legend
                wrapperStyle={{ paddingTop: '8px' }}
                iconType="circle"
                iconSize={8}
                formatter={(name) => t(name as any)}
              />
              <Bar
                dataKey="value"
                name={t(metricLabels[metric] as any)}
                radius={isRtl ? [6, 0, 0, 6] : [0, 6, 6, 0]}
                maxBarSize={36}
              >
                {chartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={projectColors[entry.projectType] || '#19D3B4'}
                    opacity={entry.hasValue ? 1 : 0.3}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 flex items-center justify-center gap-4 text-xs text-theme-text-muted">
          {chartData.map((entry) => (
            <span key={entry.projectType} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: projectColors[entry.projectType] }}
              />
              {t(projectNames[entry.projectType] as any)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}