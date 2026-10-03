/**
 * Phone entry. The sender's identity is an E.164 number (architecture.md auth model),
 * validated by `phoneE164Schema` from `@corridor/shared` via `PhoneInput` in `SENDER` mode
 * — no local regex, and in particular not the legacy app's hardcoded `+223`.
 */
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { Send } from 'lucide-react-native';
import { authApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { Screen } from '@/components/layout';
import { Button, GlassSurface, PhoneInput, emptySenderPhone } from '@/components/ui';
import { messageForCode } from '@/i18n/errors.fr';
import { useAuthStore } from '@/store/auth.store';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export default function PhoneScreen(): React.JSX.Element {
  const deviceId = useAuthStore((state) => state.deviceId);
  const [phone, setPhone] = useState(emptySenderPhone);

  const mutation = useMutation({
    mutationFn: () => {
      if (deviceId === null) throw new Error('device id not initialised');
      return authApi.requestOtp({ phoneE164: phone.e164, deviceId });
    },
    onSuccess: (challenge) => {
      router.push({
        pathname: '/(auth)/otp',
        params: {
          challengeId: challenge.challengeId,
          phoneE164: phone.e164,
          resendAfterSeconds: String(challenge.resendAfterSeconds),
          codeLength: String(challenge.codeLength),
        },
      });
    },
  });

  const submit = useCallback(() => {
    if (phone.isValid) mutation.mutate();
  }, [mutation, phone.isValid]);

  const errorMessage = mutation.isError
    ? isApiError(mutation.error)
      ? messageForCode(mutation.error.code)
      : messageForCode(undefined)
    : undefined;

  return (
    <Screen testID="screen-phone">
      <View className="flex-1 justify-center px-5">
        <Text className="font-display text-3xl leading-9 text-text-primary">
          Envoyez de l&apos;argent{'\n'}en quelques secondes.
        </Text>
        <Text className="mt-3 font-body text-base text-text-muted">
          Vers la Cote d&apos;Ivoire et le Senegal, a la parite officielle de 655,957 FCFA pour
          1 euro.
        </Text>

        <GlassSurface radius="2xl" className="mt-8 p-4">
          <PhoneInput
            mode="SENDER"
            value={phone}
            onChange={setPhone}
            label="Votre numero de telephone"
            hasError={errorMessage !== undefined}
            errorMessage={errorMessage}
            autoFocus
            testID="input-sender-phone"
          />
          <Text className="mt-3 font-body text-xs leading-4 text-text-muted">
            Nous vous envoyons un code par SMS pour verifier votre numero.
          </Text>
        </GlassSurface>

        <View className="mt-6">
          <Button
            label="Recevoir mon code"
            onPress={submit}
            disabled={!phone.isValid || deviceId === null}
            isLoading={mutation.isPending}
            icon={
              <Send size={ICON_SIZE.md} strokeWidth={ICON_STROKE} color={colors.textPrimary} />
            }
            testID="button-request-otp"
          />
        </View>
      </View>
    </Screen>
  );
}
