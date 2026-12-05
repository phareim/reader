/* Reader Tailwind preset — semantic utilities backed by assets/css/juice.css. */

module.exports = {
  theme: {
    extend: {
      colors: {
        paper:           'var(--surface-page)',
        'paper-surface': 'var(--surface-surface)',
        'paper-raised':  'var(--surface-card)',
        'paper-sunk':    'var(--surface-sunk)',
        'paper-pill':    'var(--surface-pill)',
        'paper-hover':   'var(--surface-hover)',
        ink:             'var(--text-strong)',
        body:            'var(--text-body)',
        mute:            'var(--text-muted)',
        faint:           'var(--text-faint)',
        accent:          'var(--accent-lime)',
        'accent-ink':    'var(--accent-dot)',
        'accent-on':     'var(--accent-lime-ink)',
        rule:            'var(--border-rule)',
        'rule-strong':   'var(--border-strong)',
        'rule-card':     'var(--border-card)',
      },
      fontFamily: {
        sans:    ['Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        reading: ['Roboto', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        serif:   ['Roboto', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono:    ['SF Mono', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      borderColor: {
        rule:          'var(--border-rule)',
        'rule-strong': 'var(--border-strong)',
        'rule-card':   'var(--border-card)',
      },
      maxWidth: {
        measure: 'var(--measure)',
      },
    },
  },
}
