import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { I18nProvider, useI18n, localeNames } from '../i18n';
import { ThemeProvider, useTheme } from '../context/ThemeContext';
import { ToastProvider, useToast } from '../state/toasts';
import { isTauriEnvironment, engineCompanionUrl } from '../runtime/detect';
import { LanguagesIcon } from 'lucide-react';

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <ThemeProvider>
        <ToastProvider>{ui}</ToastProvider>
      </ThemeProvider>
    </I18nProvider>,
  );

function I18nProbe() {
  const { t, locale, dir, setLocale, formatNumber, formatPercent, formatDate } = useI18n();
  return (
    <div>
      <span data-testid="app-name">{t('app.name')}</span>
      <span data-testid="locale">{locale}</span>
      <span data-testid="dir">{dir}</span>
      <span data-testid="number">{formatNumber(1234.56)}</span>
      <span data-testid="percent">{formatPercent(0.1234)}</span>
      <span data-testid="date">{formatDate('2026-12-01T10:00:00Z')}</span>
      <button onClick={() => setLocale(locale === 'fa' ? 'en' : 'fa')}>switch</button>
      <span data-testid="interpolated">{t('app.version', { version: '0.2.0' })}</span>
    </div>
  );
}

function ThemeProbe() {
  const { theme, setTheme, ambientAnimation } = useTheme();
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="ambient">{String(ambientAnimation)}</span>
      <button onClick={() => setTheme(theme === 'polar' ? 'observatory' : 'polar')}>cycle</button>
    </div>
  );
}

function ToastProbe() {
  const { toast } = useToast();
  return <button onClick={() => toast({ title: 'hello', body: 'world', variant: 'success' })}>toast</button>;
}

describe('I18n system', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('defaults to Persian with RTL', () => {
    renderWithProviders(<I18nProbe />);
    expect(screen.getByTestId('locale').textContent).toBe('fa');
    expect(screen.getByTestId('dir').textContent).toBe('rtl');
    expect(screen.getByTestId('app-name').textContent).toBe('Open-PMI');
  });

  it('formats numbers with Western digits inside the Persian locale', () => {
    renderWithProviders(<I18nProbe />);
    expect(screen.getByTestId('number').textContent).toBe('1,234.56');
    expect(screen.getByTestId('percent').textContent).toBe('12.3%');
  });

  it('switches to English and back', () => {
    renderWithProviders(<I18nProbe />);
    fireEvent.click(screen.getByText('switch'));
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(screen.getByTestId('dir').textContent).toBe('ltr');
    fireEvent.click(screen.getByText('switch'));
    expect(screen.getByTestId('locale').textContent).toBe('fa');
  });

  it('interpolates variables in both languages', () => {
    renderWithProviders(<I18nProbe />);
    expect(screen.getByTestId('interpolated').textContent).toBe('نسخه 0.2.0');
    fireEvent.click(screen.getByText('switch'));
    expect(screen.getByTestId('interpolated').textContent).toBe('Version 0.2.0');
  });

  it('exposes locale display names', () => {
    expect(localeNames.fa).toBe('فارسی');
    expect(localeNames.en).toBe('English');
  });
});

describe('Theme system (Polar Glass)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to the seasonal Polar theme', () => {
    renderWithProviders(<ThemeProbe />);
    expect(screen.getByTestId('theme').textContent).toBe('polar');
    expect(document.documentElement.classList.contains('polar-theme')).toBe(true);
  });

  it('switches to the permanent dark theme and persists', () => {
    renderWithProviders(<ThemeProbe />);
    fireEvent.click(screen.getByText('cycle'));
    expect(screen.getByTestId('theme').textContent).toBe('observatory');
    expect(document.documentElement.classList.contains('observatory-theme')).toBe(true);
    expect(localStorage.getItem('open-pmi-theme')).toBe('observatory');
  });

  it('maps legacy stored themes onto the new system', () => {
    localStorage.setItem('mini-ai-lab-theme', 'fluent');
    renderWithProviders(<ThemeProbe />);
    expect(screen.getByTestId('theme').textContent).toBe('daylight');
  });
});

describe('Toast system', () => {
  it('shows and auto-dismisses toasts', () => {
    vi.useFakeTimers();
    renderWithProviders(<ToastProbe />);
    fireEvent.click(screen.getByText('toast'));
    expect(screen.getByText('hello')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4900);
    });
    expect(screen.queryByText('hello')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});

describe('Runtime detection', () => {
  it('reports the browser environment when no Tauri internals exist', () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = undefined;
    expect(isTauriEnvironment()).toBe(false);
  });

  it('detects Tauri internals', () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    expect(isTauriEnvironment()).toBe(true);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = undefined;
  });

  it('reads the engine companion URL from settings', () => {
    localStorage.removeItem('open-pmi-engine-url');
    expect(engineCompanionUrl()).toBeNull();
    localStorage.setItem('open-pmi-engine-url', 'http://127.0.0.1:8787');
    expect(engineCompanionUrl()).toBe('http://127.0.0.1:8787');
  });
});

describe('Design primitives', () => {
  it('renders icons without crashing (smoke)', () => {
    render(<LanguagesIcon data-testid="icon" />);
    expect(screen.getByTestId('icon')).toBeInTheDocument();
  });
});
