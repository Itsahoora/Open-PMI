import React from 'react';
import {
  Activity,
  Award,
  BarChart2,
  CalendarDays,
  CheckCircle,
  Database,
  FileText,
  Info,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { Badge, MetricCard, Panel, Table } from '../ui';
import { useI18n, type TranslationKey } from '../../i18n';
import type { ModelInfo, ProjectType } from '../../types';

interface ModelInfoPanelProps {
  modelInfo: ModelInfo | null;
  projectType: ProjectType;
}

type MetricKey = 'accuracy' | 'precision' | 'recall' | 'f1_score' | 'roc_auc';

interface MetricDescriptor {
  key: MetricKey;
  label: TranslationKey;
  icon: React.ReactNode;
}

const metricDescriptors: MetricDescriptor[] = [
  { key: 'accuracy', label: 'metric.accuracy', icon: <Target className="h-4 w-4" /> },
  { key: 'precision', label: 'metric.precision', icon: <Award className="h-4 w-4" /> },
  { key: 'recall', label: 'metric.recall', icon: <CheckCircle className="h-4 w-4" /> },
  { key: 'f1_score', label: 'metric.f1Score', icon: <BarChart2 className="h-4 w-4" /> },
  { key: 'roc_auc', label: 'metric.rocAuc', icon: <Activity className="h-4 w-4" /> },
];

interface ProjectCopy {
  name: TranslationKey;
  description: TranslationKey;
  source: TranslationKey;
  target: TranslationKey;
  datasetDescription: TranslationKey;
}

const projectCopy: Record<ProjectType, ProjectCopy> = {
  titanic: {
    name: 'project.titanic.datasetName',
    description: 'project.titanic.description',
    source: 'project.titanic.source',
    target: 'project.titanic.target',
    datasetDescription: 'project.titanic.datasetDescription',
  },
  diabetes: {
    name: 'project.diabetes.datasetName',
    description: 'project.diabetes.description',
    source: 'project.diabetes.source',
    target: 'project.diabetes.target',
    datasetDescription: 'project.diabetes.datasetDescription',
  },
};

interface MatrixRow {
  actual: string;
  predictedNegative: number;
  predictedPositive: number;
}

export function ModelInfoPanel({ modelInfo, projectType }: ModelInfoPanelProps) {
  const { t, formatPercent, formatInteger, formatDate } = useI18n();

  if (!modelInfo) {
    return (
      <Panel title={t('info.title')} subtitle={t('info.loading')} icon={<FileText className="h-5 w-5" />}>
        <div className="flex flex-col items-center gap-4 py-10 text-theme-text-muted" role="status">
          <span className="h-9 w-9 animate-spin rounded-full border-2 border-theme-accent border-t-transparent" />
          <p className="text-sm">{t('info.loading')}</p>
        </div>
      </Panel>
    );
  }

  const copy = projectCopy[projectType];
  const metrics = modelInfo.metrics;
  const matrix = metrics.confusion_matrix;
  const validMatrix =
    Array.isArray(matrix) &&
    matrix.length === 2 &&
    matrix.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        row.every((cell) => typeof cell === 'number')
    );

  const matrixRows: MatrixRow[] = validMatrix
    ? [
        {
          actual: t('matrix.negative'),
          predictedNegative: matrix[0][0],
          predictedPositive: matrix[0][1],
        },
        {
          actual: t('matrix.positive'),
          predictedNegative: matrix[1][0],
          predictedPositive: matrix[1][1],
        },
      ]
    : [];

  return (
    <div className="animate-page space-y-6">
      <Panel
        title={t('info.overview')}
        subtitle={t(copy.name)}
        icon={<FileText className="h-5 w-5" />}
        className="animate-card"
      >
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label={t('info.modelType')}
              value={modelInfo.model_type}
              icon={<Target className="h-4 w-4" />}
              className="animate-card stagger-1"
            />
            <MetricCard
              label={t('info.trainingDate')}
              value={formatDate(modelInfo.training_date)}
              icon={<CalendarDays className="h-4 w-4" />}
              className="animate-card stagger-2"
            />
            <MetricCard
              label={t('info.dataset')}
              value={t(copy.name)}
              icon={<Database className="h-4 w-4" />}
              className="animate-card stagger-3"
            />
            <MetricCard
              label={t('info.samples')}
              value={formatInteger(modelInfo.dataset_info.samples)}
              icon={<Activity className="h-4 w-4" />}
              className="animate-card stagger-4"
            />
          </div>

          <div className="border-t border-theme-border pt-4">
            <h4 className="text-sm font-semibold text-theme-text">{t('info.description')}</h4>
            <p className="mt-2 text-sm leading-relaxed text-theme-text-secondary">{t(copy.description)}</p>
          </div>

          <div className="border-t border-theme-border pt-4">
            <h4 className="text-sm font-semibold text-theme-text">{t('info.target')}</h4>
            <p className="mt-2 text-sm text-theme-text-secondary" dir="auto">
              {t(copy.target)}
            </p>
          </div>

          <div className="border-t border-theme-border pt-4">
            <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('info.tags')}</h4>
            <div className="flex flex-wrap gap-2">
              <Badge variant="primary">{t('common.classification')}</Badge>
              <Badge variant="info">{t('common.onnxRuntime')}</Badge>
              <Badge variant="neutral">{t('common.localOnly')}</Badge>
              <Badge variant="signal">{t('common.educational')}</Badge>
            </div>
          </div>
        </div>
      </Panel>

      <Panel
        title={t('info.performance')}
        subtitle={t('info.performanceSubtitle')}
        icon={<Award className="h-5 w-5" />}
        className="animate-card stagger-2"
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {metricDescriptors.map((descriptor, index) => {
            const value = metrics[descriptor.key];
            const hasValue = typeof value === 'number';
            const width = hasValue ? Math.max(0, Math.min(1, value)) * 100 : 0;

            return (
              <div
                key={descriptor.key}
                className="animate-card rounded-xl border border-theme-border bg-theme-bg-secondary/60 p-4"
                style={{ animationDelay: `${index * 0.06}s` }}
              >
                <MetricCard
                  label={t(descriptor.label)}
                  value={hasValue ? formatPercent(value) : '—'}
                  icon={descriptor.icon}
                />
                <div className="chart-track mt-3" aria-hidden="true">
                  <div className="bar-fill" style={{ width: `${width}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <p className="mt-4 text-xs text-theme-text-muted">{t('observatory.scoresSubtitle')}</p>

        <div className="mt-6 border-t border-theme-border pt-4">
          <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('metric.confusionMatrix')}</h4>
          {matrixRows.length ? (
            <Table<MatrixRow>
              columns={[
                { key: 'actual', header: t('matrix.actualPredicted') },
                {
                  key: 'predictedNegative',
                  header: t('matrix.negative'),
                  render: (row) => (
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatInteger(row.predictedNegative)}
                    </span>
                  ),
                },
                {
                  key: 'predictedPositive',
                  header: t('matrix.positive'),
                  render: (row) => (
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatInteger(row.predictedPositive)}
                    </span>
                  ),
                },
              ]}
              data={matrixRows}
              keyExtractor={(row) => row.actual}
            />
          ) : (
            <p className="text-sm text-theme-text-muted">{t('observatory.noMetrics')}</p>
          )}
        </div>
      </Panel>

      <Panel
        title={t('info.dataset')}
        subtitle={t(copy.name)}
        icon={<Database className="h-5 w-5" />}
        className="animate-card stagger-3"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-4">
            <p className="text-xs text-theme-text-muted">{t('common.source')}</p>
            <p className="mt-2 text-sm font-medium text-theme-text" dir="auto">
              {t(copy.source)}
            </p>
          </div>
          <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-4">
            <p className="text-xs text-theme-text-muted">{t('common.target')}</p>
            <p className="mt-2 text-sm font-medium text-theme-text" dir="auto">
              {t(copy.target)}
            </p>
          </div>
          <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-4">
            <p className="text-xs text-theme-text-muted">{t('common.samples')}</p>
            <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
              {formatInteger(modelInfo.dataset_info.samples)}
            </p>
          </div>
          <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/50 p-4">
            <p className="text-xs text-theme-text-muted">{t('common.features')}</p>
            <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
              {formatInteger(modelInfo.dataset_info.features)}
            </p>
          </div>
        </div>
        <p className="mt-4 border-t border-theme-border pt-4 text-sm leading-relaxed text-theme-text-secondary">
          {t(copy.datasetDescription)}
        </p>
      </Panel>

      <Panel
        title={t('info.features')}
        subtitle={t('common.technical')}
        icon={<BarChart2 className="h-5 w-5" />}
        className="animate-card stagger-4"
      >
        <div className="flex flex-wrap gap-2" dir="ltr">
          {modelInfo.features.map((feature, index) => (
            <Badge key={feature} variant="neutral" className="font-mono">
              {String(index + 1).padStart(2, '0')} · {feature}
            </Badge>
          ))}
        </div>
      </Panel>

      <Panel
        title={t('info.disclaimer')}
        subtitle={t(projectType === 'diabetes' ? 'disclaimer.short' : 'common.educational')}
        icon={<Info className="h-5 w-5" />}
        variant="elevated"
        className="animate-card stagger-5"
      >
        <div className="flex items-start gap-3 rounded-xl border border-theme-warning/30 bg-theme-warning-dim p-4">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-theme-warning" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-theme-warning">{t('info.disclaimerLabel')}</p>
            <p className="mt-1 text-sm leading-relaxed text-theme-text-secondary">
              {t(projectType === 'diabetes' ? 'disclaimer.full' : 'disclaimer.short')}
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
