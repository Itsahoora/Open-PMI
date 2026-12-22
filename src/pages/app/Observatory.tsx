/**
 * The Observatory — mission control. A live status wall, not a card grid:
 * runtime readouts, the model ecosystem, recent experiments and launch
 * actions. Every number is real; every control does something.
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Boxes, FlaskConical, ScatterChart, Upload, AlertTriangle, Snowflake } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { clearPredictions, usePredictions } from '../../state/predictions';
import { GradientButton, GradientHero, GradientText } from '../../design/gradient';
import {
  EmptyState,
  GlassButton,
  Instrument,
  PageHeader,
  Readout,
  TaskBadge,
  LoadingPlate,
} from '../../design/primitives';

export function ObservatoryPage() {
  const { t, formatNumber, formatDate } = useI18n();
  const navigate = useNavigate();
  const { registry, capabilities, experiments, ready, refresh } = useRuntime();
  const predictions = usePredictions();

  if (!ready) return <LoadingPlate />;

  const loaded = registry.filter((entry) => entry.status === 'loaded');
  const broken = registry.filter(
    (entry) => entry.status === 'broken' || entry.status === 'missing_artifact',
  );
  const totalArtifacts = registry.reduce((sum, entry) => sum + (entry.artifact_size ?? 0), 0);
  // A note is a warning only when it states an actual failure: the
  // runtime has no inference at all, or the message names one. Healthy
  // informational notes (runtime versions, `ready`, `connected to …`)
  // must not render as amber warnings.
  const FAILURE_MARKERS = /not |unavailable|failed|cannot|error|missing|no /i;
  const warnings = (capabilities?.inferenceNotes ?? []).filter(
    (note) => capabilities?.inference === false || FAILURE_MARKERS.test(note),
  );

  return (
    <>
      {/* Welcome hero — the signature gradient sweep on a quiet surface */}
      <GradientHero className="instrument mb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <p className="eyebrow mb-1 flex items-center gap-1.5">
              <Snowflake size={11} aria-hidden="true" />
              {t('app.subtitle')}
            </p>
            <h1 className="display-title">
              <GradientText>{t('observatory.title')}</GradientText>
            </h1>
            <p className="text-sm text-polar-secondary mt-1">{t('observatory.subtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2 sm:ms-auto sm:self-center">
            <GradientButton onClick={() => navigate('/app/catalog')}>
              <Boxes size={15} />
              <span>{t('observatory.action.exploreModels')}</span>
            </GradientButton>
            <button
              type="button"
              className="polar-btn polar-btn-secondary"
              onClick={() => navigate('/app/training')}
            >
              <FlaskConical size={15} />
              <span>{t('observatory.action.train')}</span>
            </button>
          </div>
        </div>
      </GradientHero>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Runtime readouts */}
        <Instrument
          title={t('observatory.runtimeTitle')}
          eyebrow="runtime"
          className="lg:col-span-7"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Readout
              label={t('runtime.provider')}
              value={
                capabilities?.runtime === 'tauri-desktop'
                  ? t('runtime.desktop')
                  : capabilities?.runtime === 'engine-companion'
                    ? t('runtime.engine')
                    : t('runtime.browser')
              }
              mono={false}
              state={capabilities?.inference ? 'ok' : 'warn'}
            />
            <Readout
              label={t('runtime.inference')}
              value={capabilities?.inference ? 'READY' : 'OFFLINE'}
              state={capabilities?.inference ? 'ok' : 'error'}
            />
            <Readout
              label={t('runtime.python')}
              value={
                capabilities?.nativeTraining
                  ? 'OK'
                  : capabilities?.browserTraining
                    ? 'WEB'
                    : '—'
              }
              state={capabilities?.nativeTraining ? 'ok' : 'warn'}
            />
            <Readout
              label={t('common.size')}
              value={`${formatNumber(totalArtifacts / 1024, 0)} KB`}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {(capabilities?.inferenceNotes ?? []).map((note, index) => (
              <span key={index} className="polar-badge mono ltr-embed">
                {note}
              </span>
            ))}
            {capabilities?.nativeTraining && (
              <span className="polar-badge polar-badge-pine">{t('runtime.nativeTraining')}</span>
            )}
            {capabilities?.browserTraining && (
              <span className="polar-badge polar-badge-pine">{t('runtime.browserTraining')}</span>
            )}
            {capabilities?.modelImport && (
              <span className="polar-badge">{t('runtime.modelImport')}</span>
            )}
          </div>
        </Instrument>

        {/* Launchpad */}
        <Instrument
          title={t('observatory.launchTitle')}
          eyebrow="launch"
          className="lg:col-span-5"
        >
          <div className="grid gap-2">
            <LaunchAction
              icon={<Boxes size={16} />}
              label={t('observatory.action.exploreModels')}
              onClick={() => navigate('/app/catalog')}
            />
            <LaunchAction
              icon={<FlaskConical size={16} />}
              label={t('observatory.action.train')}
              onClick={() => navigate('/app/training')}
            />
            <LaunchAction
              icon={<ScatterChart size={16} />}
              label={t('observatory.action.analyse')}
              onClick={() => navigate('/app/analysis')}
            />
            <LaunchAction
              icon={<Upload size={16} />}
              label={t('observatory.action.import')}
              onClick={() => navigate('/app/catalog?import=1')}
            />
          </div>
        </Instrument>

        {/* Model ecosystem */}
        <Instrument
          title={t('observatory.modelsTitle')}
          eyebrow="models"
          className="lg:col-span-7"
          actions={
            <span className="text-xs text-polar-muted">
              {t('observatory.modelsRegistered', { count: String(registry.length) })} ·{' '}
              {t('observatory.modelsLoaded', { count: String(loaded.length) })}
            </span>
          }
        >
          {registry.length === 0 ? (
            <EmptyState
              title={t('catalog.none')}
              action={
                <GlassButton variant="secondary" onClick={() => navigate('/app/training')}>
                  {t('observatory.action.train')}
                </GlassButton>
              }
            />
          ) : (
            <table className="polar-table">
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('common.version')}</th>
                  <th>{t('studio.task')}</th>
                  <th>{t('common.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {registry.map((entry) => (
                  <tr key={entry.manifest.id}>
                    <td className="strong">
                      {entry.manifest.name}
                      {entry.legacy && (
                        <span className="polar-badge ms-2">{t('catalog.legacy')}</span>
                      )}
                    </td>
                    <td>
                      <span className="mono ltr-embed">{entry.manifest.version}</span>
                    </td>
                    <td>
                      <TaskBadge task={entry.manifest.task} />
                    </td>
                    <td>
                      <span
                        className={
                          entry.status === 'loaded'
                            ? 'polar-badge polar-badge-accent'
                            : entry.status === 'broken' || entry.status === 'missing_artifact'
                              ? 'polar-badge polar-badge-cranberry'
                              : 'polar-badge'
                        }
                      >
                        {t(`catalog.status.${entry.status}` as const)}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="polar-btn polar-btn-ghost text-xs"
                        onClick={() => navigate(`/app/models/${entry.manifest.id}`)}
                      >
                        {t('catalog.open')}
                        <ArrowRight size={12} className="rtl:rotate-180" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Instrument>

        {/* Recent experiments + predictions + notices */}
        <div className="lg:col-span-5 grid gap-4 content-start">
          <Instrument
            title={t('predictions.recentTitle')}
            eyebrow="predictions"
            actions={
              predictions.length > 0 ? (
                <span className="flex items-center gap-2">
                  <span className="text-xs text-polar-muted">
                    {t('predictions.recorded', { count: String(predictions.length) })}
                  </span>
                  <button
                    type="button"
                    className="polar-btn polar-btn-ghost text-xs"
                    onClick={() => clearPredictions()}
                  >
                    {t('predictions.clear')}
                  </button>
                </span>
              ) : undefined
            }
          >
            {predictions.length === 0 ? (
              <EmptyState title={t('predictions.empty')} seasonal={false} />
            ) : (
              <div className="grid gap-2">
                {predictions.slice(0, 4).map((prediction) => (
                  <button
                    key={prediction.id}
                    type="button"
                    className="glass-2 px-3 py-2 flex items-center gap-3 text-start"
                    onClick={() => navigate(`/app/models/${prediction.modelId}`)}
                  >
                    <span className="polar-badge polar-badge-accent shrink-0">
                      {prediction.modelName}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm truncate">{prediction.label}</span>
                      <span className="block text-xs text-polar-muted">
                        {formatDate(new Date(prediction.timestamp).toISOString())}
                      </span>
                    </span>
                    {prediction.confidence !== undefined && (
                      <span className="ms-auto mono text-xs text-polar-muted ltr-embed">
                        {formatNumber(prediction.confidence, 2)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </Instrument>

          <Instrument
            title={t('observatory.experimentsTitle')}
            eyebrow="experiments"
            actions={
              <button
                type="button"
                className="polar-btn polar-btn-ghost text-xs"
                onClick={() => void refresh()}
              >
                {t('common.refresh')}
              </button>
            }
          >
            {experiments.length === 0 ? (
              <EmptyState title={t('observatory.noExperiments')} seasonal={false} />
            ) : (
              <div className="grid gap-2">
                {experiments.slice(0, 4).map((record) => (
                  <div
                    key={record.id}
                    className="glass-2 px-3 py-2 flex items-center gap-3 cursor-pointer"
                    onClick={() => navigate('/app/experiments')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => event.key === 'Enter' && navigate('/app/experiments')}
                  >
                    <span
                      className={`polar-badge ${
                        record.status === 'succeeded' ? 'polar-badge-pine' : 'polar-badge-cranberry'
                      }`}
                    >
                      {t(`experiments.status.${record.status}` as const)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm truncate">{record.model_name}</div>
                      <div className="text-xs text-polar-muted">
                        {record.started_at ? formatDate(record.started_at) : '—'} ·{' '}
                        {t('common.duration')} {formatNumber(record.duration_ms / 1000, 1)}s
                      </div>
                    </div>
                    <span className="ms-auto mono text-xs text-polar-muted ltr-embed">
                      {record.metrics && 'accuracy' in (record.metrics as Record<string, unknown>)
                        ? formatNumber(
                            Number((record.metrics as Record<string, number>).accuracy),
                            3,
                          )
                        : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Instrument>

          <Instrument title={t('observatory.warningsTitle')} eyebrow="system">
            {broken.length === 0 && warnings.length === 0 ? (
              <p className="text-sm text-polar-success flex items-center gap-2">
                <span className="readout-dot" aria-hidden="true" />
                {t('observatory.noWarnings')}
              </p>
            ) : (
              <ul className="grid gap-2 text-xs">
                {broken.map((entry) => (
                  <li key={entry.manifest.id} className="flex gap-2 text-polar-danger">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span>
                      {entry.manifest.name}: {entry.error ?? t('catalog.loadError')}
                    </span>
                  </li>
                ))}
                {warnings.map((note, index) => (
                  <li key={index} className="flex gap-2 text-polar-warning">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span className="ltr-embed">{note}</span>
                  </li>
                ))}
              </ul>
            )}
          </Instrument>
        </div>
      </div>
    </>
  );
}

function LaunchAction({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="polar-btn polar-btn-secondary justify-start" onClick={onClick}>
      {icon}
      <span>{label}</span>
      <ArrowRight size={14} className="ms-auto rtl:rotate-180" />
    </button>
  );
}
