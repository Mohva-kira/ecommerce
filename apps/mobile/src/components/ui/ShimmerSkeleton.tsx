/**
 * Translucent shimmer loader (ui-context.md "Skeleton Loaders"), shown while a quote
 * resolves and while compliance is evaluated.
 *
 * The highlight is a gradient band translated across the block on the UI thread by
 * Reanimated, so it keeps 60 FPS while the glass surfaces animate — a JS-driven
 * `Animated` loop would contend with the same thread that is rendering the message
 * list. The animation is started in an effect and cancelled on unmount so a skeleton
 * that disappears mid-sweep does not keep a worklet alive.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { colors } from '@/theme/tokens';

export interface ShimmerSkeletonProps {
  /** Height in points. Width follows the parent unless `width` is given. */
  height: number;
  width?: number | `${number}%`;
  radius?: 'xl' | '2xl' | '3xl' | 'full';
  className?: string;
  testID?: string;
}

const RADIUS_CLASS = {
  xl: 'rounded-xl',
  '2xl': 'rounded-2xl',
  '3xl': 'rounded-3xl',
  full: 'rounded-full',
} as const;

const SWEEP_MS = 1_400;

export function ShimmerSkeleton({
  height,
  width,
  radius = '2xl',
  className = '',
  testID,
}: ShimmerSkeletonProps): React.JSX.Element {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withRepeat(
      withTiming(1, { duration: SWEEP_MS, easing: Easing.inOut(Easing.quad) }),
      -1,
      false,
    );
    return () => cancelAnimation(progress);
  }, [progress]);

  const sweepStyle = useAnimatedStyle(() => ({
    // -100% to 200% of the block width, so the band enters and leaves fully.
    transform: [{ translateX: (progress.value * 3 - 1) * 200 }],
  }));

  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityLabel="Chargement"
      style={width === undefined ? { height } : { height, width }}
      className={`overflow-hidden bg-glass-surface ${RADIUS_CLASS[radius]} ${className}`}
    >
      <Animated.View style={[{ width: 200, height: '100%' }, sweepStyle]}>
        <LinearGradient
          // The gradient needs literal colour stops: a gradient cannot be expressed as
          // a NativeWind class. Values come from the token module, not from hex here.
          colors={[colors.glassSurface, colors.glassElevated, colors.glassSurface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ flex: 1 }}
        />
      </Animated.View>
    </View>
  );
}
