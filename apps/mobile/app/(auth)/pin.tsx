/**
 * PIN fallback setup. Four digits, per `setPinRequestSchema`.
 *
 * The confirmation field is not decoration: a mistyped PIN that is only discovered at the
 * next transfer locks the user out of the fallback path exactly when biometrics already
 * failed.
 */
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { authApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { Screen } from '@/components/layout';
import { Button, GlassSurface, Input } from '@/components/ui';
import { messageForCode } from '@/i18n/errors.fr';
import { useAuthStore } from '@/store/auth.store';

function digitsOnly(raw: string): string {
  return [...raw]
    .filter((char) => char >= '0' && char <= '9')
    .join('')
    .slice(0, 4);
}

export default function PinScreen(): React.JSX.Element {
  const setPinEnrolled = useAuthStore((state) => state.setPinEnrolled);
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const mismatch = useMemo(
    () => confirmation.length === 4 && confirmation !== pin,
    [confirmation, pin],
  );

  const mutation = useMutation({
    mutationFn: () => authApi.setPin({ pin }),
    onSuccess: async () => {
      await setPinEnrolled(true);
      router.replace('/(tabs)');
    },
  });

  const errorMessage = mutation.isError
    ? isApiError(mutation.error)
      ? messageForCode(mutation.error.code)
      : messageForCode(undefined)
    : undefined;

  return (
    <Screen title="Code de secours" subtitle="Utilise si la biometrie echoue">
      <View className="flex-1 px-5 pt-4">
        <GlassSurface radius="2xl" className="gap-4 p-4">
          <Input
            label="Choisissez un code a 4 chiffres"
            value={pin}
            onChangeText={(text) => setPin(digitsOnly(text))}
            keyboardType="number-pad"
            maxLength={4}
            secureTextEntry
            mono
            centered
            autoFocus
            testID="input-pin"
          />
          <Input
            label="Confirmez le code"
            value={confirmation}
            onChangeText={(text) => setConfirmation(digitsOnly(text))}
            keyboardType="number-pad"
            maxLength={4}
            secureTextEntry
            mono
            centered
            hasError={mismatch || errorMessage !== undefined}
            errorMessage={mismatch ? 'Les deux codes ne correspondent pas.' : errorMessage}
            testID="input-pin-confirm"
          />
        </GlassSurface>

        <Text className="mt-4 font-body text-xs leading-4 text-text-muted">
          Ce code autorise vos transferts. Ne le partagez avec personne, pas meme avec notre
          support.
        </Text>

        <View className="mt-6">
          <Button
            label="Enregistrer mon code"
            onPress={() => mutation.mutate()}
            disabled={pin.length !== 4 || confirmation !== pin}
            isLoading={mutation.isPending}
            testID="button-save-pin"
          />
        </View>
      </View>
    </Screen>
  );
}
