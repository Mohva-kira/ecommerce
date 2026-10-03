import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export default function AuthLayout(): React.JSX.Element {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bgBase },
      }}
    >
      <Stack.Screen name="phone" />
      <Stack.Screen name="otp" />
      <Stack.Screen name="biometric" />
      <Stack.Screen name="pin" />
    </Stack>
  );
}
