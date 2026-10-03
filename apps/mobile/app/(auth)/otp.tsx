/**
 * OTP challenge with a resend countdown.
 *
 * The code length and the resend delay come from `requestOtpResponseSchema` rather than
 * being hardcoded to 6 and 30: the server owns both, and `codeLength` exists in the DTO
 * precisely so the client does not guess.
 */
import { useMutation } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { authApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { tokenStore } from '@/api/token-store';
import { Screen } from '@/components/layout';
import { Button, GlassSurface, Input } from '@/components/ui';
import { messageForCode } from '@/i18n/errors.fr';
import { useAuthStore } from '@/store/auth.store';

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export default function OtpScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{
    challengeId?: string;
    phoneE164?: string;
    resendAfterSeconds?: string;
    codeLength?: string;
  }>();

  const deviceId = useAuthStore((state) => state.deviceId);
  const signIn = useAuthStore((state) => state.signIn);

  const codeLength = positiveInt(params.codeLength, 6);
  const resendAfter = positiveInt(params.resendAfterSeconds, 30);

  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState(params.challengeId ?? '');
  const [secondsLeft, setSecondsLeft] = useState(resendAfter);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => setSecondsLeft((value) => (value <= 1 ? 0 : value - 1)), 1_000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const verify = useMutation({
    mutationFn: () => {
      if (deviceId === null) throw new Error('device id not initialised');
      return authApi.verifyOtp({ challengeId, code, deviceId });
    },
    onSuccess: async (session) => {
      await tokenStore.setTokens(session.tokens);
      signIn({ isNewUser: session.isNewUser });
      // A new user has no step-up method yet; sending them straight to the conversational
      // screen would mean failing the first transfer on STEP_UP_REQUIRED.
      router.replace(session.isNewUser ? '/(auth)/biometric' : '/(tabs)');
    },
  });

  const resend = useMutation({
    mutationFn: () => {
      if (deviceId === null) throw new Error('device id not initialised');
      return authApi.requestOtp({ phoneE164: params.phoneE164 ?? '', deviceId });
    },
    onSuccess: (challenge) => {
      setChallengeId(challenge.challengeId);
      setSecondsLeft(challenge.resendAfterSeconds);
      setCode('');
    },
  });

  const handleChange = useCallback(
    (raw: string) => {
      setCode(
        [...raw]
          .filter((char) => char >= '0' && char <= '9')
          .join('')
          .slice(0, codeLength),
      );
    },
    [codeLength],
  );

  const errorMessage = verify.isError
    ? isApiError(verify.error)
      ? messageForCode(verify.error.code)
      : messageForCode(undefined)
    : undefined;

  return (
    <Screen title="Verification" subtitle={params.phoneE164} onBack={() => router.back()}>
      <View className="flex-1 px-5 pt-4">
        <GlassSurface radius="2xl" className="p-4">
          <Input
            label={`Code a ${String(codeLength)} chiffres`}
            value={code}
            onChangeText={handleChange}
            keyboardType="number-pad"
            maxLength={codeLength}
            autoFocus
            mono
            centered
            hasError={errorMessage !== undefined}
            errorMessage={errorMessage}
            onSubmitEditing={() => verify.mutate()}
            testID="input-otp"
          />
        </GlassSurface>

        <View className="mt-6">
          <Button
            label="Valider"
            onPress={() => verify.mutate()}
            disabled={code.length !== codeLength || challengeId === ''}
            isLoading={verify.isPending}
            testID="button-verify-otp"
          />
        </View>

        <View className="mt-5 items-center">
          {secondsLeft > 0 ? (
            <Text className="font-body text-sm text-text-muted">
              Nouveau code dans {String(secondsLeft)} s
            </Text>
          ) : (
            <Pressable
              onPress={() => resend.mutate()}
              accessibilityRole="button"
              disabled={resend.isPending}
            >
              <Text className="font-body-medium text-sm text-accent-primary">
                Renvoyer le code
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </Screen>
  );
}
