/**
 * The workstation shell: a narrow instrument rail (desktop), a layered
 * workspace and a persistent status dock; on phones (≤900px) the rail
 * is replaced by a bottom navigation bar with a secondary "More" sheet.
 * No top navbar, no dashboard grid — navigation lives in the rail /
 * bottom bar (icons + labels), context in the dock.
 *
 * Ctrl/Cmd + K opens the global command palette from anywhere.
 *
 * Snow physics: the command dock and the mobile dock are registered
 * accumulation surfaces (`data-snow-surface="accumulate"`); the gold
 * accents near them mark them as warm zones (faster melt).
 */

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Compass,
  Boxes,
  FlaskConical,
  History,
  ScatterChart,
  Stethoscope,
  Settings2,
  Globe,
  Snowflake,
  Command,
  Cpu,
  HardDrive,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useRuntime } from '../../runtime/context';
import { useTheme } from '../../context/ThemeContext';
import { localeNames } from '../../i18n';
import { CommandPalette } from './CommandPalette';
import type { TranslationKey } from '../../i18n/locales/en';

interface RailDestination {
  to: string;
  labelKey: TranslationKey;
  hintKey: TranslationKey;
  icon: React.ElementType;
  end?: boolean;
}

const destinations: RailDestination[] = [
  { to: '/app', labelKey: 'nav.observatory', hintKey: 'nav.observatory.hint', icon: Compass, end: true },
  { to: '/app/catalog', labelKey: 'nav.catalog', hintKey: 'nav.catalog.hint', icon: Boxes },
  { to: '/app/training', labelKey: 'nav.training', hintKey: 'nav.training.hint', icon: FlaskConical },
  { to: '/app/experiments', labelKey: 'nav.experiments', hintKey: 'nav.experiments.hint', icon: History },
  { to: '/app/analysis', labelKey: 'nav.analysis', hintKey: 'nav.analysis.hint', icon: ScatterChart },
  { to: '/app/diagnostics', labelKey: 'nav.diagnostics', hintKey: 'nav.diagnostics.hint', icon: Stethoscope },
  { to: '/app/settings', labelKey: 'nav.settings', hintKey: 'nav.settings.hint', icon: Settings2 },
];

interface SheetDestination {
  to: string;
  labelKey: TranslationKey;
  icon: React.ElementType;
  end?: boolean;
}

/** Advanced workspaces reachable from the mobile "More" sheet. */
const sheetDestinations: SheetDestination[] = [
  { to: '/app/training', labelKey: 'nav.training', icon: FlaskConical },
  { to: '/app/analysis', labelKey: 'nav.analysis', icon: ScatterChart },
  { to: '/app/diagnostics', labelKey: 'nav.diagnostics', icon: Stethoscope },
];

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.userAgent) || navigator.platform?.toUpperCase().includes('MAC');
}

