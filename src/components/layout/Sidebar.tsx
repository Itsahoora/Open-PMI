import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { cn } from '../../utils/cn';
import {
  LayoutDashboard,
  FolderOpen,
  FlaskConical,
  Activity,
  Telescope,
  Settings,
  ChevronLeft,
  ChevronRight,
  Cpu,
} from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';

interface NavConfig {
  key: TranslationKey;
  route: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

const navItems: NavConfig[] = [
  { key: 'nav.dashboard', route: '/', icon: LayoutDashboard, end: true },
  { key: 'nav.projects', route: '/projects', icon: FolderOpen },
  { key: 'nav.training', route: '/training', icon: FlaskConical },
  { key: 'nav.models', route: '/models', icon: Activity },
  { key: 'nav.observatory', route: '/observatory', icon: Telescope },
  { key: 'nav.settings', route: '/settings', icon: Settings },
];

export function Sidebar({
  collapsed = false,
  onToggle,
}: {
  collapsed?: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const isRtl = document.documentElement.dir === 'rtl';

  return (
    <aside
      className={cn(
        'fixed start-0 top-0 z-50 flex h-full flex-col border-inline-end border-theme-border bg-theme-panel/95 backdrop-blur-xl transition-[width] duration-300 ease-out',
        collapsed ? 'w-16' : 'w-72'
      )}
      aria-label={t('nav.main')}
    >
      <div className={cn('flex h-20 items-center border-b border-theme-border px-4', collapsed && 'justify-center px-3')}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-theme-accent/15 text-theme-accent shadow-elevation border border-theme-border/30">
          <Cpu className="h-5 w-5" aria-hidden="true" />
        </div>
        {!collapsed && (
          <div className="ms-3 min-w-0">
            <p className="truncate text-sm font-bold text-theme-text">{t('app.name')}</p>
            <p className="truncate text-xs text-theme-text-secondary">{t('app.tagline')}</p>
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-6" aria-label={t('nav.main')}>
        {!collapsed && (
          <p className="mb-4 px-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-theme-text-muted">
            {t('nav.section')}
          </p>
        )}
        {navItems.map((item) => {
          const Icon = item.icon;
          const label = t(item.key);
          const active = item.end
            ? location.pathname === item.route
            : location.pathname.startsWith(item.route);
          return (
            <NavLink
              key={item.route}
              to={item.route}
              end={item.end}
              title={collapsed ? label : undefined}
              aria-label={collapsed ? label : undefined}
              className={cn('nav-link', active && 'nav-link-active', collapsed && 'justify-center px-3')}
            >
              <div className="flex h-9 w-9 items-center justify-center">
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              </div>
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-theme-border p-4">
        <button
          type="button"
          onClick={onToggle}
          className={cn(
            'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-xs font-medium text-theme-text-secondary transition-colors hover:bg-theme-accent-dim hover:text-theme-accent',
            collapsed && 'justify-center px-3'
          )}
          aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
          aria-expanded={!collapsed}
          title={collapsed ? t('nav.expand') : t('nav.collapse')}
        >
          {collapsed ? (
            <ChevronRight className="rtl-back h-4 w-4" aria-hidden="true" />
          ) : (
            <>
              <ChevronLeft className="rtl-forward h-4 w-4" aria-hidden="true" />
              <span>{t('nav.collapse')}</span>
            </>
          )}
        </button>
        {!collapsed && (
          <div className="mt-5 px-3">
            <p className="text-xs font-semibold text-theme-text-secondary">{t('app.version', { version: '0.1.0' })}</p>
            <p className="mt-1 text-[11px] text-theme-text-muted">{t('nav.subtitle')}</p>
          </div>
        )}
      </div>
    </aside>
  );
}
