/**
 * Training Lab — a real job queue with live logs and progress parsed
 * from actual process output. Desktop runs the scikit-learn pipelines;
 * the browser runtime offers in-browser logistic-regression training.
 * Capabilities are reported honestly — unavailable buttons say why.
 */

import React from 'react';
import { FlaskConical, Ban, Trash2, Terminal } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { useToast } from '../../state/toasts';
import { EmptyState, GlassButton, Instrument, LoadingPlate, PageHeader } from '../../design/primitives';
import type { TrainingJob } from '../../types';

const DESKTOP_PIPELINES = [
  { model_id: 'titanic', script: 'train_titanic.py', dataset: 'titanic.csv', labelKey: 'training.startTitanic' },
  { model_id: 'diabetes', script: 'train_diabetes.py', dataset: 'diabetes.csv', labelKey: 'training.startDiabetes' },
] as const;

const BROWSER_PIPELINES = [
  { model_id: 'titanic', script: 'logistic-lr', dataset: 'titanic.csv', labelKey: 'training.startLrTitanic' },
  { model_id: 'diabetes', script: 'logistic-lr', dataset: 'diabetes.csv', labelKey: 'training.startLrDiabetes' },
] as const;

export function TrainingPage() {
  const { t, formatDate, formatNumber } = useI18n();
  const { capabilities, provider, jobs, ready, refresh, refreshExperiments } = useRuntime();
  const { toast } = useToast();

  if (!ready) return <LoadingPlate />;

  const nativeTraining = capabilities?.nativeTraining ?? false;
  const browserTraining = capabilities?.browserTraining ?? false;

  const start = async (spec: { model_id: string; script: string; dataset: string }) => {
    if (!provider) return;
    try {
      await provider.startTraining(spec);
      toast({ title: t('toast.trainingQueued'), variant: 'success' });
      await refresh();
    } catch (error) {
      toast({ title: t('toast.trainingFailed'), body: String(error), variant: 'error' });
    }
  };

  const cancel = async (jobId: string) => {
    if (!provider) return;
    try {
      await provider.cancelTraining(jobId);
    } catch (error) {
      toast({ title: t('toast.trainingFailed'), body: String(error), variant: 'error' });
    }
    await refresh();
  };

  const clearFinished = async () => {
    if (!provider) return;
    try {
      await provider.clearFinishedTraining();
    } catch (error) {
      toast({ title: t('toast.trainingFailed'), body: String(error), variant: 'error' });
      return;
    }
    await refreshExperiments();
    await refresh();
  };

  const activeJobs = jobs.filter((job) => job.status === 'running' || job.status === 'queued');

  return (
    <>
      <PageHeader
        title={t('training.title')}
        subtitle={t('training.subtitle')}
        actions={
          <GlassButton
            variant="secondary"
            onClick={() => void clearFinished()}
            disabled={jobs.length === activeJobs.length}
          >
            <Trash2 size={14} />
            {t('training.clearFinished')}
          </GlassButton>
        }
      />

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5 grid gap-4 content-start">
          <Instrument title={t('nav.training')} eyebrow="scikit-learn">
            <p className="text-xs text-polar-muted mb-3">
              {nativeTraining
                ? t('training.environmentNote', {
                    where: capabilities?.pythonDescription ?? 'python',
                  })
                : t('training.pythonRequired')}
            </p>
            <div className="grid gap-2">
              {DESKTOP_PIPELINES.map((pipeline) => (
                <GlassButton
                  key={pipeline.model_id}
                  variant="primary"
                  disabled={!nativeTraining || activeJobs.length > 0}
                  onClick={() => void start(pipeline)}
                >
                  <FlaskConical size={14} />
                  {t(pipeline.labelKey)}
                </GlassButton>
              ))}
            </div>
          </Instrument>

          <Instrument title={t('runtime.browserTraining')} eyebrow="in-browser">
            <p className="text-xs text-polar-muted mb-3">{t('training.browserNote')}</p>
            <div className="grid gap-2">
              {BROWSER_PIPELINES.map((pipeline) => (
                <GlassButton
                  key={pipeline.model_id}
                  variant="secondary"
                  disabled={!browserTraining || activeJobs.length > 0}
                  onClick={() => void start(pipeline)}
                >
                  <FlaskConical size={14} />
                  {t(pipeline.labelKey)}
                </GlassButton>
              ))}
            </div>
          </Instrument>
        </div>

        <Instrument
          title={t('training.queue')}
          eyebrow="queue"
          className="lg:col-span-7"
          actions={
            <span className="text-xs text-polar-muted">{t('training.jobsCount', { count: String(jobs.length) })}</span>
          }
        >
          {jobs.length === 0 ? (
            <EmptyState title={t('training.noJobs')} body={t('training.noLogs')} />
          ) : (
            <div className="grid gap-3">
              {jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  onCancel={() => void cancel(job.id)}
                  formatDate={formatDate}
                  formatNumber={formatNumber}
                />
              ))}
            </div>
          )}
        </Instrument>
      </div>
    </>
  );
}

