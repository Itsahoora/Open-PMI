/**
 * Settings — appearance (the three Polar themes + ambient motion),
 * language, the update system (desktop updater / PWA shell) and the
 * optional companion-engine endpoint. Updates are user-controlled.
 */

import React, { useState } from 'react';
import { versionInfo } from '../../pwa/version';
import { CheckCircle2, Circle, Download, Globe2, Snowflake, MoonStar, Sun } from 'lucide-react';
import { useI18n, localeNames, type Locale } from '../../i18n';
import { useTheme, type AmbientMotion, type SnowfallLevel, type Theme } from '../../context/ThemeContext';
import { useRuntime } from '../../runtime/context';
import { useToast } from '../../state/toasts';
import { GlassButton, Instrument, PageHeader } from '../../design/primitives';

const THEMES: Array<{ id: Theme; icon: React.ReactNode; labelKey: 'settings.themePolar' | 'settings.themeObservatory' | 'settings.themeDaylight'; descKey: 'settings.themePolarDesc' | 'settings.themeObservatoryDesc' | 'settings.themeDaylightDesc' }> = [
  { id: 'polar', icon: <Snowflake size={16} />, labelKey: 'settings.themePolar', descKey: 'settings.themePolarDesc' },
  { id: 'observatory', icon: <MoonStar size={16} />, labelKey: 'settings.themeObservatory', descKey: 'settings.themeObservatoryDesc' },
  { id: 'daylight', icon: <Sun size={16} />, labelKey: 'settings.themeDaylight', descKey: 'settings.themeDaylightDesc' },
];

