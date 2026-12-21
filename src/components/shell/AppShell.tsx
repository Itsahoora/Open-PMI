/**
 * The workstation shell: a narrow instrument rail, a layered workspace
 * and a persistent status dock. No top navbar, no dashboard grid —
 * navigation lives in the rail (icons + tooltips), context in the dock.
 *
 * Ctrl/Cmd + K opens the global command palette from anywhere.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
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

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.userAgent) || navigator.platform?.toUpperCase().includes('MAC');
}

export function AppShell() {
  const { t, locale, dir } = useI18n();
  const { capabilities, registry, jobs } = useRuntime();
  const { theme } = useTheme();
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openPalette = useCallback(() => setPaletteOpen(true), []);

  useEffect(() => {
    localStorage.setItem('open-pmi-sidebar', sidebarExpanded ? 'expanded' : 'collapsed');
  }, [sidebarExpanded]);

  const loadedCount = registry.filter((entry) => entry.status === 'loaded').length;
  const runningJobs = jobs.filter(
    (job) => job.status === 'running' || job.status === 'queued',
  ).length;
  const inferenceReady = capabilities?.inference ?? false;

  return (
    <div className="workstation" dir={dir}>
      <nav className={`instrument-rail${sidebarExpanded ? ' expanded' : ''}`} aria-label={t('nav.observatory')}>
        <div className="rail-brand mb-1" title={t('app.name')}>
          <Snowflake size={19} className="text-polar-accent-strong" />
          {sidebarExpanded && <span>Open-PMI</span>}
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
        <div className="workspace-scroll" key={location.pathname.split('/').slice(0, 3).join('/')}>
          <div className="workspace-plate">
            <div className="workspace-sheet">
              <Outlet />
            </div>
          </div>
        </div>

        <footer className="command-dock" role="status">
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