export function AppShell() {
  const { t, locale, dir } = useI18n();
  const { capabilities, registry, jobs } = useRuntime();
  const { theme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const workspaceScrollRef = useRef<HTMLDivElement | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(
    () => localStorage.getItem('open-pmi-sidebar') === 'expanded',
  );

  // Global shortcut: Ctrl/Cmd + K — works inside inputs too.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (event.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openPalette = useCallback(() => setPaletteOpen(true), []);

  useEffect(() => {
    localStorage.setItem('open-pmi-sidebar', sidebarExpanded ? 'expanded' : 'collapsed');
  }, [sidebarExpanded]);

  // Close the mobile sheet after any navigation and restore workspace scroll.
  useEffect(() => {
    setSheetOpen(false);
    // Reset scroll on route change so new pages don't inherit prior position.
    // Use instant behavior to avoid disorienting motion during navigation.
    const scroller = workspaceScrollRef.current;
    if (scroller && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } else if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }, [location.pathname, location.search]);

  const loadedCount = registry.filter((entry) => entry.status === 'loaded').length;
  const runningJobs = jobs.filter(
    (job) => job.status === 'running' || job.status === 'queued',
  ).length;
  const inferenceReady = capabilities?.inference ?? false;

  const path = location.pathname;
  const mobileActive = {
    home: path === '/app',
    models: path.startsWith('/app/catalog') || path.startsWith('/app/models'),
    activity: path.startsWith('/app/experiments'),
    settings: path.startsWith('/app/settings'),
  };

  return (
    <div className="workstation" dir={dir}>
      <nav className={`instrument-rail${sidebarExpanded ? ' expanded' : ''}`} aria-label={t('nav.observatory')}>
        <div className="rail-brand mb-1" title={t('app.name')}>
          <Snowflake size={19} className="text-polar-accent-strong" />
          {sidebarExpanded && (
            <span className="flex flex-col leading-tight">
              <span>{t('app.name')}</span>
              <span className="text-[0.62rem] font-medium tracking-[0.12em] uppercase text-polar-muted">
                {t('app.subtitle')}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          className="rail-item rail-toggle"
          onClick={() => setSidebarExpanded((expanded) => !expanded)}
          aria-label={t(sidebarExpanded ? 'nav.collapseSidebar' : 'nav.expandSidebar')}
          aria-expanded={sidebarExpanded}
          title={t(sidebarExpanded ? 'nav.collapseSidebar' : 'nav.expandSidebar')}
        >
          {sidebarExpanded ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          <span className="rail-label" aria-hidden="true">{t('nav.sidebar')}</span>
        </button>
        {destinations.map((destination) => {
          const Icon = destination.icon;
          return (
            <NavLink
              key={destination.to}
              to={destination.to}
              end={destination.end}
              className={({ isActive }) => `rail-item${isActive ? ' active' : ''}`}
              aria-label={t(destination.labelKey)}
              title={t(destination.labelKey)}
            >
              <Icon size={19} />
              <span className="rail-label" aria-hidden="true">{t(destination.labelKey)}</span>
              <span className="rail-tooltip">{t(destination.hintKey)}</span>
            </NavLink>
          );
        })}
        <div className="mt-auto flex flex-col gap-1">
          <button
            type="button"
            className="rail-item"
            onClick={openPalette}
            aria-label={t('palette.hint')}
            title={t('palette.hint')}
          >
            <Command size={18} />
            <span className="rail-label" aria-hidden="true">{t('palette.hint')}</span>
            <span className="rail-tooltip">{t('palette.hint')}</span>
          </button>
          <NavLink to="/" className={({ isActive }) => `rail-item${isActive ? ' active' : ''}`} aria-label={t('nav.backToSite')} title={t('nav.backToSite')}>
            <Globe size={18} />
            <span className="rail-label" aria-hidden="true">{t('nav.backToSite')}</span>
            <span className="rail-tooltip">{t('nav.backToSite')}</span>
          </NavLink>
        </div>
      </nav>

      <div className="workspace">
        <div className="workspace-scroll" ref={workspaceScrollRef}>
          <div className="workspace-plate">
            <div key={location.pathname} className="workspace-sheet route-enter">
              <Suspense fallback={<RouteLoading />}>
                <Outlet />
              </Suspense>
            </div>
          </div>
        </div>

        <footer
          className="command-dock"
          role="status"
          data-snow-surface="accumulate"
          data-snow-warm="true"
        >
          <DockItem>
            <span
              className="readout-dot"
              data-state={inferenceReady ? 'ok' : 'error'}
              aria-hidden="true"
            />
            <span>
              {capabilities
                ? t(capabilities.runtime === 'tauri-desktop' ? 'runtime.desktop' : capabilities.runtime === 'browser' ? 'runtime.browser' : 'runtime.engine')
                : t('common.loading')}
            </span>
          </DockItem>
          <span className="dock-separator" aria-hidden="true" />
          <DockItem>
            <Cpu size={12} />
            <span>
              {t('observatory.modelsLoaded', { count: String(loadedCount) })}
            </span>
          </DockItem>
          <span className="dock-separator" aria-hidden="true" />
          <DockItem>
            <HardDrive size={12} />
            <span>
              {runningJobs > 0
                ? t('training.status.running')
                : theme === 'polar'
                  ? t('settings.themePolar')
                  : theme === 'observatory'
                    ? t('settings.themeObservatory')
                    : t('settings.themeDaylight')}
            </span>
          </DockItem>
          <span className="ms-auto" />
          <DockItem>
            <span>{localeNames[locale]}</span>
          </DockItem>
          <span className="dock-separator" aria-hidden="true" />
          <button type="button" className="polar-btn polar-btn-ghost px-1.5 py-0.5 text-xs" onClick={openPalette}>
            <Command size={11} />
            <span className="palette-key">{isApplePlatform() ? '\u2318K' : 'Ctrl K'}</span>
          </button>
        </footer>
      </div>

      {/* Mobile bottom navigation (phones / narrow PWA viewports) */}
      <nav
        className="mobile-dock"
        aria-label={t('nav.observatory')}
        data-snow-surface="accumulate"
        data-snow-warm="true"
      >
        <button
          type="button"
          className="mobile-dock-item"
          data-active={mobileActive.home}
          onClick={() => navigate('/app')}
          aria-current={mobileActive.home ? 'page' : undefined}
        >
          <Compass size={20} />
          <span>{t('nav.home')}</span>
        </button>
        <button
          type="button"
          className="mobile-dock-item"
          data-active={mobileActive.models}
          onClick={() => navigate('/app/catalog')}
          aria-current={mobileActive.models ? 'page' : undefined}
        >
          <Boxes size={20} />
          <span>{t('nav.catalog')}</span>
        </button>
        <button
          type="button"
          className="mobile-dock-item"
          onClick={() => setSheetOpen(true)}
          aria-expanded={sheetOpen}
        >
          <Menu size={20} />
          <span>{t('nav.more')}</span>
        </button>
        <button
          type="button"
          className="mobile-dock-item"
          data-active={mobileActive.activity}
          onClick={() => navigate('/app/experiments')}
          aria-current={mobileActive.activity ? 'page' : undefined}
        >
          <History size={20} />
          <span>{t('nav.activity')}</span>
        </button>
        <button
          type="button"
          className="mobile-dock-item"
          data-active={mobileActive.settings}
          onClick={() => navigate('/app/settings')}
          aria-current={mobileActive.settings ? 'page' : undefined}
        >
          <Settings2 size={20} />
          <span>{t('nav.settings')}</span>
        </button>
      </nav>

      {sheetOpen && (
        <>
          <button
            type="button"
            className="mobile-sheet-backdrop"
            aria-label={t('common.close')}
            onClick={() => setSheetOpen(false)}
          />
          <div className="mobile-sheet glass glass-fx" role="dialog" aria-label={t('nav.more')}>
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="eyebrow">{t('nav.more')}</span>
              <button
                type="button"
                className="polar-btn polar-btn-ghost px-1.5 py-0.5"
                onClick={() => setSheetOpen(false)}
                aria-label={t('common.close')}
              >
                <X size={14} />
              </button>
            </div>
            {sheetDestinations.map((destination) => {
              const Icon = destination.icon;
              const active = destination.end
                ? path === destination.to
                : path.startsWith(destination.to);
              return (
                <button
                  key={destination.to}
                  type="button"
                  className="mobile-sheet-row"
                  data-active={active}
                  onClick={() => navigate(destination.to)}
                >
                  <Icon size={18} />
                  <span>{t(destination.labelKey)}</span>
                </button>
              );
            })}
            <button
              type="button"
              className="mobile-sheet-row"
              onClick={() => {
                setSheetOpen(false);
                openPalette();
              }}
            >
              <Command size={18} />
              <span>{t('palette.hint')}</span>
            </button>
            <button
              type="button"
              className="mobile-sheet-row"
              onClick={() => navigate('/')}
            >
              <Globe size={18} />
              <span>{t('nav.backToSite')}</span>
            </button>
          </div>
        </>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

function DockItem({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5" style={{ fontSize: 'inherit' }}>
      {children}
    </span>
  );
}

/** Route-level skeleton shown while a workspace chunk loads.
 *  Keeps the shell mounted and avoids a blank flash. */
function RouteLoading() {
  return (
    <div className="route-loading-skeleton" aria-hidden="true">
      <div className="route-loading-bar">
        <div className="route-loading-bar-fill" />
      </div>
      <div className="skeleton skeleton-page-title" />
      <div className="skeleton skeleton-page-subtitle" />
      <div className="route-loading-grid">
        <div className="skeleton skeleton-card" />
        <div className="skeleton skeleton-card" />
        <div className="skeleton skeleton-card skeleton-card-wide" />
      </div>
    </div>
  );
}
