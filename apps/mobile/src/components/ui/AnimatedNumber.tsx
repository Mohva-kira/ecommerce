/**
 * Animated numeric readout, used for the live EUR -> FCFA conversion.
 *
 * The animation interpolates a **display-only** `number`, never the amount itself: the
 * authoritative value stays a BigInt in the caller and is re-formatted through
 * `@corridor/shared` on every frame the value settles. Interpolating the money would be
 * exactly the float arithmetic code-standards.md forbids, so the component takes the
 * target as a BigInt and a formatter, animates a plain counter towards it, and
 * formats the counter's integer value.
 *
 * XOF has no subunit, so the counter is always a whole number of francs; EUR amounts
 * are passed in cents and formatted by the caller's formatter. `Number()` is safe here
 * because the display cap of a transfer is six figures, far below 2^53 — and if it ever
 * were not, the formatter still receives a BigInt rebuilt from the rounded counter.
 */
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export interface AnimatedNumberProps {
  /** Target value in minor units. */
  value: bigint;
  /** Renders a minor-unit BigInt. Pass `formatXof` or `formatEurCents`. */
  format: (value: bigint) => string;
  durationMs?: number;
  className?: string;
  testID?: string;
}

export function AnimatedNumber({
  value,
  format,
  durationMs = 420,
  className = 'font-display text-3xl text-text-primary',
  testID,
}: AnimatedNumberProps): React.JSX.Element {
  const target = Number(value);
  const animated = useSharedValue(target);
  const [displayed, setDisplayed] = useState<bigint>(value);

  useEffect(() => {
    animated.value = withTiming(Number(value), {
      duration: durationMs,
      easing: Easing.out(Easing.cubic),
    });
    return () => cancelAnimation(animated);
  }, [animated, durationMs, value]);

  useAnimatedReaction(
    () => Math.round(animated.value),
    (current, previous) => {
      if (current !== previous) {
        runOnJS(setDisplayed)(BigInt(current));
      }
    },
    [],
  );

  return (
    <Text testID={testID} className={className} accessibilityLabel={format(value)}>
      {format(displayed)}
    </Text>
  );
}
