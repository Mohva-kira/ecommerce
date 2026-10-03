/**
 * The conversational agent's message bubble, and the sender's reply bubble.
 *
 * `rounded-2xl` per ui-context.md. The agent speaks on a glass surface aligned left;
 * the sender's own messages sit on the accent and align right, so the thread reads as a
 * dialogue rather than a log.
 *
 * `isTyping` renders three pulsing dots instead of text: during a quote resolution the
 * agent has something to say but not yet the numbers, and showing a shimmer where a
 * sentence will be is less jarring than an empty gap.
 */
import { memo, useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import type { ReactNode } from 'react';
import { GlassSurface } from './GlassSurface';

export type BubbleAuthor = 'AGENT' | 'USER';

export interface AgentBubbleProps {
  author: BubbleAuthor;
  /** The message text. Omitted when `isTyping` or when `children` carries a widget. */
  text?: string;
  /** A rich payload rendered inside the bubble (a summary card, a contact carousel). */
  children?: ReactNode;
  isTyping?: boolean;
  hasError?: boolean;
  testID?: string;
}

function TypingDots(): React.JSX.Element {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [pulse]);

  const dotStyle = useAnimatedStyle(() => ({ opacity: 0.3 + pulse.value * 0.7 }));

  return (
    <View className="flex-row items-center gap-1 px-4 py-3" accessibilityLabel="L'agent repond">
      {[0, 1, 2].map((index) => (
        <Animated.View key={index} style={dotStyle} className="h-2 w-2 rounded-full bg-text-muted" />
      ))}
    </View>
  );
}

function AgentBubbleComponent({
  author,
  text,
  children,
  isTyping = false,
  hasError = false,
  testID,
}: AgentBubbleProps): React.JSX.Element {
  const isAgent = author === 'AGENT';

  const body = isTyping ? (
    <TypingDots />
  ) : (
    <View className="px-4 py-3">
      {text !== undefined ? (
        <Text
          className={`font-body text-[15px] leading-5 ${
            hasError ? 'text-state-error' : 'text-text-primary'
          }`}
        >
          {text}
        </Text>
      ) : null}
      {children}
    </View>
  );

  return (
    <View
      testID={testID}
      className={`mb-3 max-w-[86%] ${isAgent ? 'self-start' : 'self-end'}`}
      accessibilityRole="text"
    >
      {isAgent ? (
        <GlassSurface radius="2xl" elevation="surface">
          {body}
        </GlassSurface>
      ) : (
        // The sender's own bubble is opaque accent: it is not a glass surface in the
        // spec's sense, and blurring it would make the orange muddy.
        <View className="overflow-hidden rounded-2xl border border-accent-primary bg-accent-primary">
          {body}
        </View>
      )}
    </View>
  );
}

export const AgentBubble = memo(AgentBubbleComponent);
