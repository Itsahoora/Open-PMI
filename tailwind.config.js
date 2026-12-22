/** @type {import('tailwindcss').Config} */

/**
 * Polar Glass design tokens. All colors resolve to CSS custom properties
 * (space-separated RGB channels) so switching the root class between
 * `.polar-theme`, `.observatory-theme` and `.daylight-theme` re-skins
 * the entire application — one set of utilities, three complete themes.
 */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        polar: {
          canvas: 'rgb(var(--bg-canvas) / <alpha-value>)',
          deep: 'rgb(var(--bg-deep) / <alpha-value>)',
          surface1: 'rgb(var(--surface-1) / <alpha-value>)',
          surface2: 'rgb(var(--surface-2) / <alpha-value>)',
          surface3: 'rgb(var(--surface-3) / <alpha-value>)',
          border: 'rgb(var(--glass-border) / <alpha-value>)',
          text: 'rgb(var(--text-primary) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary) / <alpha-value>)',
          muted: 'rgb(var(--text-muted) / <alpha-value>)',
          accent: 'rgb(var(--accent) / <alpha-value>)',
          'accent-strong': 'rgb(var(--accent-strong) / <alpha-value>)',
          pine: 'rgb(var(--pine) / <alpha-value>)',
          'pine-soft': 'rgb(var(--pine-soft) / <alpha-value>)',
          cranberry: 'rgb(var(--cranberry) / <alpha-value>)',
          'cranberry-soft': 'rgb(var(--cranberry-soft) / <alpha-value>)',
          warning: 'rgb(var(--warning) / <alpha-value>)',
          danger: 'rgb(var(--danger) / <alpha-value>)',
          success: 'rgb(var(--success) / <alpha-value>)',
        },
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Fira Code"', 'Consolas', 'ui-monospace', 'monospace'],
        sans: ['"Vazirmatn"', '"Segoe UI"', 'Tahoma', 'system-ui', 'sans-serif'],
        persian: ['"Vazirmatn"', '"Segoe UI"', 'Tahoma', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        panel: 'var(--radius-panel)',
        control: 'var(--radius-control)',
        small: 'var(--radius-small)',
      },
      boxShadow: {
        glass: 'var(--shadow-1)',
        'glass-lg': 'var(--shadow-2)',
      },
      transitionTimingFunction: {
        glass: 'var(--ease-glass)',
      },
      zIndex: {
        rail: '20',
        dock: '25',
        snow: '41',
        mobileDock: '40',
        mobileSheet: '95',
        overlay: '80',
        palette: '100',
        toast: '120',
      },
    },
  },
  plugins: [],
};
