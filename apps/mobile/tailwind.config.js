/* eslint-env node */
/**
 * The design system, wired.
 *
 * Every semantic token of context/ui-context.md lives here and ONLY here.
 * code-standards.md forbids raw hexadecimal values in JSX; the legacy app broke
 * that rule because its `theme.extend` was empty while the colours sat in an
 * unwired `src/constants/colors.ts`. Components consume class names
 * (`bg-bg-base`, `text-text-muted`, `border-border-glass`, ...) and nothing else.
 *
 * `src/theme/tokens.ts` re-exports the same values for the handful of native APIs
 * that cannot take a class name (BlurView tint, LinearGradient stops, StatusBar).
 * It imports from this file so the two can never drift.
 *
 * @type {import('tailwindcss').Config}
 */
const tokens = require('./src/theme/tokens.json');

module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        'bg-base': tokens.colors.bgBase,
        'glass-surface': tokens.colors.glassSurface,
        'glass-elevated': tokens.colors.glassElevated,
        'text-primary': tokens.colors.textPrimary,
        'text-muted': tokens.colors.textMuted,
        'accent-primary': tokens.colors.accentPrimary,
        'accent-glow': tokens.colors.accentGlow,
        'border-glass': tokens.colors.borderGlass,
        'border-highlight': tokens.colors.borderHighlight,
        'state-error': tokens.colors.stateError,
        'state-success': tokens.colors.stateSuccess,
        'state-warning': tokens.colors.stateWarning,
      },
      fontFamily: {
        // Inter SemiBold / Bold — amounts, section titles, confirmation cartridges.
        display: ['Inter_600SemiBold'],
        'display-bold': ['Inter_700Bold'],
        // Inter Regular / Medium — agent bubbles, contact labels, fee details.
        body: ['Inter_400Regular'],
        'body-medium': ['Inter_500Medium'],
        // JetBrains Mono — idempotency keys, transaction references, the parity.
        mono: ['JetBrainsMono_400Regular'],
        'mono-medium': ['JetBrainsMono_500Medium'],
      },
      borderRadius: {
        // ui-context.md radius scale. 2xl/3xl/xl/full are the only ones used.
        xl: '12px',
        '2xl': '16px',
        '3xl': '24px',
      },
      boxShadow: {
        glow: `0 0 24px ${tokens.colors.accentGlow}`,
      },
      blurRadius: {
        glass: tokens.blur.glass,
      },
    },
  },
  plugins: [],
};
