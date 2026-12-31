/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        base: 'var(--color-base)',
        surface: 'var(--color-surface)',
        elevated: 'var(--color-elevated)',
        glass: 'var(--color-glass)',
        'glass-strong': 'var(--color-glass-strong)',
        overlay: 'var(--color-overlay)',
        line: 'var(--color-line)',
        'line-strong': 'var(--color-line-strong)',
        ink: 'var(--color-ink)',
        muted: 'var(--color-muted)',
        faint: 'var(--color-faint)',
        hover: 'var(--color-hover)',
        'hover-strong': 'var(--color-hover-strong)',
        subtle: 'var(--color-subtle)',
        track: 'var(--color-track)',
        accent: 'var(--color-accent)',
        'accent-dim': 'var(--color-accent-dim)',
        'accent-border': 'var(--color-accent-border)',
        'accent-ink': 'var(--color-accent-ink)',
        danger: 'var(--color-danger)',
        'danger-dim': 'var(--color-danger-dim)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        sm2: '4px',
        md2: '6px',
      },
      transitionDuration: {
        fast: '150ms',
        mid: '200ms',
      },
    },
  },
  plugins: [],
};
