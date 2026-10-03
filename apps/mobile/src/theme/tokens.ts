/**
 * Typed access to the design tokens of context/ui-context.md.
 *
 * The values live in `tokens.json` because two very different consumers need them:
 * `tailwind.config.js`, evaluated by Metro's plain Node process before any
 * TypeScript transform, and this module. A JSON file is the only format both read
 * natively, so the Tailwind theme and the native-API consumers cannot drift — which
 * is exactly the failure the legacy app had (empty `theme.extend`, colours stranded
 * in an unwired `constants/colors.ts`, hex literals leaking into JSX).
 *
 * Importing a token here is NOT a licence to write a hex literal in JSX. It exists
 * only for the native APIs that cannot take a class name: BlurView `tint`,
 * LinearGradient `colors`, StatusBar, Reanimated interpolation and the `color` prop
 * of `lucide-react-native`.
 *
 * `blur.glass` is the `backdrop-filter: blur(16px)` of the spec in CSS pixels;
 * `blur.surfaceIntensity` is the expo-blur 0..100 intensity that matches it.
 */
import tokens from './tokens.json';

export const colors = tokens.colors;
export const blur = tokens.blur;

export type TokenColorName = keyof typeof tokens.colors;

/** Icon sizes mandated by ui-context.md: 16 / 20 / 24. No other size is allowed. */
export const ICON_SIZE = { sm: 16, md: 20, lg: 24 } as const;
export type IconSize = keyof typeof ICON_SIZE;

/** Lucide stroke width range of ui-context.md (1.75px - 2px). */
export const ICON_STROKE = 1.75;
