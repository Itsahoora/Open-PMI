/**
 * Global command palette (Ctrl/Cmd + K).
 *
 * Registers destinations, models, appearance switches and contextual
 * actions in one fuzzy-searchable surface. Keyboard-first, accessible:
 * focus trap, arrow navigation, Escape closes, Enter runs.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Compass,
  Boxes,
  FlaskConical,
  History,
  ScatterChart,
  Stethoscope,
  Settings2,
  Globe,
  Palette,
  Snowflake,
  Telescope,
  MoonStar,
  Sun,
  Search,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useTheme, type Theme } from '../../context/ThemeContext';
import { useRuntime } from '../../runtime/context';
import { localeNames, type Locale } from '../../i18n';
import type { TranslationKey } from '../../i18n/locales/en';

interface Command {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  section: TranslationKey;
  icon: React.ElementType;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const { registry } = useRuntime();
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const commands = useMemo<Command[]>(() => {
    const destinations: Command[] = [
      { id: 'nav.observatory', hint: '/app', section: 'palette.section.navigate', icon: Compass, run: () => navigate('/app') },
      { id: 'nav.catalog', hint: '/app/catalog', section: 'palette.section.navigate', icon: Boxes, run: () => navigate('/app/catalog') },
      { id: 'nav.training', hint: '/app/training', section: 'palette.section.navigate', icon: FlaskConical, run: () => navigate('/app/training') },
      { id: 'nav.experiments', hint: '/app/experiments', section: 'palette.section.navigate', icon: History, run: () => navigate('/app/experiments') },
      { id: 'nav.analysis', hint: '/app/analysis', section: 'palette.section.navigate', icon: ScatterChart, run: () => navigate('/app/analysis') },
      { id: 'nav.diagnostics', hint: '/app/diagnostics', section: 'palette.section.navigate', icon: Stethoscope, run: () => navigate('/app/diagnostics') },
      { id: 'nav.settings', hint: '/app/settings', section: 'palette.section.navigate', icon: Settings2, run: () => navigate('/app/settings') },
    ].map((item) => ({ ...item, label: t(item.id as TranslationKey), keywords: t(`${item.id}.hint` as TranslationKey), section: 'palette.section.navigate' as TranslationKey }));

    const models: Command[] = registry.map((entry) => ({
      id: `model:${entry.manifest.id}`,
      label: entry.manifest.name,
      hint: entry.manifest.id,
      keywords: `${entry.manifest.tags.join(' ')} ${entry.manifest.task}`,
      section: 'palette.section.models' as TranslationKey,
      icon: Telescope,
      run: () => navigate(`/app/models/${entry.manifest.id}`),
    }));

    const themes: Command[] = (['polar', 'observatory', 'daylight'] as Theme[]).map((themeId) => ({
      id: `theme:${themeId}`,
      label: t(`settings.theme${themeId === 'polar' ? 'Polar' : themeId === 'observatory' ? 'Observatory' : 'Daylight'}` as TranslationKey),
      keywords: themeId,
      section: 'palette.section.theme' as TranslationKey,
      icon: themeId === 'polar' ? Snowflake : themeId === 'observatory' ? MoonStar : Sun,
      run: () => setTheme(themeId),
    }));

    const languages: Command[] = (['fa', 'en'] as Locale[]).map((code) => ({
      id: `locale:${code}`,
      label: localeNames[code],
      keywords: code === 'fa' ? 'persian farsi' : 'english',
      section: 'palette.section.theme' as TranslationKey,
      icon: Globe as React.ElementType,
      run: () => setLocale(code),
    }));

    return [...destinations, ...models, ...themes, ...languages];
  }, [t, navigate, registry, setTheme, setLocale]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter((command) =>
      `${command.label} ${command.hint ?? ''} ${command.keywords ?? ''}`
        .toLowerCase()
        .includes(needle),
    );
  }, [commands, query]);

  // Reset selection when the palette opens or the query changes.
  useEffect(() => {
    setSelected(0);
  }, [query, open]);

  const execute = useCallback(
    (command: Command) => {
      command.run();
      onClose();
    },
    [onClose],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelected((value) => Math.min(results.length - 1, value + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelected((value) => Math.max(0, value - 1));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const command = results[selected];
        if (command) execute(command);
      }
    },
    [results, selected, execute, onClose],
  );

  useEffect(() => {
    if (!open) return;
    const item = listRef.current?.querySelector<HTMLElement>(`[data-index='${selected}']`);
    item?.scrollIntoView({ block: 'nearest' });
  }, [selected, open]);

  if (!open) return null;
  const _ = location; // palette reacts to navigation via memo deps

  return (
    <div
      className="palette-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.hint')}
    >
      <div className="palette-window glass-3" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2 px-3">
          <Search size={15} className="text-polar-muted shrink-0" />
          <input
            autoFocus
            className="palette-input"
            placeholder={t('palette.placeholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('palette.placeholder')}
          />
          <span className="palette-key">Esc</span>
        </div>
        <div className="palette-list" ref={listRef}>
          {results.length === 0 && (
            <div className="empty-state">
              <p className="empty-title">{t('palette.noResults')}</p>
            </div>
          )}
          {results.map((command, index) => {
            const Icon = command.icon;
            const showHeader = index === 0 || results[index - 1].section !== command.section;
            return (
              <React.Fragment key={command.id}>
                {showHeader && (
                  <div className="eyebrow px-2 py-1">{t(command.section)}</div>
                )}
                <div
                  data-index={index}
                  data-selected={index === selected}
                  className="palette-row"
                  tabIndex={-1}
                  role="option"
                  aria-selected={index === selected}
                  onClick={() => execute(command)}
                  onMouseMove={() => setSelected(index)}
                >
                  <Icon size={15} className="shrink-0 opacity-80" />
                  <span className="truncate">{command.label}</span>
                  {command.hint && (
                    <span className="palette-row-aside mono ltr-embed">{command.hint}</span>
                  )}
                </div>
              </React.Fragment>
            );
          })}
        </div>
        <PaletteFooter />
      </div>
    </div>
  );
}

function PaletteFooter() {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 px-3 py-2 text-xs text-polar-muted border-t border-polar-border/20">
      <span className="palette-key">↑↓</span>
      <span>{t('palette.hint')}</span>
      <span className="ms-auto flex items-center gap-2">
        <Palette size={12} />
        Polar Glass
      </span>
    </div>
  );
}
