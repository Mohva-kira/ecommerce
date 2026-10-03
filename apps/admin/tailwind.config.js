/**
 * Admin tokens from context/ui-context.md, section "Admin Web (Back-Office)".
 *
 * The back-office deliberately does NOT reuse the mobile glassmorphic theme: a
 * blurred translucent surface makes a 500-row transaction table unreadable and
 * slows down a compliance analyst. Light, dense, high-contrast instead, derived
 * from the same semantic colours so a status reads identically on both sides.
 *
 * No raw hex may appear in JSX — these tokens are the only source.
 *
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        'admin-bg': '#F8FAFC',
        'admin-surface': '#FFFFFF',
        'admin-surface-muted': '#F1F5F9',
        'admin-border': '#E2E8F0',
        'admin-text': '#0B0F19',
        'admin-text-muted': '#64748B',
        'accent-primary': '#FF6600',
        'state-error': '#EF4444',
        'state-success': '#10B981',
        'state-warning': '#F59E0B',
      },
      fontFamily: {
        // Inter for the interface.
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        // JetBrains Mono is mandatory for every technical identifier (UUIDv7,
        // idempotency key, operator reference, PaymentIntent id) and every amount
        // column, so digits align vertically and are comparable at a glance.
        mono: ['"JetBrains Mono"', '"Space Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        // ui-context.md: rounded-md (6px) for cards, fields and buttons. The
        // mobile rounded-2xl / rounded-3xl do not apply to the back-office.
        md: '6px',
      },
      fontSize: {
        // The table/body size the density rules mandate.
        sm: ['0.8125rem', { lineHeight: '1.25rem' }],
      },
      spacing: {
        // Maximum table row height per the density rules.
        10: '2.5rem',
      },
    },
  },
  plugins: [],
};
