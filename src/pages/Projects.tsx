import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  Database,
  FlaskConical,
  Activity,
  Layers3,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { Panel, Badge, Table } from '../components/ui';
import { listModelCatalog } from '../utils/tauri';
import { useI18n, type TranslationKey } from '../i18n';
import type { ModelCatalogEntry, ProjectType } from '../types';

interface ProjectCard {
  type: ProjectType;
  name: TranslationKey;
  short: TranslationKey;
  description: TranslationKey;
  dataset: TranslationKey;
  source: TranslationKey;
  target: TranslationKey;
  ethics: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
  color: string;
  tags: TranslationKey[];
}

const projectCards: ProjectCard[] = [
  {
    type: 'titanic',
    name: 'project.titanic.name',
    short: 'project.titanic.short',
    description: 'project.titanic.description',
    dataset: 'project.titanic.datasetName',
    source: 'project.titanic.source',
    target: 'project.titanic.target',
    ethics: 'projects.ethics.titanic',
    icon: FlaskConical,
    iconClass: 'text-theme-accent',
    color: '#19D3B4',
    tags: ['common.classification', 'common.tabular', 'common.onnx', 'common.educational'],
  },
  {
    type: 'diabetes',
    name: 'project.diabetes.name',
    short: 'project.diabetes.short',
    description: 'project.diabetes.description',
    dataset: 'project.diabetes.datasetName',
    source: 'project.diabetes.source',
    target: 'project.diabetes.target',
    ethics: 'projects.ethics.diabetes',
    icon: Activity,
    iconClass: 'text-theme-signal',
    color: '#FFB547',
    tags: ['common.classification', 'common.medical', 'common.onnx', 'disclaimer.short'],
  },
];

