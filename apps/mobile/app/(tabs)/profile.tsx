/**
 * Profile: identity, the remaining-allowance gauge, step-up preferences, sign-out.
 */
import { router } from 'expo-router';
import { Switch, Text, View } from 'react-native';
import { LogOut } from 'lucide-react-native';
import { Screen } from '@/components/layout';
import { Button, GlassSurface, ShimmerSkeleton } from '@/components/ui';
import { AllowanceGaugeCard } from '@/components/transfer/AllowanceGaugeCard';
import { useKycTier } from '@/hooks/useKycTier';
import { useProfile } from '@/hooks/useProfile';
import { useAuthStore } from '@/store/auth.store';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export default function ProfileScreen(): React.JSX.Element {
  const { profile, allowance, isLoading, hasError, errorMessage } = useProfile();
  const kyc = useKycTier();
  const biometricEnabled = useAuthStore((state) => state.biometricEnabled);
  const setBiometricEnabled = useAuthStore((state) => state.setBiometricEnabled);
  const signOut = useAuthStore((state) => state.signOut);

  const fullName =
    profile === undefined
      ? ''
      : [profile.firstName, profile.lastName].filter((part) => part !== null).join(' ');

  return (
    <Screen title="Profil" edges={['top']} testID="screen-profile">
      <View className="gap-4 px-5 pt-2">
        <GlassSurface radius="2xl" className="p-4">
          {isLoading ? (
            <ShimmerSkeleton height={56} radius="2xl" />
          ) : hasError ? (
            <Text className="font-body text-sm text-state-error">{errorMessage}</Text>
          ) : (
            <>
              <Text className="font-display text-lg text-text-primary">
                {fullName === '' ? 'Votre compte' : fullName}
              </Text>
              <Text className="mt-1 font-mono text-sm text-text-muted">
                {profile?.phoneE164 ?? ''}
              </Text>
            </>
          )}
        </GlassSurface>

        <AllowanceGaugeCard
          allowance={allowance}
          tier={profile?.kycTier}
          isLoading={isLoading}
          hasError={hasError}
          errorMessage={errorMessage}
          {...(kyc.canRequestTier2
            ? { onUpgrade: () => router.push('/kyc/document-type') }
            : {})}
          testID="allowance-gauge"
        />

        <GlassSurface radius="2xl" className="p-4">
          <View className="flex-row items-center justify-between">
            <View className="flex-1 pr-4">
              <Text className="font-body-medium text-sm text-text-primary">
                Validation biometrique
              </Text>
              <Text className="mt-1 font-body text-xs leading-4 text-text-muted">
                Autorisez vos transferts par Face ID ou empreinte. Votre code PIN reste
                disponible en secours.
              </Text>
            </View>
            <Switch
              value={biometricEnabled}
              onValueChange={(value) => void setBiometricEnabled(value)}
              trackColor={{ false: colors.glassSurface, true: colors.accentGlow }}
              thumbColor={biometricEnabled ? colors.accentPrimary : colors.textMuted}
              accessibilityLabel="Activer la validation biometrique"
            />
          </View>
        </GlassSurface>

        <Button
          label="Se deconnecter"
          onPress={() => void signOut()}
          variant="secondary"
          icon={<LogOut size={ICON_SIZE.md} strokeWidth={ICON_STROKE} color={colors.textPrimary} />}
          testID="button-sign-out"
        />
      </View>
    </Screen>
  );
}
