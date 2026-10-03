import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export default function TransferLayout(): React.JSX.Element {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bgBase } }}
    >
      <Stack.Screen name="recap" />
      <Stack.Screen name="challenge-3ds" options={{ presentation: 'modal' }} />
      <Stack.Screen name="status" />
      <Stack.Screen name="receipt" />
    </Stack>
  );
}
