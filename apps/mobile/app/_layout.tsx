/**
 * Root layout.
 *
 * Holds the splash screen until three things are ready, because any one of them missing
 * produces a visibly broken first frame:
 *  - the fonts (`font-display` / `font-body` / `font-mono` resolve to nothing otherwise,
 *    and every label reflows once they land);
 *  - the auth bootstrap (so the router does not flash the login stack at a signed-in user);
 *  - the providers.
 */
import '../global.css';

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
} from '@expo-google-fonts/jetbrains-mono';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createQueryClient } from '@/api/query-client';
import { useAuthStore } from '@/store/auth.store';
import { colors } from '@/theme/tokens';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout(): React.JSX.Element | null {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
  });

  const phase = useAuthStore((state) => state.phase);
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const queryClient = useMemo(createQueryClient, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const isReady = (fontsLoaded || fontError !== null) && phase !== 'BOOTSTRAPPING';

  useEffect(() => {
    if (isReady) void SplashScreen.hideAsync();
  }, [isReady]);

  if (!isReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <BottomSheetModalProvider>
            <View className="flex-1 bg-bg-base">
              <StatusBar style="light" backgroundColor={colors.bgBase} />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.bgBase },
                  animation: 'slide_from_right',
                }}
              >
                <Stack.Screen name="index" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="transfer" />
                <Stack.Screen name="kyc" />
              </Stack>
            </View>
          </BottomSheetModalProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
