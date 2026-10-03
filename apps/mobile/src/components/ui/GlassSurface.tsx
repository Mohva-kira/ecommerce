/**
 * The glassmorphic primitive.
 *
 * ui-context.md asks for `backdrop-filter: blur(16px)`, a translucent fill, a 1px
 * `border-glass` outline and a brighter top edge simulating light refraction. React
 * Native has no backdrop-filter, so the effect is three stacked layers:
 *
 *   1. `BlurView` — samples what is behind the surface (the real blur).
 *   2. a `bg-glass-surface` / `bg-glass-elevated` fill — the translucent white wash.
 *   3. a `border-border-glass` hairline, plus an absolutely-positioned 1px
 *      `bg-border-highlight` strip along the top edge for the refraction highlight.
 *
 * The highlight is a sibling view rather than `borderTopColor`, because a single
 * element cannot have one border colour on top and another on the remaining sides.
 */
import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { blur } from '@/theme/tokens';

export type GlassElevation = 'surface' | 'elevated';
export type GlassRadius = '2xl' | '3xl' | 'xl' | 'full';

export interface GlassSurfaceProps {
  children?: ReactNode;
  /** `surface` is the resting state, `elevated` the active/hover/modal state. */
  elevation?: GlassElevation;
  /** ui-context.md radius scale. Cards default to `2xl`. */
  radius?: GlassRadius;
  /** Extra NativeWind classes for layout only (padding, flex, width). */
  className?: string;
  /** Overrides the blur strength; defaults to the 16px-equivalent of the spec. */
  intensity?: number;
  /** Set false for a surface over an opaque background where blur buys nothing. */
  withBlur?: boolean;
  /** Hides the top refraction edge, e.g. for a pill that sits inside another card. */
  withHighlight?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const RADIUS_CLASS: Readonly<Record<GlassRadius, string>> = {
  xl: 'rounded-xl',
  '2xl': 'rounded-2xl',
  '3xl': 'rounded-3xl',
  full: 'rounded-full',
};

const FILL_CLASS: Readonly<Record<GlassElevation, string>> = {
  surface: 'bg-glass-surface',
  elevated: 'bg-glass-elevated',
};

export function GlassSurface({
  children,
  elevation = 'surface',
  radius = '2xl',
  className = '',
  intensity,
  withBlur = true,
  withHighlight = true,
  style,
  testID,
}: GlassSurfaceProps): React.JSX.Element {
  const resolvedIntensity =
    intensity ?? (elevation === 'elevated' ? blur.backdropIntensity : blur.surfaceIntensity);

  return (
    <View
      testID={testID}
      style={style}
      className={`overflow-hidden border border-border-glass ${RADIUS_CLASS[radius]} ${FILL_CLASS[elevation]} ${className}`}
    >
      {withBlur ? (
        <BlurView
          intensity={resolvedIntensity}
          tint="dark"
          // Fills the parent behind the content; `absolute inset-0` keeps it out of
          // the layout so padding passed via className still applies to children.
          className="absolute inset-0"
        />
      ) : null}
      {withHighlight ? (
        <View className="absolute left-0 right-0 top-0 h-px bg-border-highlight" />
      ) : null}
      {children}
    </View>
  );
}
