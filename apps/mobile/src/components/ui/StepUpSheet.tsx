/**
 * Step-up authorization sheet (ui-context.md "Step-up Bottom Sheet").
 *
 * `@gorhom/bottom-sheet`, `rounded-3xl`, with a heavily blurred backdrop. Every
 * financial mutation needs a step-up assertion (architecture.md auth model), and this
 * is the only place the user produces one.
 *
 * The PIN fallback is not an alternative the user picks freely: it appears when the
 * device has no biometric hardware, nothing enrolled, or the biometric prompt failed.
 * code-standards.md requires the hardware call to be wrapped with a planned fallback,
 * and `useStepUp` owns that decision — this component only renders the state it is in.
 */
import BottomSheet, { BottomSheetBackdrop, BottomSheetView } from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { BlurView } from 'expo-blur';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, interpolate } from 'react-native-reanimated';
import { Fingerprint, ScanFace, ShieldCheck } from 'lucide-react-native';
import { blur, colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { Button } from './Button';
import { Input } from './Input';

export type StepUpMethodHint = 'FACE_ID' | 'FINGERPRINT' | 'PIN';

export interface StepUpSheetProps {
  isOpen: boolean;
  /** What the user is authorizing, e.g. "Envoyer 50,00 € a Awa Diallo". */
  title: string;
  subtitle?: string;
  /** Which prompt to show first, decided by `useStepUp` from the device's hardware. */
  methodHint: StepUpMethodHint;
  isLoading?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  /** True once biometrics failed or are unavailable: show the 4-digit PIN field. */
  showPinFallback: boolean;
  onBiometric: () => void;
  onPin: (pin: string) => void;
  onRequestPinFallback: () => void;
  onDismiss: () => void;
  testID?: string;
}

/** A backdrop that blurs rather than merely dims, per the spec. */
function GlassBackdrop(props: BottomSheetBackdropProps): React.JSX.Element {
  const { animatedIndex, style } = props;
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(animatedIndex.value, [-1, 0], [0, 1], 'clamp'),
  }));

  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={0.6}
      pressBehavior="none"
    >
      <Animated.View style={[style, animatedStyle]} pointerEvents="none">
        <BlurView intensity={blur.backdropIntensity} tint="dark" style={{ flex: 1 }} />
      </Animated.View>
    </BottomSheetBackdrop>
  );
}

function MethodIcon({ hint }: { hint: StepUpMethodHint }): React.JSX.Element {
  const props = { size: 48, strokeWidth: ICON_STROKE, color: colors.accentPrimary };
  switch (hint) {
    case 'FACE_ID':
      return <ScanFace {...props} />;
    case 'FINGERPRINT':
      return <Fingerprint {...props} />;
    case 'PIN':
      return <ShieldCheck {...props} />;
  }
}

export function StepUpSheet({
  isOpen,
  title,
  subtitle,
  methodHint,
  isLoading = false,
  hasError = false,
  errorMessage,
  showPinFallback,
  onBiometric,
  onPin,
  onRequestPinFallback,
  onDismiss,
  testID,
}: StepUpSheetProps): React.JSX.Element | null {
  const sheetRef = useRef<BottomSheet>(null);
  const [pin, setPin] = useState('');
  const snapPoints = useMemo(() => ['58%'], []);

  useEffect(() => {
    if (isOpen) {
      sheetRef.current?.expand();
    } else {
      sheetRef.current?.close();
      setPin('');
    }
  }, [isOpen]);

  const handleSubmitPin = useCallback(() => {
    if (pin.length === 4) onPin(pin);
  }, [onPin, pin]);

  if (!isOpen) return null;

  return (
    <BottomSheet
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      enablePanDownToClose
      onClose={onDismiss}
      backdropComponent={GlassBackdrop}
      // The sheet container itself is the glass surface: rounded-3xl per the spec.
      backgroundStyle={{
        backgroundColor: colors.glassElevated,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
      }}
      handleIndicatorStyle={{ backgroundColor: colors.borderHighlight }}
      style={{ overflow: 'hidden' }}
    >
      <BottomSheetView testID={testID}>
        <View className="rounded-t-3xl bg-bg-base px-6 pb-10 pt-4">
          <View className="items-center">
            <MethodIcon hint={showPinFallback ? 'PIN' : methodHint} />
            <Text className="mt-4 text-center font-display text-lg text-text-primary">{title}</Text>
            {subtitle !== undefined ? (
              <Text className="mt-2 text-center font-body text-sm text-text-muted">{subtitle}</Text>
            ) : null}
          </View>

          {hasError ? (
            <Text className="mt-4 text-center font-body text-sm text-state-error">
              {errorMessage ?? 'Autorisation refusee.'}
            </Text>
          ) : null}

          <View className="mt-6 gap-3">
            {showPinFallback ? (
              <>
                <Input
                  label="Code PIN a 4 chiffres"
                  value={pin}
                  onChangeText={(text) =>
                    setPin([...text].filter((c) => c >= '0' && c <= '9').join('').slice(0, 4))
                  }
                  keyboardType="number-pad"
                  maxLength={4}
                  secureTextEntry
                  mono
                  centered
                  autoFocus
                  onSubmitEditing={handleSubmitPin}
                  hasError={hasError}
                />
                <Button
                  label="Autoriser"
                  onPress={handleSubmitPin}
                  isLoading={isLoading}
                  disabled={pin.length !== 4}
                  icon={
                    <ShieldCheck
                      size={ICON_SIZE.lg}
                      strokeWidth={ICON_STROKE}
                      color={colors.textPrimary}
                    />
                  }
                />
              </>
            ) : (
              <>
                <Button
                  label={methodHint === 'FACE_ID' ? 'Valider avec Face ID' : 'Valider par empreinte'}
                  onPress={onBiometric}
                  isLoading={isLoading}
                />
                <Button
                  label="Utiliser mon code PIN"
                  onPress={onRequestPinFallback}
                  variant="ghost"
                />
              </>
            )}
            <Button label="Annuler" onPress={onDismiss} variant="ghost" />
          </View>
        </View>
      </BottomSheetView>
    </BottomSheet>
  );
}
