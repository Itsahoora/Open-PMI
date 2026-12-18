import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  AlertTriangle,
  FlaskConical,
  Play,
  Terminal,
  Timer,
  Zap,
} from 'lucide-react';
import { Panel, Badge, Button } from '../components/ui';
import { runTraining, checkPythonAvailable, type TrainingResult } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelInfo, ProjectType } from '../types';

interface TrainingProject {
  id: ProjectType;
  name: TranslationKey;
  description: TranslationKey;
  script: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  color: string;
}

const trainingProjects: TrainingProject[] = [
  {
    id: 'titanic',
    name: 'project.titanic.name',
    description: 'project.titanic.description',
    script: 'train_titanic.py',
    icon: FlaskConical,
    accent: 'text-theme-accent',
    color: '#19D3B4',
  },
  {
    id: 'diabetes',
    name: 'project.diabetes.name',
    description: 'project.diabetes.description',
    script: 'train_diabetes.py',
    icon: Activity,
    accent: 'text-theme-signal',
    color: '#FFB547',
  },
];

export function Training() {
  const { t, formatPercent, formatNumber } = useI18n();
  const [running, setRunning] = useState<ProjectType | null>(null);
  const [results, setResults] = useState<Partial<Record<ProjectType, TrainingResult>>>({});
  const [metrics, setMetrics] = useState<Partial<Record<ProjectType, ModelInfo>>>({});
  const [pythonAvailable, setPythonAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    checkPythonAvailable()
      .then((available) => {
        if (active) setPythonAvailable(available);
      })
      .catch(() => {
        if (active) setPythonAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRun = async (project: TrainingProject) => {
    setRunning(project.id);
    try {
      const result = await runTraining(project.id);
      setResults((current) => ({ ...current, [project.id]: result }));
      if (result.success) {
        const info = await import('../utils/tauri').then((mod) => mod.getModelInfo(project.id));
        setMetrics((current) => ({ ...current, [project.id]: info }));
      }
    } catch (error) {
      setResults((current) => ({
        ...current,
        [project.id]: {
          success: false,
          exit_code: -1,
          stdout: '',
          stderr: error instanceof Error ? error.message : String(error),
          duration_ms: 0,
          output_dir: '',
        },
      }));
    } finally {
      setRunning(null);
    }
  };

  const steps = [
    t('training.step1'),
    t('training.step2'),
    t('training.step3'),
    t('training.step4'),
  ];

  return (
    <div className="space-y-8">
      <header className="animate-card">
        <div className="flex items-center gap-3 mb-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent shadow-glow">
            <Zap className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="section-kicker">{t('training.kicker')}</p>
        </div>
        <h2 className="text-3xl font-bold text-theme-text sm:text-5xl tracking-tight">{t('training.title')}</h2>
        <p className="mt-3 max-w-3xl text-sm text-theme-text-secondary">{t('training.subtitle')}</p>
      </header>

      <div className="flex flex-wrap gap-3 animate-card stagger-1">
        <Badge variant="primary" dot>{t('training.python')}</Badge>
        <Badge variant="signal" dot>{t('training.onnx')}</Badge>
        <Badge variant="success" dot>{t('common.localOnly')}</Badge>
        {pythonAvailable === false && (
          <Badge variant="danger" dot>{t('status.missing')}</Badge>
        )}
      </div>

      {pythonAvailable === false && (
        <div className="animate-card flex items-start gap-4 rounded-2xl border border-theme-danger/30 bg-theme-danger-dim p-5">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-theme-danger" aria-hidden="true" />
          <div>
            <p className="font-semibold text-theme-danger">{t('training.prereq')}</p>
            <p className="mt-2 text-sm leading-relaxed text-theme-text-secondary">
              {t('training.prereqText')}
            </p>
          </div>
        </div>
      )}

      <section className="grid gap-6 lg:grid-cols-2">
        {trainingProjects.map((project, index) => {
          const Icon = project.icon;
          const result = results[project.id];
          const model = metrics[project.id];
          const isRunning = running === project.id;

          return (
            <section
              key={project.id}
              className="panel animate-card flex flex-col"
              style={{ animationDelay: `${0.1 + index * 0.08}s` }}
            >
              <div className="relative overflow-hidden">
                <div className="relative flex items-start justify-between gap-4 border-b border-theme-border px-6 py-5">
                  <div className="flex items-center gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl" style={{ backgroundColor: `${project.color}12` }}>
                      <Icon className={`h-6 w-6 ${project.accent}`} aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-lg font-semibold text-theme-text">{t(project.name)}</h3>
                      <p className="mt-2 text-xs text-theme-text-muted" dir="ltr">{project.script}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {result && (
                      <Badge variant={result.success ? 'success' : 'danger'} dot>
                        {t(result.success ? 'status.success' : 'status.failed')}
                      </Badge>
                    )}
                    {isRunning && (
                      <Badge variant="warning" dot className="animate-pulse">
                        {t('training.running')}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-1 flex-col p-6">
                <p className="text-sm leading-relaxed text-theme-text-secondary">
                  {t(project.description)}
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-4">
                  <Button
                    onClick={() => handleRun(project)}
                    loading={isRunning}
                    disabled={pythonAvailable === false}
                    startIcon={<Play className="h-4 w-4" />}
                    className="min-w-[150px]"
                  >
                    {pythonAvailable === false ? t('status.missing') : isRunning ? t('training.running') : t('training.run')}
                  </Button>
                  <Link
                    to={`/projects/${project.id}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-theme-accent hover:underline"
                  >
                    {t('training.open')}
                    <ChevronLeft className="rtl-forward h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  {result && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-theme-text-muted" dir="auto">
                      <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('training.completed', {
                        seconds: formatNumber(result.duration_ms / 1000, 1),
                      })}
                    </span>
                  )}
                </div>

                {model && (
                  <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4 animate-card stagger-1">
                    {([
                      ['metric.accuracy', model.metrics.accuracy],
                      ['metric.precision', model.metrics.precision],
                      ['metric.recall', model.metrics.recall],
                      ['metric.f1Score', model.metrics.f1_score],
                    ] as Array<[TranslationKey, number]>).map(([label, value]) => (
                      <div key={label} className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                        <p className="text-[10px] text-theme-text-muted">{t(label)}</p>
                        <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
                          {formatPercent(value)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {result && (
                  <div className="mt-6 animate-card stagger-1">
                    <div className="mb-3 flex items-center justify-between gap-4">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-text-secondary">
                        {t('training.output')}
                      </p>
                      {result.output_dir && (
                        <p className="truncate text-[10px] text-theme-text-muted" dir="ltr" title={result.output_dir}>
                          {result.output_dir}
                        </p>
                      )}
                    </div>
                    <pre
                      className="code-block max-h-80 overflow-auto whitespace-pre-wrap"
                      dir="ltr"
                      aria-label={t('training.output')}
                    >
                      {[result.stdout, result.stderr].filter(Boolean).join('\n') ||
                        t('training.emptyOutput')}
                    </pre>
                    {!result.success && (
                      <p className="mt-4 flex items-start gap-3 text-xs text-theme-danger">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {t('training.failed')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title={t('training.how')}
          subtitle={t('training.howSubtitle')}
          icon={<BookOpen className="h-6 w-6" />}
          className="animate-card stagger-1"
        >
          <ol className="space-y-4">
            {steps.map((step, index) => (
              <li key={step} className="flex gap-4 text-sm text-theme-text-secondary">
                <span className="flex shrink-0 h-8 w-8 items-center justify-center rounded-lg bg-theme-accent-dim font-mono text-[10px] font-semibold text-theme-accent">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </Panel>

        <div className="space-y-6">
          <Panel
            title={t('training.prereq')}
            subtitle={t('training.prereqText')}
            icon={<Terminal className="h-6 w-6" />}
            className="animate-card stagger-2"
          >
            <p className="text-xs leading-relaxed text-theme-text-secondary" dir="auto">
              OPEN_PMI_PYTHON · python/requirements.txt
            </p>
          </Panel>
          <Panel
            title={t('training.offline')}
            subtitle={t('training.offlineText')}
            icon={<CheckCircle2 className="h-6 w-6" />}
            className="animate-card stagger-3"
          >
            <Link
              to="/observatory"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-theme-accent hover:underline"
            >
              {t('observatory.title')}
              <ArrowLeft className="rtl-forward h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Panel>
        </div>
      </div>
    </div>
  );
}
