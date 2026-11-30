import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  Database,
  FlaskConical,
  FolderOpen,
  Gauge,
  Layers3,
  LockKeyhole,
  Settings2,
  Telescope,
  Cpu,
  Zap,
  Shield,
} from 'lucide-react';
import { Panel, MetricCard, Badge } from '../components/ui';
import { listModelCatalog } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelCatalogEntry, ProjectType } from '../types';

const projectKeys: Record<ProjectType, { name: TranslationKey; short: TranslationKey; route: string }> = {
  titanic: { name: 'project.titanic.name', short: 'project.titanic.short', route: '/projects/titanic' },
  diabetes: { name: 'project.diabetes.name', short: 'project.diabetes.short', route: '/projects/diabetes' },
};

const quickActions: Array<{
  key: TranslationKey;
  description: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  route: string;
  accent: string;
  color: string;
}> = [
  { key: 'dashboard.quick.titanic', description: 'dashboard.quick.titanicDesc', icon: FlaskConical, route: '/projects/titanic', accent: 'text-theme-accent', color: '#19D3B4' },
  { key: 'dashboard.quick.diabetes', description: 'dashboard.quick.diabetesDesc', icon: Activity, route: '/projects/diabetes', accent: 'text-theme-signal', color: '#FFB547' },
  { key: 'dashboard.quick.observatory', description: 'dashboard.quick.observatoryDesc', icon: Telescope, route: '/observatory', accent: 'text-theme-info', color: '#6391FF' },
  { key: 'dashboard.quick.settings', description: 'dashboard.quick.settingsDesc', icon: Settings2, route: '/settings', accent: 'text-theme-warning', color: '#FFB547' },
];

