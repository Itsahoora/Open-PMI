import React, { useEffect, useState } from 'react';
import {
  Cpu,
  ExternalLink,
  Globe,
  Info,
  Languages,
  Monitor,
  Palette,
  Shield,
  Zap,
} from 'lucide-react';
import { Badge, Panel } from '../components/ui';
import { checkPythonAvailable } from '../utils/tauri';
import { useI18n } from '../i18n';
import { useTheme } from '../context/ThemeContext';
import { cn } from '../utils/cn';

export function Settings() {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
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

  const languageOptions: Array<{ value: 'fa' | 'en'; labelKey: 'settings.languageFa' | 'settings.languageEn' }> = [
    { value: 'fa', labelKey: 'settings.languageFa' },
    { value: 'en', labelKey: 'settings.languageEn' },
  ];

  const themeOptions: Array<{
    value: 'retro' | 'fluent';
    labelKey: 'settings.themeRetro' | 'settings.themeFluent';
    descKey: 'settings.themeRetroDesc' | 'settings.themeFluentDesc';
  }> = [
    { value: 'retro', labelKey: 'settings.themeRetro', descKey: 'settings.themeRetroDesc' },
    { value: 'fluent', labelKey: 'settings.themeFluent', descKey: 'settings.themeFluentDesc' },
  ];

  return (
    <div className="space-y-7 animate-page">
      <header className="animate-card">
        <div className="flex items-center gap-2 mb-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-theme-accent-dim text-theme-accent">
            <Zap className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="section-kicker">{t('settings.kicker')}</p>
        </div>
        <h2 className="text-3xl font-bold text-theme-text sm:text-4xl">{t('settings.title')}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-theme-text-secondary">
          {t('settings.subtitle')}
        </p>
      </header>

      <Panel
        title={t('settings.appearance')}
        subtitle={t('settings.appearanceSubtitle')}
        icon={<Palette className="h-5 w-5" />}
        className="animate-card stagger-1"
      >
        <div className="space-y-8">
          <section>
            <div className="mb-4 flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-theme-accent-dim text-theme-accent">
                <Languages className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h4 className="text-sm font-semibold text-theme-text">{t('settings.language')}</h4>
                <p className="mt-1 text-xs text-theme-text-secondary">{t('settings.languageSubtitle')}</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {languageOptions.map((option) => {
                const active = locale === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setLocale(option.value)}
                    aria-pressed={active}
                    className={cn(
                      'panel-hover flex items-center justify-between gap-3 rounded-xl border p-4 text-start transition-all',
                      active
                        ? 'border-theme-accent bg-theme-accent-dim ring-1 ring-theme-accent'
                        : 'border-theme-border bg-theme-bg-secondary/40'
                    )}
                  >
                    <div>
                      <p className="text-sm font-semibold text-theme-text">{t(option.labelKey)}</p>
                      <p className="mt-1 text-xs text-theme-text-muted" dir="ltr">
                        {option.value === 'fa' ? 'fa-IR' : 'en-US'}
                      </p>
                    </div>
                    {active && <Badge variant="primary" dot>{t('common.default')}</Badge>}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-theme-text-secondary">{t('settings.languageNote')}</p>
          </section>

          <section className="border-t border-theme-border pt-6">
            <div className="mb-4 flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-theme-accent-dim text-theme-accent">
                <Monitor className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h4 className="text-sm font-semibold text-theme-text">{t('settings.theme')}</h4>
                <p className="mt-1 text-xs text-theme-text-secondary">{t('settings.themeNote')}</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {themeOptions.map((option) => {
                const active = theme === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setTheme(option.value)}
                    aria-pressed={active}
                    className={cn(
                      'panel-hover rounded-xl border p-4 text-start transition-all',
                      active
                        ? 'border-theme-accent bg-theme-accent-dim ring-1 ring-theme-accent'
                        : 'border-theme-border bg-theme-bg-secondary/40'
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-theme-text">{t(option.labelKey)}</p>
                      {active && <Badge variant="primary" dot>{t('common.default')}</Badge>}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-theme-text-secondary">{t(option.descKey)}</p>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </Panel>

      <Panel
        title={t('settings.runtime')}
        subtitle={t('settings.runtimeSubtitle')}
        icon={<Cpu className="h-5 w-5" />}
        className="animate-card stagger-2"
      >
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-theme-text">{t('settings.engine')}</p>
                  <p className="mt-1 text-xs text-theme-text-secondary">{t('settings.engineValue')}</p>
                </div>
                <Badge variant="primary">{t('common.native')}</Badge>
              </div>
            </div>
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-theme-text">{t('settings.provider')}</p>
                  <p className="mt-1 text-xs text-theme-text-secondary">{t('settings.providerValue')}</p>
                </div>
                <Badge variant="neutral">CPU</Badge>
              </div>
            </div>
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-theme-text">{t('settings.python')}</p>
                  <p className="mt-1 text-xs text-theme-text-secondary">{t('settings.pythonDesc')}</p>
                </div>
                <Badge
                  variant={pythonAvailable === true ? 'success' : pythonAvailable === false ? 'danger' : 'neutral'}
                  dot
                >
                  {pythonAvailable === true ? t('status.ready') : pythonAvailable === false ? t('status.missing') : t('status.idle')}
                </Badge>
              </div>
            </div>
          </div>

          <div className="border-t border-theme-border pt-5">
            <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('settings.paths')}</h4>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-4 rounded-xl bg-theme-bg-tertiary p-3">
                <span className="text-theme-text-secondary">{t('settings.pathTitanic')}</span>
                <code className="font-mono text-xs text-theme-text text-end" dir="ltr">
                  src-tauri/models/titanic/
                </code>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-xl bg-theme-bg-tertiary p-3">
                <span className="text-theme-text-secondary">{t('settings.pathDiabetes')}</span>
                <code className="font-mono text-xs text-theme-text text-end" dir="ltr">
                  src-tauri/models/diabetes/
                </code>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-theme-text-secondary">
              {t('settings.metadataNote')}{' '}
              <code className="font-mono" dir="ltr">metadata.json</code>
            </p>
          </div>
        </div>
      </Panel>

      <Panel
        title={t('settings.privacy')}
        subtitle={t('settings.privacySubtitle')}
        icon={<Shield className="h-5 w-5" />}
        className="animate-card stagger-3"
      >
        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              titleKey: 'settings.privacy1' as const,
              descKey: 'settings.privacy1Desc' as const,
              icon: Shield,
            },
            {
              titleKey: 'settings.privacy2' as const,
              descKey: 'settings.privacy2Desc' as const,
              icon: Globe,
            },
            {
              titleKey: 'settings.privacy3' as const,
              descKey: 'settings.privacy3Desc' as const,
              icon: Info,
            },
          ].map(({ titleKey, descKey, icon: Icon }, index) => (
            <div
              key={titleKey}
              className="animate-card rounded-xl border border-theme-border bg-theme-bg-secondary/40 p-4"
              style={{ animationDelay: `${index * 0.05}s` }}
            >
              <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-theme-accent-dim text-theme-accent">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-theme-text">{t(titleKey)}</p>
              <p className="mt-2 text-xs leading-relaxed text-theme-text-secondary">{t(descKey)}</p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel
        title={t('settings.about')}
        subtitle={t('settings.aboutSubtitle')}
        icon={<Info className="h-5 w-5" />}
        className="animate-card stagger-4"
      >
        <div className="space-y-5">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-theme-accent text-theme-bg">
              <Cpu className="h-7 w-7" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-theme-text">{t('app.name')}</h3>
              <p className="text-sm text-theme-text-secondary">{t('settings.version')}</p>
              <p className="mt-1 text-sm text-theme-text-muted">{t('app.tagline')}</p>
            </div>
          </div>

          <div className="grid gap-5 border-t border-theme-border pt-5 sm:grid-cols-2">
            <div>
              <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('settings.links')}</h4>
              <div className="flex flex-wrap gap-2">
                <a
                  href="https://tauri.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-sm"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  Tauri
                </a>
                <a
                  href="https://onnx.ai"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-sm"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  ONNX
                </a>
                <a
                  href="https://scikit-learn.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-sm"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  scikit-learn
                </a>
              </div>
            </div>
            <div>
              <h4 className="mb-3 text-sm font-semibold text-theme-text">{t('settings.builtWith')}</h4>
              <div className="flex flex-wrap gap-2">
                <Badge variant="neutral">Tauri 2</Badge>
                <Badge variant="neutral">Rust</Badge>
                <Badge variant="neutral">React</Badge>
                <Badge variant="neutral">TypeScript</Badge>
                <Badge variant="neutral">ONNX Runtime</Badge>
                <Badge variant="neutral">scikit-learn</Badge>
              </div>
            </div>
          </div>

          <div className="border-t border-theme-border pt-5">
            <h4 className="mb-2 text-sm font-semibold text-theme-text">{t('settings.credits')}</h4>
            <p className="text-sm leading-relaxed text-theme-text-secondary">{t('settings.creditsText')}</p>
          </div>
        </div>
      </Panel>
    </div>
  );
}