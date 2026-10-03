/**
 * A `GlassSurface` with the card padding and `rounded-2xl` radius of ui-context.md,
 * plus the explicit `isLoading` / `hasError` handling code-standards.md requires of
 * every component that can show remote data.
 *
 * `isLoading` renders a `ShimmerSkeleton` of the same shape rather than a spinner: the
 * conversational flow is a message list, and a spinner inside a message bubble reads
 * as a stall while a shimmer reads as "arriving".
 */
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GlassSurface } from './GlassSurface';
import type { GlassElevation } from './GlassSurface';
import { ShimmerSkeleton } from './ShimmerSkeleton';

export interface GlassCardProps {
  children?: ReactNode;
  isLoading?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  elevation?: GlassElevation;
  className?: string;
  /** Makes the card pressable; the surface lifts to `elevated` while held. */
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  /** Height of the shimmer block shown while loading. */
  skeletonHeight?: number;
}

export function GlassCard({
  children,
  isLoading = false,
  hasError = false,
  errorMessage,
  elevation = 'surface',
  className = '',
  onPress,
  accessibilityLabel,
  testID,
  skeletonHeight = 72,
}: GlassCardProps): React.JSX.Element {
  const body = isLoading ? (
    <View className="p-4">
      <ShimmerSkeleton height={skeletonHeight} radius="2xl" />
    </View>
  ) : hasError ? (
    <View className="p-4">
      <Text className="font-body text-sm text-state-error">
        {errorMessage ?? 'Une erreur est survenue.'}
      </Text>
    </View>
  ) : (
    children
  );

  if (onPress !== undefined) {
    return (
      <Pressable
        onPress={onPress}
        disabled={isLoading}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      >
        {({ pressed }) => (
          <GlassSurface
            elevation={pressed ? 'elevated' : elevation}
            radius="2xl"
            className={className}
          >
            {body}
          </GlassSurface>
        )}
      </Pressable>
    );
  }

  return (
    <GlassSurface elevation={elevation} radius="2xl" className={className} testID={testID}>
      {body}
    </GlassSurface>
  );
}
