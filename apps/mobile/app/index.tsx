/**
 * The router's entry gate. The auth bootstrap has already run in the root layout, so this
 * is a pure redirect with no loading state of its own.
 */
import { Redirect } from 'expo-router';
import { useAuthStore } from '@/store/auth.store';

export default function Entry(): React.JSX.Element {
  const phase = useAuthStore((state) => state.phase);
  return phase === 'SIGNED_IN' ? <Redirect href="/(tabs)" /> : <Redirect href="/(auth)/phone" />;
}
