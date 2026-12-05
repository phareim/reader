/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [
    require('./config/tufte.preset.cjs'),
  ],
  content: [
    './components/**/*.{js,vue,ts}',
    './pages/**/*.vue',
    './plugins/**/*.{js,ts}',
    './app.vue',
  ],
  theme: {
    extend: {
      typography: () => ({
        DEFAULT: {
          css: {
            fontFamily: "var(--font-reading)",
            color: 'var(--ink-prose)',
            maxWidth: 'none',
            fontSize: 'var(--prose-size)',
            lineHeight: 'var(--prose-leading)',
            fontWeight: '300',
            h1: { color: 'var(--ink-primary)', fontWeight: '500' },
            h2: { color: 'var(--ink-primary)', fontWeight: '500' },
            h3: { color: 'var(--ink-primary)', fontWeight: '500' },
            h4: { color: 'var(--ink-primary)', fontWeight: '500' },
            strong: { color: 'var(--ink-primary)', fontWeight: '500' },
            a: { color: 'var(--accent-dot)', textDecorationThickness: '1px', textUnderlineOffset: '3px' },
            blockquote: { color: 'var(--ink-primary)', borderLeftColor: 'var(--rule-quote)', fontStyle: 'italic' },
            'blockquote p:first-of-type::before': { content: 'none' },
            'blockquote p:last-of-type::after': { content: 'none' },
            hr: { borderColor: 'var(--rule-main)' },
            code: { color: 'var(--ink-primary)', backgroundColor: 'var(--bg-well)' },
            'code::before': { content: 'none' },
            'code::after': { content: 'none' },
            pre: { backgroundColor: 'var(--bg-well)', color: 'var(--ink-prose)' },
            figcaption: { color: 'var(--ink-byline)' },
          },
        },
      }),
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
  ],
}