export function Dashboard() {
  const { t, formatPercent, formatInteger } = useI18n();
  const [models, setModels] = useState<ModelCatalogEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    listModelCatalog()
      .then((entries) => {
        if (active) setModels(entries);
      })
      .catch(() => {
        if (active) {
          setModels([]);
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const readyCount = models?.filter((model) => model.status === 'ready').length ?? 0;

  return (
    <div className="space-y-8">
      <header className="animate-card flex flex-wrap items-end justify-between gap-5">
        <div>
          <div className="flex items-center gap-3 mb-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent shadow-glow">
              <Zap className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="section-kicker">{t('dashboard.kicker')}</p>
          </div>
          <h2 className="text-3xl font-bold text-theme-text sm:text-5xl tracking-tight">{t('dashboard.title')}</h2>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-theme-text-secondary">
            {t('dashboard.subtitle')}
          </p>
        </div>
        <Badge variant={failed ? 'danger' : 'success'} dot className="ml-auto">
          {failed ? t('common.loadFailed') : t('dashboard.runningNormally')}
        </Badge>
      </header>

      <section className="stat-grid" aria-label={t('dashboard.overview')}>
        <MetricCard
          label={t('dashboard.stat.projects')}
          value={t('dashboard.stat.projectsValue', { count: 2 })}
          icon={<FolderOpen className="h-5 w-5" />}
          className="stat-card animate-card stagger-1"
        />
        <MetricCard
          label={t('dashboard.stat.models')}
          value={models ? `${readyCount}/2` : '—'}
          change={models ? (readyCount === 2 ? t('status.allLoaded') : t('status.someMissing')) : undefined}
          changeType={readyCount === 2 ? 'positive' : 'warning'}
          icon={<Layers3 className="h-5 w-5" />}
          className="stat-card animate-card stagger-2"
        />
        <MetricCard
          label={t('dashboard.stat.engine')}
          value={t('common.onnxRuntime')}
          change={t('common.localOnly')}
          changeType="positive"
          icon={<Cpu className="h-5 w-5" />}
          className="stat-card animate-card stagger-3"
        />
        <MetricCard
          label={t('dashboard.stat.privacy')}
          value={t('dashboard.stat.privacyValue')}
          change={t('settings.privacy2Desc')}
          changeType="positive"
          icon={<Shield className="h-5 w-5" />}
          className="stat-card animate-card stagger-4"
        />
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        {(models ?? [null, null]).slice(0, 2).map((model, index) => {
          const project = model?.project_type ?? (index === 0 ? 'titanic' : 'diabetes');
          const copy = projectKeys[project];
          const Icon = project === 'titanic' ? FlaskConical : Activity;
          const metrics = model?.metrics;
          const accuracy = typeof metrics?.accuracy === 'number' ? metrics.accuracy : null;
          const f1 = typeof metrics?.f1_score === 'number' ? metrics.f1_score : null;
          const ready = model?.status === 'ready';

          return (
            <Link
              key={project}
              to={copy.route}
              className="instrument group animate-card"
              style={{ animationDelay: `${0.1 + index * 0.08}s` }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-theme-accent-dim text-theme-accent shadow-glow">
                    <Icon className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold text-theme-text">{t(copy.name)}</h3>
                    <p className="mt-2 text-xs text-theme-text-secondary">{t(copy.short)}</p>
                  </div>
                </div>
                <Badge variant={ready ? 'success' : 'danger'} dot className="ml-auto">
                  {t(ready ? 'status.loaded' : 'status.missing')}
                </Badge>
              </div>

              <div className="my-6 grid grid-cols-2 gap-4">
                <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/50 p-5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-text-muted">
                    {t('dashboard.accuracy')}
                  </p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-theme-text" dir="ltr">
                    {accuracy !== null ? formatPercent(accuracy) : '—'}
                  </p>
                </div>
                <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/50 p-5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-text-muted">
                    {t('dashboard.f1')}
                  </p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-theme-text" dir="ltr">
                    {f1 !== null ? formatPercent(f1) : '—'}
                  </p>
                </div>
              </div>

              {!model && <p className="text-xs text-theme-text-muted">{t('dashboard.noMetrics')}</p>}

              <div className="mt-6 flex items-center justify-between text-xs font-semibold text-theme-accent">
                <span>{t('common.details')}</span>
                <ChevronLeft className="rtl-forward h-4 w-4 transition-transform group-hover:-translate-x-1" aria-hidden="true" />
              </div>
            </Link>
          );
        })}
      </section>

      <Panel
        title={t('dashboard.quick')}
        subtitle={t('dashboard.quickSubtitle')}
        icon={<Gauge className="h-6 w-6" />}
        className="animate-card stagger-1"
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quickActions.map((action, index) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.route}
                to={action.route}
                className="group flex items-center justify-between gap-4 rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5 transition-all duration-300 hover:-translate-y-1 hover:border-theme-accent/40 hover:bg-theme-panel-hover"
                style={{ animationDelay: `${index * 0.05}s` }}
              >
                <div className="flex min-w-0 items-center gap-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${action.color}12` }}>
                    <Icon className={`h-5 w-5 ${action.accent}`} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-theme-text">{t(action.key)}</p>
                    <p className="truncate text-xs text-theme-text-muted">{t(action.description)}</p>
                  </div>
                </div>
                <ArrowLeft className="rtl-forward h-4 w-4 shrink-0 text-theme-text-muted transition-transform group-hover:-translate-x-1" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      </Panel>

      <Panel
        title={t('dashboard.system')}
        subtitle={t('dashboard.systemSubtitle')}
        icon={<Database className="h-6 w-6" />}
        className="animate-card stagger-2"
      >
        <dl className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5">
            <dt className="text-[10px] text-theme-text-muted">{t('dashboard.application')}</dt>
            <dd className="mt-3 text-sm font-semibold text-theme-text">{t('dashboard.runningNormally')}</dd>
          </div>
          <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5">
            <dt className="text-[10px] text-theme-text-muted">{t('dashboard.modelsStatus')}</dt>
            <dd className="mt-3 text-sm font-semibold text-theme-text" dir="auto">
              {t('dashboard.ofTwo', { count: formatInteger(readyCount) })}
            </dd>
          </div>
          <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5">
            <dt className="text-[10px] text-theme-text-muted">{t('dashboard.inference')}</dt>
            <dd className="mt-3 text-sm font-semibold text-theme-text">{t('dashboard.inferenceValue')}</dd>
          </div>
        </dl>
      </Panel>
    </div>
  );
}
