/**
 * Session tokens.
 *
 * The access token is held in memory only: it is short-lived and writing it to disk
 * buys nothing but exposure. The refresh token goes to `expo-secure-store`
 * (architecture.md storage model). Subscribers let the auth store react to a session
 * being established or cleared from inside the HTTP layer (e.g. a refresh that failed
 * with TOKEN_REVOKED) without the HTTP layer importing the store and creating a cycle.
 */
import type { AuthTokens } from '@corridor/shared';
import { SECURE_KEY, secureStorage } from '@/lib/secure-storage';

type Listener = (hasSession: boolean) => void;

let accessToken: string | null = null;
let accessTokenExpiresAt: number | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener(accessToken !== null);
}

export const tokenStore = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },

  getAccessToken(): string | null {
    return accessToken;
  },

  /** True when the access token is absent or within 30s of expiry. */
  isAccessTokenStale(nowMs: number = Date.now()): boolean {
    if (accessToken === null || accessTokenExpiresAt === null) return true;
    return accessTokenExpiresAt - nowMs <= 30_000;
  },

  async setTokens(tokens: AuthTokens): Promise<void> {
    accessToken = tokens.accessToken;
    accessTokenExpiresAt = Date.parse(tokens.accessTokenExpiresAt);
    await secureStorage.set(SECURE_KEY.REFRESH_TOKEN, tokens.refreshToken);
    emit();
  },

  async getRefreshToken(): Promise<string | null> {
    return secureStorage.get(SECURE_KEY.REFRESH_TOKEN);
  },

  async clear(): Promise<void> {
    accessToken = null;
    accessTokenExpiresAt = null;
    await secureStorage.remove(SECURE_KEY.REFRESH_TOKEN);
    emit();
  },

  /** Test seam: drops in-memory state without touching secure storage. */
  resetForTests(): void {
    accessToken = null;
    accessTokenExpiresAt = null;
    listeners.clear();
  },
};
