/** Polar Observatory theme context — three complete themes:
 *  `polar` (seasonal default), `observatory` (permanent dark),
 *  `daylight` (permanent light). Also owns the ambient-motion setting
 *  (snow + aurora animation) which respects `prefers-reduced-motion`
 *  and can be disabled explicitly. */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Theme = 'polar' | 'observatory' | 'daylight';
export type AmbientMotion = 'full' | 'reduced';

const STORAGE_KEY = 'open-pmi-theme';
const LEGACY_KEYS = ['open-pmi-old-theme', 'mini-ai-lab-theme'];
const MOTION_KEY = 'open-pmi-motion';
const SEASONAL_DEFAULT: Theme = 'polar';

function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return SEASONAL_DEFAULT;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'polar' || stored === 'observatory' || stored === 'daylight') return stored;
    // Legacy single-light/dark themes map onto the permanent alternatives
    // so pre-Polar installations keep a working, non-seasonal appearance.
    for (const key of LEGACY_KEYS) {
      const legacy = window.localStorage.getItem(key);
      if (legacy === 'fluent') return 'daylight';
      if (legacy === 'retro') return 'polar';
    }
  } catch {
    // Storage disabled: keep the seasonal default.
  }
  return SEASONAL_DEFAULT;
}

function readStoredMotion(): AmbientMotion {
  if (typeof window === 'undefined') return 'full';
  const stored = window.localStorage.getItem(MOTION_KEY);
  return stored === 'reduced' ? 'reduced' : 'full';
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  motion: AmbientMotion;
  setMotion: (motion: AmbientMotion) => void;
  /** Effective ambient animation level, honoring the OS setting. */
  ambientAnimation: boolean;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);
  const [motion, setMotionState] = useState<AmbientMotion>(readStoredMotion);
  const [systemReduced, setSystemReduced] = useState(prefersReducedMotion);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (event: MediaQueryListEvent) => setSystemReduced(event.matches);
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('polar-theme', 'observatory-theme', 'daylight-theme', 'retro-theme', 'fluent-theme');
    root.classList.add(`${theme}-theme`);
    root.dataset.motion = systemReduced || motion === 'reduced' ? 'reduced' : 'full';
    window.localStorage.setItem(STORAGE_KEY, theme);
  }, [theme, motion, systemReduced]);

  const setTheme = useCallback((next: Theme) => setThemeState(next), []);
  const setMotion = useCallback((next: AmbientMotion) => setMotionState(next), []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      motion,
      setMotion,
      ambientAnimation: !systemReduced && motion === 'full',
    }),
    [theme, setTheme, motion, setMotion, systemReduced],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
