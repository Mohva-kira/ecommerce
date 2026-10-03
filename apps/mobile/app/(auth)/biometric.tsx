/**
 * Biometric enrolment.
 *
 * Opt-in, and only offered when the device actually has enrolled biometrics — offering a
 * Face ID switch on a device with nothing enrolled produces a prompt that can only fail.
 * The PIN is mandatory regardless: it is the fallback code-standards.md requires, and a
 * biometric-only setup leaves a user locked out the day their sensor fails.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Fingerprint, ScanFace, ShieldCheck } from 'lucide-react-native';
import { Screen } from '@/components/layout';
import { Button, GlassSurface } from '@/components/ui';
import { useAuthStore } from '@/store/auth.store';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export default function BiometricScreen(): React.JSX.Element {
  const setBiometricEnabled = useAuthStore((state) => state.setBiometricEnabled);
  const [canEnrol, setCanEnrol] = useState<boolean | null>(null);
  const [isFaceId, setIsFaceId] = useState(false);
  const [isWorking, setWorking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [hasHardware, isEnrolled, types] = await Promise.all([
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
          LocalAuthentication.supportedAuthenticationTypesAsync(),
        ]);
        if (cancelled) return;
        setCanEnrol(hasHardware && isEnrolled);
        setIsFaceId(types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION));
      } catch {
        if (!cancelled) setCanEnrol(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable(): Promise<void> {
    setWorking(true);
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Activer la validation biometrique',
        cancelLabel: 'Plus tard',
        disableDeviceFallback: true,
      });
      await setBiometricEnabled(result.success);
    } finally {
      setWorking(false);
      router.push('/(auth)/pin');
    }
  }

  return (
    <Screen title="Securite" subtitle="Autorisez vos transferts en un geste">
      <View className="flex-1 px-5 pt-4">
        <GlassSurface radius="2xl" className="items-center p-6">
          {isFaceId ? (
            <ScanFace size={48} strokeWidth={ICON_STROKE} color={colors.accentPrimary} />
          ) : (
            <Fingerprint size={48} strokeWidth={ICON_STROKE} color={colors.accentPrimary} />
          )}
          <Text className="mt-4 text-center font-display text-lg text-text-primary">
            {isFaceId ? 'Activer Face ID' : "Activer l'empreinte digitale"}
          </Text>
          <Text className="mt-2 text-center font-body text-sm leading-5 text-text-muted">
            Chaque transfert est autorise localement sur votre appareil. Rien ne quitte votre
            telephone sans cette validation.
          </Text>
        </GlassSurface>

        <View className="mt-6 gap-3">
          <Button
            label={isFaceId ? 'Activer Face ID' : "Activer l'empreinte"}
            onPress={() => void enable()}
            disabled={canEnrol !== true}
            isLoading={isWorking}
            icon={
              <ShieldCheck
                size={ICON_SIZE.lg}
                strokeWidth={ICON_STROKE}
                color={colors.textPrimary}
              />
            }
            testID="button-enable-biometric"
          />
          <Button
            label="Continuer sans biometrie"
            onPress={() => router.push('/(auth)/pin')}
            variant="ghost"
          />
        </View>

        {canEnrol === false ? (
          <Text className="mt-4 font-body text-xs leading-4 text-text-muted">
            Aucune biometrie n&apos;est enregistree sur cet appareil. Votre code PIN servira a
            autoriser vos transferts.
          </Text>
        ) : null}
      </View>
    </Screen>
  );
}
