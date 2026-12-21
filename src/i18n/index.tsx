import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { en, type TranslationKey } from './locales/en';
import { fa } from './locales/fa';

export type Locale = 'fa' | 'en';
export type Direction = 'rtl' | 'ltr';
export type { TranslationKey };

type Variables = Record<string, string | number>;

interface I18nContextValue {
  locale: Locale;
  dir: Direction;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, variables?: Variables) => string;
  formatNumber: (value: number, maximumFractionDigits?: number) => string;
  formatInteger: (value: number) => string;
  formatPercent: (value: number, fractionDigits?: number) => string;
  formatDate: (value: string) => string;
}

const STORAGE_KEY = 'open-pmi-locale';
const LEGACY_STORAGE_KEY = 'mini-ai-lab-locale';
const dictionaries = { en, fa };

const I18nContext = createContext<I18nContextValue | undefined>(undefined);

function readStoredLocale(): Locale {
  if (typeof window === 'undefined') return 'fa';
  try {
    const stored =
      window.localStorage.getItem(STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    return stored === 'en' || stored === 'fa' ? stored : 'fa';
  } catch {
    // Storage disabled (privacy mode / embedded webview): fall back to
    // the default locale instead of crashing the provider's first render.
    return 'fa';
  }
}

function intlLocale(locale: Locale): string {
  // Western digits keep scientific values legible in the Persian interface.
  return locale === 'fa' ? 'fa-IR-u-nu-latn' : 'en-US';
}

function interpolate(template: string, variables?: Variables): string {
  if (!variables) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    Object.prototype.hasOwnProperty.call(variables, key)
      ? String(variables[key])
      : `{${key}}`
  );
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);
  const dir: Direction = locale === 'fa' ? 'rtl' : 'ltr';

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dir;
    window.localStorage.setItem(STORAGE_KEY, locale);
  }, [locale, dir]);

  const value = useMemo<I18nContextValue>(() => {
    const t: (key: TranslationKey, variables?: Variables) => string = (
  key: TranslationKey,
  variables?: Variables
) => {
  const translated = dictionaries[locale][key] ?? dictionaries.en[key] ?? key;
  return interpolate(String(translated), variables);
};

    return {
      locale,
      dir,
      setLocale: setLocaleState,
      t,
      formatNumber: (numberValue, maximumFractionDigits = 2) =>
        new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits }).format(numberValue),
      formatInteger: (numberValue) =>
        new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 0 }).format(numberValue),
      formatPercent: (numberValue, fractionDigits = 1) =>
        new Intl.NumberFormat(intlLocale(locale), {
          style: 'percent',
          minimumFractionDigits: fractionDigits,
          maximumFractionDigits: fractionDigits,
        }).format(numberValue),
      formatDate: (dateValue) => {
        const date = new Date(dateValue);
        if (Number.isNaN(date.getTime())) return dateValue;
        return new Intl.DateTimeFormat(intlLocale(locale), {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date);
      },
    };
  }, [locale, dir]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return context;
}

export const localeNames: Record<Locale, string> = {
  fa: 'فارسی',
  en: 'English',
};