export function SettingsPage() {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme, motion, setMotion, snowfall, setSnowfall } = useTheme();
  const { provider, capabilities } = useRuntime();
  const { toast } = useToast();
  const [updateState, setUpdateState] = useState<
    { state: 'idle' } | { state: 'checking' } | { state: 'available'; version: string; notes?: string } | { state: 'upToDate' } | { state: 'installing'; percent: number }
  >({ state: 'idle' });
  const [engineUrl, setEngineUrl] = React.useState(
    () => (typeof window !== 'undefined' ? window.localStorage.getItem('open-pmi-engine-url') ?? '' : ''),
  );

  const isDesktop = capabilities?.runtime === 'tauri-desktop';
  const appVersion = versionInfo.version;

  const checkUpdate = async () => {
    if (!provider) return;
    setUpdateState({ state: 'checking' });
    try {
      const result = await provider.checkApplicationUpdate();
      if (result.available && result.version) {
        setUpdateState({ state: 'available', version: result.version, notes: result.notes });
      } else {
        setUpdateState({ state: 'upToDate' });
      }
    } catch (error) {
      // A failed update check is a recoverable condition, never an
      // unhandled rejection — surface it and return to the idle state.
      setUpdateState({ state: 'idle' });
      toast({ title: t('toast.updateFailed'), body: String(error), variant: 'error' });
    }
  };

  const installUpdate = async () => {
    if (!provider) return;
    setUpdateState({ state: 'installing', percent: 0 });
    try {
      const installed = await provider.installApplicationUpdate((fraction) =>
        setUpdateState({ state: 'installing', percent: Math.round(fraction * 100) }),
      );
      if (installed) {
        toast({ title: t('toast.updateInstalled'), variant: 'success' });
        await provider.restartApplication();
      }
    } catch (error) {
      toast({ title: t('toast.updateFailed'), body: String(error), variant: 'error' });
      setUpdateState({ state: 'idle' });
    }
  };

  return (
    <>
      <PageHeader title={t('settings.title')} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Instrument title={t('settings.appearance')} eyebrow="appearance">
          <div className="grid gap-2">
            {THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => {
                  setTheme(option.id);
                  toast({ title: t('toast.themeChanged'), variant: 'info' });
                }}
                className={`glass-2 p-3 flex items-start gap-3 text-start transition-colors ${
                  theme === option.id ? 'border-polar-accent/50' : ''
                }`}
              >
                {option.icon}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{t(option.labelKey)}</span>
                  <span className="block text-xs text-polar-muted">{t(option.descKey)}</span>
                </span>
                {theme === option.id ? (
                  <CheckCircle2 size={16} className="text-polar-accent-strong shrink-0" />
                ) : (
                  <Circle size={16} className="text-polar-muted shrink-0" />
                )}
              </button>
            ))}
          </div>

          <div className="mt-4">
            <div className="eyebrow mb-2">{t('settings.motion')}</div>
            <div className="flex gap-2">
              {(
                [
                  { id: 'full', labelKey: 'settings.motionFull' },
                  { id: 'reduced', labelKey: 'settings.motionReduced' },
                ] as Array<{ id: AmbientMotion; labelKey: 'settings.motionFull' | 'settings.motionReduced' }>
              ).map((option) => (
                <GlassButton
                  key={option.id}
                  variant={motion === option.id ? 'primary' : 'secondary'}
                  onClick={() => setMotion(option.id)}
                >
                  {t(option.labelKey)}
                </GlassButton>
              ))}
            </div>
            <p className="text-xs text-polar-muted mt-2">{t('settings.motionHint')}</p>
          </div>

          <div className="mt-4">
            <div className="eyebrow mb-2">{t('settings.snowfall')}</div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'off', labelKey: 'settings.snowfallOff' },
                  { id: 'low', labelKey: 'settings.snowfallLow' },
                  { id: 'medium', labelKey: 'settings.snowfallMedium' },
                  { id: 'high', labelKey: 'settings.snowfallHigh' },
                ] as Array<{
                  id: SnowfallLevel;
                  labelKey: 'settings.snowfallOff' | 'settings.snowfallLow' | 'settings.snowfallMedium' | 'settings.snowfallHigh';
                }>
              ).map((option) => (
                <GlassButton
                  key={option.id}
                  variant={snowfall === option.id ? 'primary' : 'secondary'}
                  onClick={() => setSnowfall(option.id)}
                >
                  {t(option.labelKey)}
                </GlassButton>
              ))}
            </div>
            <p className="text-xs text-polar-muted mt-2">{t('settings.snowfallHint')}</p>
          </div>

          <div className="mt-4">
            <div className="eyebrow mb-2">{t('settings.language')}</div>
            <div className="flex gap-2">
              {(['fa', 'en'] as Locale[]).map((code) => (
                <GlassButton
                  key={code}
                  variant={locale === code ? 'primary' : 'secondary'}
                  onClick={() => {
                    setLocale(code);
                    toast({ title: t('toast.localeChanged'), variant: 'info' });
                  }}
                >
                  <Globe2 size={14} />
                  {localeNames[code]}
                </GlassButton>
              ))}
            </div>
          </div>
        </Instrument>

        <div className="grid gap-4 content-start">
          <Instrument title={t('settings.updates')} eyebrow="updates">
            <p className="text-xs text-polar-muted mb-1">
              {t('settings.currentVersion')}: <span className="mono ltr-embed">{appVersion}</span>
            </p>
            <p className="text-xs text-polar-muted mb-3">
              {isDesktop ? t('settings.updatesDesktop') : t('settings.updatesWeb')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <GlassButton
                variant="secondary"
                disabled={!provider || updateState.state === 'checking' || updateState.state === 'installing'}
                onClick={() => void checkUpdate()}
              >
                {updateState.state === 'checking' ? t('settings.checking') : t('settings.checkUpdate')}
              </GlassButton>
              {updateState.state === 'available' && (
                <GlassButton variant="primary" onClick={() => void installUpdate()}>
                  <Download size={14} />
                  {isDesktop ? t('settings.installAndRelaunch') : t('update.pwa.refresh')}
                </GlassButton>
              )}
            </div>
            {updateState.state === 'available' && (
              <p className="text-xs text-polar-success mt-2">
                {t('settings.updateAvailable', { version: updateState.version })}
              </p>
            )}
            {updateState.state === 'upToDate' && (
              <p className="text-xs text-polar-success mt-2">{t('settings.upToDate')}</p>
            )}
            {updateState.state === 'installing' && (
              <div className="mt-3">
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${updateState.percent}%` }} />
                </div>
                <p className="text-xs text-polar-muted mt-1">
                  {t('settings.installing', { percent: String(updateState.percent) })}
                </p>
              </div>
            )}
          </Instrument>

          <Instrument title={t('settings.engineUrl')} eyebrow="engine">
            <p className="text-xs text-polar-muted mb-2">{t('settings.engineHint')}</p>
            <div className="flex gap-2">
              <input
                className="polar-input mono ltr-embed"
                dir="ltr"
                placeholder={t('settings.enginePlaceholder')}
                value={engineUrl}
                onChange={(event) => setEngineUrl(event.target.value)}
              />
              <GlassButton
                variant="secondary"
                onClick={() => {
                  window.localStorage.setItem('open-pmi-engine-url', engineUrl.trim());
                  toast({ title: t('common.save'), variant: 'success' });
                }}
              >
                {t('common.save')}
              </GlassButton>
            </div>
          </Instrument>

          <Instrument title={t('settings.about')} eyebrow="about">
            <p className="text-xs text-polar-secondary">{t('app.tagline')}</p>
            <p className="text-xs text-polar-muted mt-2">{t('settings.storageNote')}</p>
            <p className="text-xs text-polar-muted mt-1">
              {t('site.footer.license')} · MIT
            </p>
          </Instrument>
        </div>
      </div>
    </>
  );
}
