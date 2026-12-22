/**
 * Model Studio — the per-model research workspace.
 *
 * * The inference console renders from the manifest's declared inputs
 *   (integer / float / categorical), validates locally, then calls the
 *   generic `run_inference` contract.
 * * The evaluation panel runs the model over its referenced dataset and
 *   derives every chart from the actual scored rows.
 */

import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Play, FlaskConical, ShieldAlert } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { recordPrediction } from '../../state/predictions';
import { ProcessingBar } from '../../design/gradient';
import { useToast } from '../../state/toasts';
import {
  GlassButton,
  Instrument,
  KeyValue,
  LoadingPlate,
  PageHeader,
  StatusBadge,
  TaskBadge,
} from '../../design/primitives';
import {
  ConfusionMatrixChart,
  DistributionChart,
  PrCurveChart,
  RocCurveChart,
} from '../../components/charts/PolarCharts';
import type {
  EvaluationRun,
  InferenceResult,
  InputField,
  RegistryEntry,
} from '../../types';
import { coerceInput, ContractError } from '../../runtime/models';

export function ModelStudioPage() {
  const { modelId = '' } = useParams();
  const { t, formatNumber, formatPercent, formatDate } = useI18n();
  const navigate = useNavigate();
  const { registry, provider, ready, refreshRegistry } = useRuntime();
  const { toast } = useToast();
  const entry = useMemo(
    () => registry.find((item) => item.manifest.id === modelId) ?? null,
    [registry, modelId],
  );

  const [values, setValues] = useState<Record<string, unknown>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<InferenceResult | null>(null);
  const [running, setRunning] = useState(false);
  const [evaluation, setEvaluation] = useState<EvaluationRun | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  React.useEffect(() => {
    // Seed form defaults from the manifest on model switch.
    if (!entry) return;
    const seeded: Record<string, unknown> = {};
    entry.manifest.inputs.forEach((field) => {
      seeded[field.name] = field.default ?? (field.kind === 'categorical' ? field.options?.[0] : null);
    });
    setValues(seeded);
    setFieldErrors({});
    setResult(null);
    setEvaluation(null);
    setEvalError(null);
  }, [entry?.manifest.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return <LoadingPlate />;
  if (!entry) {
    return (
      <div className="grid gap-4">
        <PageHeader title={t('studio.title')} />
        <div className="glass instrument">
          <p className="text-sm">{t('studio.notLoaded')}</p>
          <GlassButton variant="secondary" className="mt-3" onClick={() => navigate('/app/catalog')}>
            <ArrowLeft size={14} className="rtl:rotate-180" />
            {t('studio.backToCatalog')}
          </GlassButton>
        </div>
      </div>
    );
  }

  const manifest = entry.manifest;
  const loaded = entry.status === 'loaded';

  const ensureLoaded = async (): Promise<boolean> => {
    if (!provider) return false;
    if (loaded) return true;
    try {
      await provider.loadModel(manifest.id);
      await refreshRegistry();
      return true;
    } catch (error) {
      toast({ title: t('toast.modelLoadFailed'), body: String(error), variant: 'error' });
      return false;
    }
  };

  const run = async () => {
    if (!provider) return;
    const errors: Record<string, string> = {};
    const payload: Record<string, unknown> = {};
    for (const field of manifest.inputs) {
      try {
        const coerced = coerceInput(field, values[field.name]);
        if (coerced !== null) payload[field.name] = coerced;
      } catch (error) {
        errors[field.name] = error instanceof ContractError ? error.message : String(error);
      }
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    if (!(await ensureLoaded())) return;
    setRunning(true);
    try {
      const output = await provider.runInference(manifest.id, payload);
      setResult(output);
      // Persist a real history entry — the Observatory reads these.
      const inputs: Record<string, number | string> = {};
      for (const [key, value] of Object.entries(payload)) {
        if (typeof value === 'number' || typeof value === 'string') inputs[key] = value;
      }
      const confidence =
        output.prediction.confidence != null
          ? Number(output.prediction.confidence)
          : output.prediction.positive_probability != null
            ? Number(output.prediction.positive_probability)
            : undefined;
      recordPrediction({
        modelId: manifest.id,
        modelName: manifest.name,
        inputs,
        label: String(output.prediction.predicted_label ?? output.prediction.predicted_class ?? '—'),
        confidence: confidence != null && Number.isFinite(confidence) ? confidence : undefined,
      });
    } catch (error) {
      toast({ title: t('toast.inferenceFailed'), body: String(error), variant: 'error' });
    } finally {
      setRunning(false);
    }
  };

  const evaluate = async () => {
    if (!provider) return;
    if (!(await ensureLoaded())) return;
    setEvaluating(true);
    setEvalError(null);
    try {
      const run = await provider.evaluateModel(manifest.id);
      setEvaluation(run);
    } catch (error) {
      setEvalError(String(error));
    } finally {
      setEvaluating(false);
    }
  };

  const metrics = (manifest.metrics ?? {}) as Record<string, unknown>;
  const hasRecordedMetrics = Object.keys(metrics).length > 0;

  return (
    <>
      <PageHeader
        title={manifest.name}
        subtitle={manifest.description}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={entry.status} />
            <TaskBadge task={manifest.task} />
            <span className="polar-badge mono ltr-embed">v{manifest.version}</span>
            {loaded ? (
              <GlassButton
                variant="ghost"
                onClick={() =>
                  provider
                    ?.unloadModel(manifest.id)
                    .then(() => refreshRegistry())
                    .then(() => toast({ title: t('toast.modelUnloaded', { name: manifest.name }), variant: 'info' }))
                    .catch((error) =>
                      toast({ title: t('toast.modelLoadFailed'), body: String(error), variant: 'error' }),
                    )
                }
              >
                {t('studio.unloadModel')}
              </GlassButton>
            ) : (
              <GlassButton
                variant="primary"
                onClick={() =>
                  provider
                    ?.loadModel(manifest.id)
                    .then(() => refreshRegistry())
                    .then(() => toast({ title: t('toast.modelLoaded', { name: manifest.name }), variant: 'success' }))
                    .catch((error) =>
                      toast({ title: t('toast.modelLoadFailed'), body: String(error), variant: 'error' }),
                    )
                }
              >
                {t('studio.loadModel')}
              </GlassButton>
            )}
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Inference console */}
        <Instrument
          title={t('studio.console')}
          eyebrow="inference"
          className="lg:col-span-5"
          actions={
            <span className="text-xs text-polar-muted">{t('studio.consoleHint')}</span>
          }
        >
          <div className="grid gap-3">
            {manifest.inputs.map((field) => (
              <InputControl
                key={field.name}
                field={field}
                value={values[field.name]}
                error={fieldErrors[field.name]}
                onChange={(value) =>
                  setValues((previous) => ({ ...previous, [field.name]: value }))
                }
              />
            ))}
            <GlassButton variant="primary" disabled={running} onClick={() => void run()}>
              <Play size={14} />
              {running ? t('studio.running') : t('studio.run')}
            </GlassButton>
            {running && <ProcessingBar label={t('studio.running')} className="mt-3" />}
          </div>

          {result && (
            <div className="mt-4 glass-2 p-4">
              <div className="eyebrow mb-3">{t('studio.result')}</div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <div className="readout">{result.prediction.predicted_label ?? result.prediction.predicted_class ?? '—'}</div>
                  <div className="readout-label">{t('studio.result')}</div>
                </div>
                <div>
                  <div className="readout">
                    {result.prediction.positive_probability != null
                      ? formatPercent(result.prediction.positive_probability)
                      : '—'}
                  </div>
                  <div className="readout-label">{t('studio.probability')}</div>
                </div>
                <div>
                  <div className="readout">{formatPercent(result.prediction.confidence)}</div>
                  <div className="readout-label">{t('studio.confidence')}</div>
                </div>
              </div>
              <p className="text-xs text-polar-muted mt-3 text-center">
                {t('studio.elapsed', { ms: formatNumber(result.elapsed_ms, 1) })}
              </p>
              {result.disclaimer && (
                <div className="flex gap-2 mt-3 text-xs text-polar-warning">
                  <ShieldAlert size={14} className="shrink-0 mt-0.5" />
                  <span>{result.disclaimer}</span>
                </div>
              )}
            </div>
          )}
        </Instrument>

        {/* Model information */}
        <Instrument title={t('studio.modelInfo')} eyebrow="model" className="lg:col-span-7">
          <div className="grid sm:grid-cols-2 gap-x-6">
            <KeyValue label={t('studio.framework')}>
              <span className="mono ltr-embed">
                {String(
                  (manifest.framework as Record<string, unknown> | null)?.name ??
                    manifest.format.toUpperCase(),
                )}
              </span>
            </KeyValue>
            <KeyValue label={t('studio.datasetInfo')}>
              {manifest.dataset?.name ?? t('common.none')}
            </KeyValue>
            <KeyValue label={t('catalog.artifactHash')}>
              <span className="mono ltr-embed text-xs">
                {manifest.artifact?.sha256 ? `${manifest.artifact.sha256.slice(0, 16)}…` : '—'}
              </span>
            </KeyValue>
            <KeyValue label={t('catalog.trainedOn')}>
              {manifest.training_date ? formatDate(manifest.training_date) : '—'}
            </KeyValue>
            <KeyValue label={t('common.samples')}>
              {manifest.dataset?.samples != null ? formatNumber(manifest.dataset.samples, 0) : '—'}
            </KeyValue>
            <KeyValue label={t('common.features')}>{manifest.features.length}</KeyValue>
          </div>
          {manifest.limitations && (
            <div className="mt-3 glass-2 p-3 text-xs text-polar-secondary">{manifest.limitations}</div>
          )}
          {manifest.training && (
            <details className="mt-3">
              <summary className="text-xs text-polar-muted cursor-pointer">
                {t('studio.trainingConfig')}
              </summary>
              <pre className="mono text-[0.68rem] text-polar-secondary mt-2 overflow-x-auto ltr-embed" dir="ltr">
                {JSON.stringify(manifest.training, null, 2)}
              </pre>
            </details>
          )}
        </Instrument>

        {/* Recorded metrics */}
        {hasRecordedMetrics && (
          <Instrument
            title={t('studio.holdoutMetrics')}
            eyebrow="metrics"
            className="lg:col-span-4"
          >
            <div className="grid grid-cols-2 gap-3">
              {(['accuracy', 'precision', 'recall', 'f1_score', 'roc_auc'] as const).map((key) =>
                typeof metrics[key] === 'number' ? (
                  <div key={key} className="glass-2 px-3 py-2">
                    <div className="readout" style={{ fontSize: '1.15rem' }}>
                      {formatPercent(Number(metrics[key]), 1)}
                    </div>
                    <div className="readout-label">
                      {t(`common.${key === 'f1_score' ? 'f1' : key === 'roc_auc' ? 'auc' : key}` as never)}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
            {Array.isArray(metrics.confusion_matrix) && (
              <div className="mt-3">
                <ConfusionMatrixChart matrix={metrics.confusion_matrix as number[][]} />
              </div>
            )}
          </Instrument>
        )}

        {/* Live evaluation */}
        <Instrument
          title={t('studio.evaluation')}
          eyebrow="evaluation"
          className="lg:col-span-8"
          actions={
            <GlassButton variant="secondary" disabled={evaluating || !loaded} onClick={() => void evaluate()}>
              <FlaskConical size={14} />
              {evaluating ? t('studio.evaluating') : t('studio.evaluate')}
            </GlassButton>
          }
        >
          <p className="text-xs text-polar-muted mb-3">{t('studio.evaluateHint')}</p>
          {evalError && <div className="glass-2 p-3 text-xs text-polar-danger mb-3">{evalError}</div>}
          {!evaluation && !evalError && !loaded && (
            <div className="empty-state py-8">
              <p className="text-xs text-polar-muted">{t('studio.notLoaded')}</p>
            </div>
          )}
          {evaluation && (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-3 text-xs text-polar-muted">
                <span>{t('studio.evaluatedRows', { count: String(evaluation.summary.rows) })}</span>
                {evaluation.summary.accuracy != null && (
                  <span>
                    {t('common.accuracy')}:{' '}
                    <span className="mono text-polar-text">
                      {formatNumber(evaluation.summary.accuracy, 4)}
                    </span>
                  </span>
                )}
                {evaluation.summary.roc_auc != null && (
                  <span>
                    {t('common.auc')}:{' '}
                    <span className="mono text-polar-text">
                      {formatNumber(evaluation.summary.roc_auc, 4)}
                    </span>
                  </span>
                )}
                {evaluation.metrics_note && (
                  <span className="text-polar-warning">{evaluation.metrics_note}</span>
                )}
              </div>
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <div className="eyebrow mb-2">{t('studio.confusion')}</div>
                  <ConfusionMatrixChart matrix={evaluation.summary.confusion_matrix} />
                </div>
                <div>
                  <div className="eyebrow mb-2">{t('studio.roc')}</div>
                  <RocCurveChart summary={evaluation.summary} />
                </div>
                <div>
                  <div className="eyebrow mb-2">{t('studio.pr')}</div>
                  <PrCurveChart rows={evaluation.rows} />
                </div>
                <div>
                  <div className="eyebrow mb-2">{t('studio.distribution')}</div>
                  <DistributionChart distribution={evaluation.summary.prediction_distribution} />
                </div>
              </div>
            </div>
          )}
        </Instrument>
      </div>
    </>
  );
}

/** One input rendered from the manifest field spec. */
function InputControl({
  field,
  value,
  error,
  onChange,
}: {
  field: InputField;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const label = field.label ?? field.name;
  return (
    <label className="grid gap-1">
      <span className="text-xs text-polar-secondary flex items-baseline gap-2">
        {label}
        {field.required && <span className="text-polar-cranberry">*</span>}
        {field.unit && <span className="text-polar-muted">({field.unit})</span>}
      </span>
      {field.kind === 'categorical' ? (
        <select
          className="polar-input"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="polar-input"
          type="number"
          inputMode={field.kind === 'integer' ? 'numeric' : 'decimal'}
          step={field.kind === 'integer' ? 1 : 'any'}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          value={value === null || value === undefined ? '' : String(value)}
          onChange={(event) =>
            onChange(event.target.value === '' ? null : Number(event.target.value))
          }
        />
      )}
      {error && <span className="text-xs text-polar-danger">{error}</span>}
    </label>
  );
}