export function Projects() {
  const { t, formatInteger } = useI18n();
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);

  useEffect(() => {
    let active = true;
    listModelCatalog()
      .then((entries) => active && setCatalog(entries))
      .catch(() => active && setCatalog([]));
    return () => {
      active = false;
    };
  }, []);

  const byType = (type: ProjectType) => catalog.find((entry) => entry.project_type === type);
  const _Metric = (entry: ModelCatalogEntry | undefined, key: 'samples' | 'features') =>
    entry?.dataset_info ? formatInteger(entry.dataset_info[key]) : '—';

  return (
    <div className="space-y-8">
      <header className="animate-card">
        <div className="flex items-center gap-3 mb-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-theme-accent-dim text-theme-accent shadow-glow">
            <Zap className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="section-kicker">{t('projects.kicker')}</p>
        </div>
        <h2 className="text-3xl font-bold text-theme-text sm:text-5xl tracking-tight">{t('projects.title')}</h2>
        <p className="mt-3 text-sm text-theme-text-secondary">{t('projects.subtitle')}</p>
      </header>

      <section className="grid gap-6 lg:grid-cols-2">
        {projectCards.map((project, index) => {
          const Icon = project.icon;
          const entry = byType(project.type);
          return (
            <Link
              key={project.type}
              to={`/projects/${project.type}`}
              className="instrument group animate-card"
              style={{ animationDelay: `${index * 0.08}s` }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl" style={{ backgroundColor: `${project.color}12` }}>
                    <Icon className={`h-6 w-6 ${project.iconClass}`} aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-xl font-semibold text-theme-text">{t(project.name)}</h3>
                    <p className="mt-2 text-xs text-theme-text-secondary">{t(project.short)}</p>
                  </div>
                </div>
                <ChevronLeft className="rtl-forward h-5 w-5 text-theme-text-muted transition-transform group-hover:-translate-x-1" aria-hidden="true" />
              </div>

              <p className="mt-5 text-sm leading-relaxed text-theme-text-secondary">
                {t(project.description)}
              </p>

              <div className="mt-6 flex flex-wrap gap-3">
                {project.tags.map((tag) => (
                  <Badge key={tag} variant="neutral">
                    {t(tag)}
                  </Badge>
                ))}
              </div>

              <div className="my-6 grid grid-cols-2 gap-4 text-sm">
                <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                  <p className="flex items-center gap-2.5 text-xs text-theme-text-muted">
                    <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('common.samples')}
                  </p>
                  <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
                    {_Metric(entry, 'samples')}
                  </p>
                </div>
                <div className="rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-4">
                  <p className="flex items-center gap-2.5 text-xs text-theme-text-muted">
                    <Layers3 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('common.features')}
                  </p>
                  <p className="mt-2 font-mono text-lg font-semibold text-theme-text" dir="ltr">
                    {_Metric(entry, 'features')}
                  </p>
                </div>
              </div>

              <dl className="space-y-3 border-t border-theme-border pt-5 text-xs">
                <div className="flex justify-between gap-4">
                  <dt className="text-theme-text-muted">{t('projects.dataset')}</dt>
                  <dd className="font-medium text-theme-text">{t(project.dataset)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-theme-text-muted">{t('common.source')}</dt>
                  <dd className="text-theme-text-secondary">{t(project.source)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-theme-text-muted">{t('common.target')}</dt>
                  <dd className="font-mono text-theme-text-secondary" dir="auto">{t(project.target)}</dd>
                </div>
              </dl>

              <div className="mt-5 flex items-center gap-2.5 text-xs text-theme-warning">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t(project.ethics)}
              </div>
            </Link>
          );
        })}
      </section>

      <Panel
        title={t('projects.compare')}
        subtitle={t('projects.compareSubtitle')}
        icon={<Layers3 className="h-6 w-6" />}
        className="animate-card stagger-1"
      >
        <Table
          columns={[
            { key: 'aspect', header: t('projects.aspect') },
            { key: 'titanic', header: t('project.titanic.name') },
            { key: 'diabetes', header: t('project.diabetes.name') },
          ]}
          data={[
            {
              aspect: t('projects.taskType'),
              titanic: t('common.classification'),
              diabetes: t('common.classification'),
            },
            {
              aspect: t('projects.datasetSize'),
              titanic: t('projects.count', { count: _Metric(byType('titanic'), 'samples') }),
              diabetes: t('projects.count', { count: _Metric(byType('diabetes'), 'samples') }),
            },
            {
              aspect: t('common.features'),
              titanic: t('projects.featureCount', { count: _Metric(byType('titanic'), 'features') }),
              diabetes: t('projects.featureCount', { count: _Metric(byType('diabetes'), 'features') }),
            },
            {
              aspect: t('projects.targetVariable'),
              titanic: t('project.titanic.target'),
              diabetes: t('project.diabetes.target'),
            },
            {
              aspect: t('projects.modelFormat'),
              titanic: t('common.onnx'),
              diabetes: t('common.onnx'),
            },
            {
              aspect: t('projects.ethicalNotes'),
              titanic: t('projects.ethics.titanic'),
              diabetes: t('projects.ethics.diabetes'),
            },
          ]}
          keyExtractor={(row) => row.aspect}
        />
      </Panel>

      <Panel
        title={t('projects.architecture')}
        subtitle={t('projects.architectureText')}
        icon={<ArrowLeft className="rtl-forward h-6 w-6" />}
        className="animate-card stagger-2"
      >
        <ol className="grid gap-3 md:grid-cols-3">
          {[
            t('projects.architecture1'),
            t('projects.architecture2'),
            t('projects.architecture3'),
          ].map((item, index) => (
            <li
              key={item}
              className="animate-card flex gap-3 rounded-2xl border border-theme-border bg-theme-bg-secondary/40 p-5 text-sm text-theme-text-secondary"
              style={{ animationDelay: `${index * 0.06}s` }}
            >
              <span className="flex shrink-0 h-8 w-8 items-center justify-center rounded-lg bg-theme-accent-dim font-mono text-[10px] font-semibold text-theme-accent">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
