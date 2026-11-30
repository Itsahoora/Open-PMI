import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  Database,
  FileText,
  FlaskConical,
  Layers3,
  ShieldCheck,
  Target,
  Zap,
} from 'lucide-react';
import { cn } from '../utils/cn';
import { Badge, MetricCard, Panel } from '../components/ui';
import { TitanicForm } from '../components/projects/TitanicForm';
import { ModelInfoPanel } from '../components/projects/ModelInfoPanel';
import { getModelInfo } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelInfo } from '../types';

const methodology: Array<{ label: TranslationKey; text: TranslationKey }> = [
  { label: 'project.preprocessing', text: 'project.titanic.preprocessingText' },
  { label: 'project.modelLabel', text: 'training.step2' },
  { label: 'project.validation', text: 'project.titanic.validationText' },
  { label: 'project.export', text: 'training.step3' },
];

const limitations: TranslationKey[] = [
  'project.titanic.limits1',
  'project.titanic.limits2',
  'project.titanic.limits3',
  'project.titanic.limits4',
];

const references: Array<{ label: TranslationKey; href: string }> = [
  { label: 'project.references.kaggleTitanic', href: 'https://www.kaggle.com/c/titanic' },
  { label: 'project.references.scikitLearn', href: 'https://scikit-learn.org' },
  { label: 'project.references.onnxSpec', href: 'https://onnx.ai' },
];

export function TitanicProject() {
  const { t } = useI18n();
  const [modelInfo, setModelInfo] = useState<ModelInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [activeTab, setActiveTab] = useState<'predict' | 'info'>('predict');

  useEffect(() => {
    let active = true;

    getModelInfo('titanic')
      .then((info) => {
        if (active) setModelInfo(info);
      })
      .catch((err) => {
        console.error('Failed to load model info:', err);
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="animate-page space-y-8">
      <header className="animate-card flex flex-wrap items-start justify-between gap-5">
        <div className="flex items-start gap-4">
          <Link
            to="/projects"
            aria-label={t('project.back')}
            className="rounded-xl border border-theme-border p-2.5 text-theme-text-secondary transition-colors hover:text-theme-accent hover:bg-theme-accent-dim"
          >
            <ChevronLeft className="rtl-forward h-5 w-5" aria-hidden="true" />
          </Link>
          <span className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-theme-accent-dim text-theme-accent shadow-glow">
            <FlaskConical className="h-7 w-7" aria-hidden="true" />
          </span>
          <div>
            <div className="flex items-center gap-3 mb-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-theme-accent-dim/50 text-theme-accent">
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <p className="section-kicker">{t('projects.kicker')}</p>
            </div>
            <h1 className="text-3xl font-bold text-theme-text sm:text-5xl tracking-tight">{t('project.titanic.name')}</h1>
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-theme-text-secondary">
              {t('project.titanic.short')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={loadError ? 'danger' : loading ? 'warning' : 'success'} dot>
            {loadError ? t('status.failed') : loading ? t('project.loading') : t('status.ready')}
          </Badge>
          <Badge variant="primary">{t('common.classification')}</Badge>
          <Badge variant="neutral">{t('common.tabular')}</Badge>
          <Badge variant="info">{t('common.onnxRuntime')}</Badge>
          <Badge variant="signal">{t('common.localOnly')}</Badge>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="animate-card flex items-start gap-4 rounded-2xl border border-theme-danger/30 bg-theme-danger-dim p-5"
        >
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-theme-danger" aria-hidden="true" />
          <div>
            <p className="font-semibold text-theme-danger">{t('form.errorTitle')}</p>
            <p className="mt-2 text-sm text-theme-text-secondary">{t('project.loadError')}</p>
          </div>
        </div>
      )}

      <div className="flex gap-2 border-b border-theme-border" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'predict'}
          aria-controls="predict-panel"
          id="predict-tab"
          onClick={() => setActiveTab('predict')}
          className={cn(
            'flex items-center gap-2 rounded-t-lg border-b-2 px-5 py-3 text-sm font-semibold transition-colors -mb-[1px]',
            activeTab === 'predict'
              ? 'border-theme-accent text-theme-accent'
              : 'border-transparent text-theme-text-secondary hover:text-theme-text'
          )}
        >
          <FlaskConical className="h-4 w-4" aria-hidden="true" />
          {t('project.prediction')}
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'info'}
          aria-controls="info-panel"
          id="info-tab"
          onClick={() => setActiveTab('info')}
          className={cn(
            'flex items-center gap-2 rounded-t-lg border-b-2 px-5 py-3 text-sm font-semibold transition-colors -mb-[1px]',
            activeTab === 'info'
              ? 'border-theme-accent text-theme-accent'
              : 'border-transparent text-theme-text-secondary hover:text-theme-text'
          )}
        >
          <FileText className="h-4 w-4" aria-hidden="true" />
          {t('project.modelInfo')}
        </button>
      </div>

      {activeTab === 'predict' && (
        <div id="predict-panel" role="tabpanel" aria-labelledby="predict-tab" className="animate-card">
          <TitanicForm />
        </div>
      )}

      {activeTab === 'info' && (
        <div id="info-panel" role="tabpanel" aria-labelledby="info-tab" className="animate-card">
          <ModelInfoPanel modelInfo={modelInfo} projectType="titanic" />
        </div>
      )}

      <Panel
        title={t('project.about')}
        subtitle={t('project.aboutSubtitle')}
        icon={<FileText className="h-6 w-6" />}
        className="animate-card"
      >
        <div className="space-y-8">
          <section>
            <h3 className="text-lg font-semibold text-theme-text">{t('project.overview')}</h3>
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-theme-text-secondary">
              {t('project.titanic.overviewText')}
            </p>
          </section>

          <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('project.overview')}>
            <MetricCard
              label={t('common.dataset')}
              value={t('project.datasetLocal')}
              icon={<Database className="h-5 w-5" />}
              className="stat-card animate-card stagger-1"
            />
            <MetricCard
              label={t('project.task')}
              value={t('common.classification')}
              icon={<Target className="h-5 w-5" />}
              className="stat-card animate-card stagger-2"
            />
            <MetricCard
              label={t('project.format')}
              value={t('common.onnx')}
              icon={<Layers3 className="h-5 w-5" />}
              className="stat-card animate-card stagger-3"
            />
            <MetricCard
              label={t('dashboard.inference')}
              value={t('project.inferenceLocal')}
              icon={<ShieldCheck className="h-5 w-5" />}
              className="stat-card animate-card stagger-4"
            />
          </section>

          <section className="border-t border-theme-border pt-6">
            <h3 className="text-lg font-semibold text-theme-text">{t('project.method')}</h3>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              {methodology.map((step, index) => (
                <div
                  key={step.label}
                  className="animate-card rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5"
                  style={{ animationDelay: `${index * 0.06}s` }}
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-accent">
                    {t(step.label)}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-theme-text-secondary">
                    {t(step.text)}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="border-t border-theme-border pt-6">
            <h3 className="text-lg font-semibold text-theme-text">{t('project.limits')}</h3>
            <ul className="mt-4 list-inside list-disc space-y-3 text-sm leading-relaxed text-theme-text-secondary">
              {limitations.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </section>

          <section className="border-t border-theme-border pt-6">
            <h3 className="text-lg font-semibold text-theme-text">{t('project.references')}</h3>
            <ul className="mt-4 space-y-3 text-sm text-theme-text-secondary">
              {references.map((reference) => (
                <li key={reference.label}>
                  <a
                    href={reference.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-theme-accent hover:underline"
                  >
                    {t(reference.label)}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </Panel>
    </div>
  );
}
