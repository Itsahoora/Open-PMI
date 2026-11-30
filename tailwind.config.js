/** @type {import('tailwindcss').Config} */

/**
 * Design tokens are exposed through the `theme-*` utility namespace
 * (e.g. `bg-theme-panel`, `text-theme-text`).
 *
 * Every token resolves to a CSS custom property so that switching the root
 * class between `.retro-theme` and `.fluent-theme` re-skins the whole app
 * without generating two copies of every utility.
 *
 * Colors are stored as space-separated RGB channels so Tailwind's
 * `<alpha-value>` placeholder can apply opacity modifiers (`bg-theme-accent/30`).
 */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        theme: {
          bg: 'rgb(var(--theme-bg) / <alpha-value>)',
          'bg-secondary': 'rgb(var(--theme-bg-secondary) / <alpha-value>)',
          'bg-tertiary': 'rgb(var(--theme-bg-tertiary) / <alpha-value>)',
          panel: 'rgb(var(--theme-panel) / <alpha-value>)',
          'panel-hover': 'rgb(var(--theme-panel-hover) / <alpha-value>)',
          border: 'rgb(var(--theme-border) / <alpha-value>)',
          'border-light': 'rgb(var(--theme-border-light) / <alpha-value>)',
          text: 'rgb(var(--theme-text) / <alpha-value>)',
          'text-secondary': 'rgb(var(--theme-text-secondary) / <alpha-value>)',
          'text-muted': 'rgb(var(--theme-text-muted) / <alpha-value>)',
          accent: 'rgb(var(--theme-accent) / <alpha-value>)',
          'accent-hover': 'rgb(var(--theme-accent-hover) / <alpha-value>)',
          warning: 'rgb(var(--theme-warning) / <alpha-value>)',
          danger: 'rgb(var(--theme-danger) / <alpha-value>)',
          info: 'rgb(var(--theme-info) / <alpha-value>)',
          success: 'rgb(var(--theme-success) / <alpha-value>)',
          signal: 'rgb(var(--theme-signal) / <alpha-value>)',
          // "dim" tokens are pre-blended translucent surfaces; alpha modifiers
          // on these are intentionally ignored (the string has no placeholder).
          'accent-dim': 'rgb(var(--theme-accent) / 0.12)',
          'warning-dim': 'rgb(var(--theme-warning) / 0.12)',
          'danger-dim': 'rgb(var(--theme-danger) / 0.12)',
          'info-dim': 'rgb(var(--theme-info) / 0.12)',
          'success-dim': 'rgb(var(--theme-success) / 0.12)',
          'signal-dim': 'rgb(var(--theme-signal) / 0.12)',
        },
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Fira Code"', 'Consolas', 'monospace'],
        sans: ['"Segoe UI"', 'Tahoma', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Segoe UI Semibold"', '"Segoe UI"', 'Tahoma', 'sans-serif'],
        retro: ['"Consolas"', '"Courier New"', 'monospace'],
        persian: ['"Vazirmatn"', '"Segoe UI"', 'Tahoma', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        none: '0',
        sm: '2px',
        DEFAULT: '4px',
        md: '6px',
        lg: '8px',
        xl: '12px',
        '2xl': '16px',
        '3xl': '20px',
      },
      boxShadow: {
        elevation: 'var(--shadow-elevation)',
        'elevation-lg': 'var(--shadow-elevation-lg)',
        inner: 'var(--shadow-inner)',
        glow: 'var(--shadow-glow)',
      },
      spacing: {
        '18': '4.5rem',
        '88': '22rem',
        '128': '32rem',
      },
      animation: {
        'slide-up': 'slideUp 0.3s ease-out both',
        'slide-down': 'slideDown 0.3s ease-out both',
        'page-in': 'pageIn 0.42s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'card-in': 'cardIn 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'bar-grow': 'barGrow 0.75s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'glow-pulse': 'glowPulse 3.2s ease-in-out infinite',
        'flicker': 'flicker 6s infinite',
        'shimmer': 'shimmer 1.6s linear infinite',
      },
      keyframes: {
        slideUp: {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideDown: {
          from: { opacity: '0', transform: 'translateY(-4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        pageIn: {
          from: { opacity: '0', transform: 'translateY(10px) scale(0.988)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        cardIn: {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        barGrow: {
          from: { transform: 'scaleX(0)' },
          to: { transform: 'scaleX(1)' },
        },
        glowPulse: {
          '0%, 100%': { opacity: '0.45' },
          '50%': { opacity: '0.9' },
        },
        flicker: {
          '0%, 97%, 100%': { opacity: '1' },
          '98%': { opacity: '0.96' },
          '99%': { opacity: '1' },
        },
        shimmer: {
          from: { backgroundPosition: '200% 0' },
          to: { backgroundPosition: '-200% 0' },
        },
      },
    },
  },
  plugins: [
    // Theme scoping variants: `fluent:` and `retro:` only emit CSS when the
    // corresponding class exists on an ancestor (set on <html> by ThemeProvider).
    function themeVariants({ addVariant }) {
      addVariant('retro', '.retro-theme &');
      addVariant('fluent', '.fluent-theme &');
      addVariant('retro-theme', '.retro-theme &');
      addVariant('fluent-theme', '.fluent-theme &');
    },
  ],
}