function JobCard({
  job,
  onCancel,
  formatDate,
  formatNumber,
}: {
  job: TrainingJob;
  onCancel: () => void;
  formatDate: (value: string) => string;
  formatNumber: (value: number, digits?: number) => string;
}) {
  const { t } = useI18n();
  const running = job.status === 'running' || job.status === 'queued';
  const statusClass =
    job.status === 'succeeded'
      ? 'polar-badge-pine'
      : job.status === 'failed'
        ? 'polar-badge-cranberry'
        : job.status === 'cancelled'
          ? 'polar-badge-warning'
          : 'polar-badge-accent';

  return (
    <article className="glass-2 p-3 grid gap-2.5">
      <header className="flex items-center gap-2 flex-wrap">
        <span className={`polar-badge ${statusClass}`}>
          {t(`training.status.${job.status}` as const)}
        </span>
        <span className="text-sm">{t('training.jobFor', { model: job.model_id })}</span>
        {job.started_at && (
          <span className="text-xs text-polar-muted">{formatDate(job.started_at)}</span>
        )}
        {job.duration_ms != null && (
          <span className="text-xs text-polar-muted mono">
            {formatNumber(job.duration_ms / 1000, 1)}s
          </span>
        )}
        <span className="ms-auto" />
        {running && (
          <button type="button" className="polar-btn polar-btn-danger text-xs" onClick={onCancel}>
            <Ban size={12} />
            {t('training.cancel')}
          </button>
        )}
      </header>

      {(job.progress_percent != null || job.progress_step) && running && (
        <div>
          <div className="flex justify-between text-xs text-polar-muted mb-1">
            <span>{job.progress_step ?? ''}</span>
            <span className="mono">
              {job.progress_percent != null
                ? t('training.progress', { percent: String(job.progress_percent) })
                : ''}
            </span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${job.progress_percent ?? 4}%` }}
            />
          </div>
        </div>
      )}

      {job.error && (
        <div className="glass-2 p-2.5 text-xs text-polar-danger break-words">
          {job.error}
          {job.exit_code != null && (
            <div className="mt-1 opacity-75">
              {t('training.exitCode', { code: String(job.exit_code) })}
            </div>
          )}
        </div>
      )}

      {job.log_tail.length > 0 && (
        <details>
          <summary className="text-xs text-polar-muted cursor-pointer flex items-center gap-1.5">
            <Terminal size={12} />
            {t('training.logs')}
          </summary>
          <pre className="mono text-[0.68rem] text-polar-secondary mt-2 max-h-44 overflow-y-auto ltr-embed" dir="ltr">
            {job.log_tail.join('\n')}
          </pre>
        </details>
      )}
    </article>
  );
}
