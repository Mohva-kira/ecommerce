/**
 * Quick-pick amount pill. `rounded-full` per ui-context.md, with `expo-haptics`
 * feedback on press as the spec requires of the quick-action components.
 *
 * The amount is a BigInt in EUR cents and is formatted through `@corridor/shared`, so a
 * pill can never render a float.
 */
import * as Haptics from 'expo-haptics';
import { memo, useCallback } from 'react';
import { Pressable, Text } from 'react-native';
import { formatEurCents } from '@/lib/money';

export interface AmountPillProps {
  /** EUR cents. */
  amountEurCents: bigint;
  onPress: (amountEurCents: bigint) => void;
  isSelected?: boolean;
  disabled?: boolean;
  testID?: string;
}

function AmountPillComponent({
  amountEurCents,
  onPress,
  isSelected = false,
  disabled = false,
  testID,
}: AmountPillProps): React.JSX.Element {
  const handlePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress(amountEurCents);
  }, [amountEurCents, onPress]);

  const label = formatEurCents(amountEurCents);

  return (
    <Pressable
      testID={testID}
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected, disabled }}
      accessibilityLabel={label}
      className={disabled ? 'opacity-40' : ''}
    >
      {({ pressed }) => (
        <Text
          className={`rounded-full border px-5 py-3 font-display text-sm ${
            isSelected
              ? 'border-accent-primary bg-accent-glow text-text-primary'
              : 'border-border-glass bg-glass-surface text-text-primary'
          } ${pressed ? 'opacity-75' : ''}`}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * Memoised: the pill row re-renders on every keystroke of the free-entry field, and
 * ui-context.md's 60 FPS requirement during the glass animations does not survive
 * re-rendering five pills per character.
 */
export const AmountPill = memo(AmountPillComponent);
