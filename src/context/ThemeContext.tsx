import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { Theme } from '../types';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window !== 'undefined') {
      const saved = (localStorage.getItem('open-pmi-theme') ?? localStorage.getItem('mini-ai-lab-theme')) as Theme | null;
      if (saved) return saved;
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'fluent' : 'retro';
    }
    return 'retro';
  });

  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const root = document.documentElement;
    root.classList.remove('retro-theme', 'fluent-theme');
    root.classList.add(`${theme}-theme`);
    localStorage.setItem('open-pmi-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!mounted) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
    const handleChange = (e: MediaQueryListEvent) => {
      const saved = localStorage.getItem('open-pmi-theme') ?? localStorage.getItem('mini-ai-lab-theme');
      if (!saved) {
        setThemeState(e.matches ? 'fluent' : 'retro');
      }
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [mounted]);

  const setTheme = useCallback((newTheme: Theme) => {
    setThemeState(newTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState(prev => prev === 'retro' ? 'fluent' : 'retro');
  }, []);

  if (!mounted) {
    return (
      <ThemeContext.Provider value={{ theme: 'retro', toggleTheme: () => {}, setTheme: () => {} }}>
        {children}
      </ThemeContext.Provider>
    );
  }

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}