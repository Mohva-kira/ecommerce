import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AdminRole } from '@corridor/shared';
import { apiClient, type SessionBridge } from '@/api/client';
import { authApi } from '@/api/endpoints';
import type { AdminLoginRequest, AdminProfile } from '@/api/types/admin-api.types';
import { useIdleTimeout } from './use-idle-timeout';

/**
 * The admin session.
 *
 * The access token lives in memory only, in a ref, and never in `localStorage` or
 * a readable cookie: an XSS that can read a token can replay it from anywhere,
 * while an in-memory token dies with the tab. The refresh token is the server's
 * httpOnly / Secure / SameSite=Strict cookie — this file never sees it, by
 * design, which is what makes "the client never reads or stores it" a property of
 * the code rather than a convention.
 *
 * On mount the provider attempts one silent refresh: if the cookie is still
 * valid, the operator does not retype a TOTP code after a page reload.
 */

export type LogoutReason = 'USER' | 'IDLE' | 'SESSION_LOST';

export type AuthState =
  | { readonly status: 'loading' }
  | { readonly status: 'anonymous'; readonly reason: LogoutReason | null }
  | { readonly status: 'authenticated'; readonly admin: AdminProfile };

export interface AuthContextValue {
  readonly state: AuthState;
  readonly roles: readonly AdminRole[];
  readonly isAuthenticated: boolean;
  readonly msUntilIdle: number;
  readonly isIdleWarning: boolean;
  login(credentials: AdminLoginRequest): Promise<void>;
  logout(reason?: LogoutReason): Promise<void>;
  /** Extends the session after the idle warning. Real activity does this already. */
  keepAlive(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const accessTokenRef = useRef<string | null>(null);
  const expiresAtRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearSession = useCallback((reason: LogoutReason): void => {
    accessTokenRef.current = null;
    expiresAtRef.current = null;
    if (mountedRef.current) setState({ status: 'anonymous', reason });
  }, []);

  // The bridge the API client uses to read the token and to hand back a rotated
  // one after its single-flight refresh.
  useEffect(() => {
    const bridge: SessionBridge = {
      getAccessToken: () => accessTokenRef.current,
      setSession: (token, expiresAt) => {
        accessTokenRef.current = token;
        expiresAtRef.current = expiresAt;
      },
      onAuthLost: () => {
        clearSession('SESSION_LOST');
      },
    };
    apiClient.attachSession(bridge);
  }, [clearSession]);

  // One silent refresh on mount. A failure is the normal "not signed in" case and
  // must not surface as an error.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const session = await authApi.refresh();
        if (cancelled) return;
        accessTokenRef.current = session.accessToken;
        expiresAtRef.current = session.accessTokenExpiresAt;
        setState({ status: 'authenticated', admin: session.admin });
      } catch {
        if (!cancelled) setState({ status: 'anonymous', reason: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = useCallback(
    async (reason: LogoutReason = 'USER'): Promise<void> => {
      try {
        // Revokes the AdminSession row server-side and clears the cookie. A
        // network failure must still log the operator out locally: leaving a
        // compliance screen open because a request failed is the worse outcome.
        await authApi.logout();
      } catch {
        // Intentionally ignored — see above.
      } finally {
        clearSession(reason);
      }
    },
    [clearSession],
  );

  const idle = useIdleTimeout({
    enabled: state.status === 'authenticated',
    onIdle: useCallback(() => {
      void logout('IDLE');
    }, [logout]),
  });

  const login = useCallback(async (credentials: AdminLoginRequest): Promise<void> => {
    // Email + password + TOTP in one call: the server never issues a session from
    // the first two alone, so there is no intermediate half-authenticated state
    // for the client to hold.
    const session = await authApi.login(credentials);
    accessTokenRef.current = session.accessToken;
    expiresAtRef.current = session.accessTokenExpiresAt;
    setState({ status: 'authenticated', admin: session.admin });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      roles: state.status === 'authenticated' ? state.admin.roles : [],
      isAuthenticated: state.status === 'authenticated',
      msUntilIdle: idle.msUntilIdle,
      isIdleWarning: idle.isWarning,
      login,
      logout,
      keepAlive: idle.reset,
    }),
    [state, idle.msUntilIdle, idle.isWarning, idle.reset, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth doit etre utilise a l’interieur de <AuthProvider>.');
  }
  return context;
}
