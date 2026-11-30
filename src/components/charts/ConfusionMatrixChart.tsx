'use client';

import React from 'react';
import { useI18n } from '../../i18n';
import type { ModelCatalogEntry, ProjectType } from '../../types';

interface ConfusionMatrixChartProps {
  model: ModelCatalogEntry;
  className?: string;
}

const projectColors: Record<ProjectType, string> = {
  titanic: '#19D3B4',
  diabetes: '#FFB547',
};

export function ConfusionMatrixChart({ model, className }: ConfusionMatrixChartProps) {
  const { t, formatInteger, dir } = useI18n();
  const isRtl = dir === 'rtl';

  const matrix = model.metrics?.confusion_matrix;
  const validMatrix =
    Array.isArray(matrix) &&
    matrix.length === 2 &&
    matrix.every((row) => Array.isArray(row) && row.length === 2);

  if (!validMatrix) {
    return (
      <div className={className} role="img" aria-label={t('observatory.noMetrics')}>
        <div className="panel p-8 text-center">
          <p className="text-theme-text-muted">{t('observatory.noMetrics')}</p>
        </div>
      </div>
    );
  }

  const color = projectColors[model.project_type] || '#19D3B4';
  const maxCell = Math.max(...matrix.flat());

  return (
    <div className={className} role="img" aria-label={`${t(projectNames[model.project_type] as any)} confusion matrix`}>
      <div className="panel p-5">
        <h4 className="mb-4 text-sm font-semibold text-theme-text">{t(projectNames[model.project_type] as any)}</h4>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[18rem] text-center text-sm" dir="ltr">
            <thead>
              <tr className="text-xs text-theme-text-muted">
                <th className="p-3 text-start">{t('matrix.actualPredicted')}</th>
                <th className="p-3">{t('matrix.negative')}</th>
                <th className="p-3">{t('matrix.positive')}</th>
              </tr>
            </thead>
            <tbody>
              {matrix.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  <th className="p-3 text-start text-xs font-medium text-theme-text-secondary">
                    {t(rowIndex === 0 ? 'matrix.negative' : 'matrix.positive')}
                  </th>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="p-4 font-mono text-lg font-semibold text-theme-text transition-all duration-300"
                      style={{
                        background: `rgb(var(--theme-accent) / ${0.06 + Math.min(cell / (maxCell || 1), 1) / 4})`,
                        borderLeft: cellIndex === 0 ? `2px solid ${color}` : 'none',
                      }}
                    >
                      {formatInteger(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-theme-text-muted">
          <div className="flex items-center justify-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded" style={{ background: `rgb(var(--theme-accent) / 0.1)` }} />
            <span>{t('observatory.scaleNote') || 'Darker = higher count'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const projectNames: Record<ProjectType, string> = {
  titanic: 'project.titanic.name',
  diabetes: 'project.diabetes.name',
};