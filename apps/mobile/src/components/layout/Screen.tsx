/**
 * Screen chrome.
 *
 * The ui-context.md theme is "dégradés sombres profonds avec des touches subtiles de bleu
 * nuit et d'ambre, sur lesquels viennent flotter des cartouches translucides". The
 * gradient wash is what the glass surfaces blur: on a flat background a BlurView samples
 * uniform colour and the glassmorphism disappears. So every screen gets the same two
 * ambient glows behind its content.
 */
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export interface ScreenProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  /** Lets a screen own the bottom inset itself, e.g. a floating action bar. */
  edges?: readonly ('top' | 'bottom' | 'left' | 'right')[];
  className?: string;
  testID?: string;
}

export function Screen({
  children,
  title,
  subtitle,
  onBack,
  edges = ['top', 'bottom'],
  className = '',
  testID,
}: ScreenProps): React.JSX.Element {
  return (
    <View className="flex-1 bg-bg-base" testID={testID}>
      {/* Ambient wash. Gradients cannot be class names, so the stops come from tokens. */}
      <LinearGradient
        colors={[colors.accentGlow, 'transparent']}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 0.55 }}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 380 }}
        pointerEvents="none"
      />
      <LinearGradient
        colors={['transparent', colors.glassSurface]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 260 }}
        pointerEvents="none"
      />

      <SafeAreaView edges={edges} className={`flex-1 ${className}`}>
        {onBack !== undefined || title !== undefined ? (
          <View className="flex-row items-center gap-3 px-5 pb-3 pt-2">
            {onBack !== undefined ? (
              <Pressable
                onPress={onBack}
                accessibilityRole="button"
                accessibilityLabel="Retour"
                hitSlop={12}
                className="h-10 w-10 items-center justify-center rounded-full border border-border-glass bg-glass-surface"
              >
                <ChevronLeft
                  size={ICON_SIZE.lg}
                  strokeWidth={ICON_STROKE}
                  color={colors.textPrimary}
                />
              </Pressable>
            ) : null}
            {title !== undefined ? (
              <View className="flex-1">
                <Text className="font-display text-xl text-text-primary">{title}</Text>
                {subtitle !== undefined ? (
                  <Text className="mt-0.5 font-body text-sm text-text-muted">{subtitle}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
        {children}
      </SafeAreaView>
    </View>
  );
}
