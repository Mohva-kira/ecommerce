/**
 * Session state. Zustand, because this is genuine client state: whether a session
 * exists, which device id we are bound to, and whether the bootstrap has finished.
 * The *user profile* is server state and lives in TanStack Query (`queryKeys.profile`).
 */
import { create } from 'zustand';
import { authApi } from '@/api/endpoints';
import { setDeviceIdProvider, refreshAccessToken } from '@/api/http-client';
import { tokenStore } from '@/api/token-store';
import { clearCache } from '@/lib/offline-cache';
import { SECURE_KEY, getOrCreateDeviceId, secureStorage } from '@/lib/secure-storage';
import { uuidV7 } from '@/lib/uuidv7';

export type AuthPhase = 'BOOTSTRAPPING' | 'SIGNED_OUT' | 'SIGNED_IN';

interface AuthState {
  phase: AuthPhase;
  deviceId: string | null;
  /** Whether the user enabled biometric step-up on this device. */
  biometricEnabled: boolean;
  /** Whether a fallback PIN is registered server-side. */
  pinEnrolled: boolean;

  bootstrap: () => Promise<void>;
  signIn: (args: { isNewUser: boolean }) => void;
  signOut: () => Promise<void>;
  setBiometricEnabled: (enabled: boolean) => Promise<void>;
  setPinEnrolled: (enrolled: boolean) => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  phase: 'BOOTSTRAPPING',
  deviceId: null,
  biometricEnabled: false,
  pinEnrolled: false,

  /**
   * Startup: mint or read the device id, install it into the HTTP layer so the refresh
   * call can bind to it, then try to exchange the stored refresh token for an access
   * token. A failure here is a normal signed-out state, not an error.
   */
  async bootstrap() {
    const deviceId = await getOrCreateDeviceId(() => uuidV7());
    setDeviceIdProvider(async () => deviceId);

    const [biometricFlag, pinFlag] = await Promise.all([
      secureStorage.get(SECURE_KEY.BIOMETRIC_ENABLED),
      secureStorage.get(SECURE_KEY.PIN_ENROLLED),
    ]);

    const restored = await refreshAccessToken();
    set({
      deviceId,
      biometricEnabled: biometricFlag === 'true',
      pinEnrolled: pinFlag === 'true',
      phase: restored ? 'SIGNED_IN' : 'SIGNED_OUT',
    });
  },

  signIn() {
    set({ phase: 'SIGNED_IN' });
  },

  async signOut() {
    // Best effort server-side revocation; a network failure must still clear locally,
    // otherwise a user cannot sign out of a lost device's session offline.
    try {
      await authApi.logout();
    } catch {
      // intentionally ignored
    }
    await tokenStore.clear();
    clearCache();
    set({ phase: 'SIGNED_OUT' });
  },

  async setBiometricEnabled(enabled) {
    await secureStorage.set(SECURE_KEY.BIOMETRIC_ENABLED, enabled ? 'true' : 'false');
    set({ biometricEnabled: enabled });
  },

  async setPinEnrolled(enrolled) {
    await secureStorage.set(SECURE_KEY.PIN_ENROLLED, enrolled ? 'true' : 'false');
    set({ pinEnrolled: enrolled });
  },
}));

/**
 * Keeps the store in step with the HTTP layer: a refresh that failed with a revoked
 * token clears the session from inside `request()`, and the router must react.
 */
tokenStore.subscribe((hasSession) => {
  const { phase } = useAuthStore.getState();
  if (!hasSession && phase === 'SIGNED_IN') {
    useAuthStore.setState({ phase: 'SIGNED_OUT' });
  }
});
