/**
 * Button. `rounded-xl` per the ui-context.md radius scale; the primary variant carries
 * the `accent-glow` halo.
 *
 * The glow is a real shadow rather than a translucent ring, because the spec describes
 * "une lueur subtile autour" — a ring would read as a border. iOS takes the shadow
 * colour from the token; Android only honours `elevation`, so it gets elevation plus
 * the same shadow props and degrades gracefully.
 */
import * as Haptics from 'expo-haptics';
import { useCallback } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { colors, ICON_SIZE } from '@/theme/tokens';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  isLoading?: boolean;
  disabled?: boolean;
  /** A `lucide-react-native` icon, already sized by the caller via ICON_SIZE. */
  icon?: React.ReactNode;
  fullWidth?: boolean;
  className?: string;
  testID?: string;
  /** Haptic feedback on press. On by default for primary, off for ghost. */
  haptic?: boolean;
}

const CONTAINER_CLASS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'bg-accent-primary border border-accent-primary',
  secondary: 'bg-glass-elevated border border-border-glass',
  ghost: 'bg-transparent border border-transparent',
  danger: 'bg-state-error border border-state-error',
};

const LABEL_CLASS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'text-text-primary',
  secondary: 'text-text-primary',
  ghost: 'text-text-muted',
  danger: 'text-text-primary',
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  isLoading = false,
  disabled = false,
  icon,
  fullWidth = true,
  className = '',
  testID,
  haptic,
}: ButtonProps): React.JSX.Element {
  const isInert = disabled || isLoading;
  const wantsHaptic = haptic ?? variant !== 'ghost';

  const handlePress = useCallback(() => {
    if (isInert) return;
    if (wantsHaptic) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    onPress();
  }, [isInert, onPress, wantsHaptic]);

  // The accent glow. Expressible only as a native shadow, so it reads its colour from
  // the token module rather than a hex literal.
  const glow =
    variant === 'primary' && !isInert
      ? {
          shadowColor: colors.accentPrimary,
          shadowOpacity: 0.45,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 0 },
          elevation: 8,
        }
      : undefined;

  return (
    <Pressable
      testID={testID}
      onPress={handlePress}
      disabled={isInert}
      accessibilityRole="button"
      accessibilityState={{ disabled: isInert, busy: isLoading }}
      accessibilityLabel={label}
      style={glow}
      className={`${fullWidth ? 'w-full' : 'self-start'} ${isInert ? 'opacity-50' : ''} ${className}`}
    >
      {({ pressed }) => (
        <View
          className={`h-14 flex-row items-center justify-center gap-2 rounded-xl px-6 ${CONTAINER_CLASS[variant]} ${pressed ? 'opacity-80' : ''}`}
        >
          {isLoading ? (
            <ActivityIndicator size={ICON_SIZE.md} color={colors.textPrimary} />
          ) : (
            icon
          )}
          <Text className={`font-display text-base ${LABEL_CLASS[variant]}`} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
