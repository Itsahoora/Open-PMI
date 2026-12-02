import React from 'react';
import { useLocation } from 'react-router-dom';
import { cn } from '../../utils/cn';
import { Menu, Moon, Sun, Languages, ChevronLeft } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useI18n, type Locale, type TranslationKey } from '../../i18n';

const routeLabels: Record<string, TranslationKey> = {
  '/': 'nav.dashboard',
  '/projects': 'nav.projects',
  '/projects/titanic': 'project.titanic.name',
  '/projects/diabetes': 'project.diabetes.name',
  '/training': 'nav.training',
  '/models': 'nav.models',
  '/observatory': 'nav.observatory',
  '/settings': 'nav.settings',
};

export function Header({
  onMenuClick,
  sidebarCollapsed,
}: {
  onMenuClick: () => void;
  sidebarCollapsed: boolean;
}) {
  const { theme, toggleTheme } = useTheme();
  const { t, locale, setLocale, dir } = useI18n();
  const location = useLocation();
  const pageLabel = routeLabels[location.pathname] ?? 'nav.dashboard';
  const nextThemeName = theme === 'retro' ? t('header.theme.fluent') : t('header.theme.retro');
  const nextLocale: Locale = locale === 'fa' ? 'en' : 'fa';

  // Sidebar is always at logical start (left in LTR, right in RTL).
  // Header should inset from logical start by sidebar width.
  const sidebarWidth = sidebarCollapsed ? 'lg:start-16' : 'lg:start-72';

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-30 h-20 border-b border-theme-border bg-theme-bg/90 backdrop-blur-xl transition-[inset-inline-start] duration-300',
        sidebarWidth
      )}
    >
      <div className="mx-auto flex h-full max-w-[1500px] items-center justify-between gap-4 px-5 sm:px-7 xl:px-9">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onMenuClick}
            className="rounded-xl p-2.5 text-theme-text-secondary transition-colors hover:bg-theme-accent-dim hover:text-theme-accent lg:hidden"
            aria-label={t('header.menu')}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="hidden h-9 w-px bg-theme-border sm:block" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] text-theme-text-muted">
              <span className="truncate">{t('app.name')}</span>
              <ChevronLeft className="rtl-forward h-3 w-3 shrink-0" aria-hidden="true" />
            </div>
            <h1 className="truncate text-lg font-semibold text-theme-text sm:text-xl">
              {t(pageLabel)}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-2 rounded-full border border-theme-border bg-theme-panel/90 px-3 py-1.5 text-xs font-medium text-theme-text-secondary md:inline-flex">
            <span className="h-3 w-3 rounded-full bg-theme-success" aria-hidden="true" />
            {t('common.localOnly')}
          </span>

          <button
            type="button"
            onClick={() => setLocale(nextLocale)}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-theme-border bg-theme-panel/90 px-3 text-xs font-semibold text-theme-text-secondary transition-colors hover:border-theme-accent hover:text-theme-accent"
            aria-label={t('header.switchLanguage')}
            title={t('header.switchLanguage')}
          >
            <Languages className="h-4 w-4" aria-hidden="true" />
            <span className="font-mono" dir="ltr">
              {locale === 'fa' ? 'FA' : 'EN'}
            </span>
            <span className="hidden text-[10px] text-theme-text-muted sm:inline" dir="ltr">
              {dir.toUpperCase()}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-theme-border bg-theme-panel/90 px-3 text-xs font-semibold text-theme-text-secondary transition-colors hover:border-theme-accent hover:text-theme-accent"
            aria-label={t('header.switchTheme', { theme: nextThemeName })}
            title={t('header.switchTheme', { theme: nextThemeName })}
          >
            {theme === 'retro' ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{t(`header.theme.${theme}` as TranslationKey)}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
