/**
 * Secure storage, wrapped.
 *
 * code-standards.md requires hardware-backed storage calls to sit behind an
 * abstraction with a planned fallback. Two reasons here, not one:
 *
 *  - `expo-secure-store` is unavailable on web and can fail on an Android device
 *    whose keystore is in a bad state. A refresh token we cannot persist must
 *    degrade to "session only, re-authenticate on next launch", never to a crash.
 *  - Keeping the keys in one place means a logout can provably clear all of them;
 *    a stray `SecureStore.setItemAsync` elsewhere is how a refresh token survives a
 *    sign-out.
 *
 * The in-memory fallback is deliberately NOT persisted anywhere: a device that
 * cannot encrypt a refresh token does not get an unencrypted one on disk.
 */
import * as SecureStore from 'expo-secure-store';

export const SECURE_KEY = {
  REFRESH_TOKEN: 'corridor.refreshToken',
  DEVICE_ID: 'corridor.deviceId',
  /** Whether the user opted into biometric step-up on this device. */
  BIOMETRIC_ENABLED: 'corridor.stepUp.biometricEnabled',
  /** Whether a fallback PIN has been registered server-side. */
  PIN_ENROLLED: 'corridor.stepUp.pinEnrolled',
} as const;
export type SecureKey = (typeof SECURE_KEY)[keyof typeof SECURE_KEY];

export interface SecureStorage {
  get(key: SecureKey): Promise<string | null>;
  set(key: SecureKey, value: string): Promise<void>;
  remove(key: SecureKey): Promise<void>;
  /** Clears every key this module owns. Used on sign-out. */
  clear(): Promise<void>;
  /** False when the hardware-backed store is unavailable and we are in fallback. */
  isHardwareBacked(): boolean;
}

const memoryFallback = new Map<string, string>();
let hardwareBacked = true;

async function probe(): Promise<boolean> {
  if (!hardwareBacked) return false;
  try {
    hardwareBacked = await SecureStore.isAvailableAsync();
  } catch {
    hardwareBacked = false;
  }
  return hardwareBacked;
}

export const secureStorage: SecureStorage = {
  async get(key) {
    if (await probe()) {
      try {
        return await SecureStore.getItemAsync(key);
      } catch {
        hardwareBacked = false;
      }
    }
    return memoryFallback.get(key) ?? null;
  },

  async set(key, value) {
    if (await probe()) {
      try {
        await SecureStore.setItemAsync(key, value);
        return;
      } catch {
        hardwareBacked = false;
      }
    }
    memoryFallback.set(key, value);
  },

  async remove(key) {
    memoryFallback.delete(key);
    if (await probe()) {
      try {
        await SecureStore.deleteItemAsync(key);
      } catch {
        hardwareBacked = false;
      }
    }
  },

  async clear() {
    for (const key of Object.values(SECURE_KEY)) {
      await this.remove(key);
    }
  },

  isHardwareBacked() {
    return hardwareBacked;
  },
};

/**
 * Stable per-install device id, minted once and bound to the refresh token by the
 * server (`deviceId` in `requestOtpRequestSchema`). A UUIDv7 so support can tell
 * when an install first appeared.
 */
export async function getOrCreateDeviceId(mint: () => string): Promise<string> {
  const existing = await secureStorage.get(SECURE_KEY.DEVICE_ID);
  if (existing !== null && existing.length >= 8) return existing;
  const minted = mint();
  await secureStorage.set(SECURE_KEY.DEVICE_ID, minted);
  return minted;
}
