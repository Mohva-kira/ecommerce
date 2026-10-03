import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The 15-minute idle timeout mandated by architecture.md ("expiration sur
 * inactivite de 15 minutes").
 *
 * Two things make this correct rather than decorative:
 *
 *  - it watches REAL user activity, not the passage of time. A background poll,
 *    a websocket frame or a React re-render must not keep a session alive on an
 *    unattended screen showing a customer's identity document;
 *  - it checks a timestamp on a short interval instead of trusting a single long
 *    `setTimeout`. A laptop that sleeps for an hour suspends timers; on wake, a
 *    timestamp comparison logs out immediately, whereas a pending timeout would
 *    happily resume its remaining 40 seconds.
 *
 * Activity events are coalesced through a timestamp write (no state update per
 * mousemove), so an active operator costs nothing.
 */

export const IDLE_TIMEOUT_MS = 15 * 60 * 1_000;
/** Show the warning banner during the last minute. */
export const IDLE_WARNING_MS = 60 * 1_000;
const TICK_MS = 5_000;

/** Real user activity. Deliberately no `scroll` on window from programmatic sources. */
const ACTIVITY_EVENTS = [
  'mousedown',
  'mousemove',
  'keydown',
  'wheel',
  'touchstart',
  'pointerdown',
] as const;

export interface IdleTimeoutOptions {
  /** Off when nobody is signed in. */
  readonly enabled: boolean;
  readonly onIdle: () => void;
  readonly timeoutMs?: number;
  readonly warningMs?: number;
  /** Injected in tests. */
  readonly now?: () => number;
}

export interface IdleTimeoutState {
  readonly msUntilIdle: number;
  readonly isWarning: boolean;
  readonly reset: () => void;
}

export function useIdleTimeout(options: IdleTimeoutOptions): IdleTimeoutState {
  const timeoutMs = options.timeoutMs ?? IDLE_TIMEOUT_MS;
  const warningMs = options.warningMs ?? IDLE_WARNING_MS;
  const now = options.now ?? Date.now;

  const lastActivityRef = useRef<number>(now());
  const firedRef = useRef<boolean>(false);
  const [msUntilIdle, setMsUntilIdle] = useState<number>(timeoutMs);

  // `onIdle` through a ref: a caller passing an inline closure must not restart
  // the timer on every render, which would make the timeout unreachable.
  const onIdleRef = useRef(options.onIdle);
  useEffect(() => {
    onIdleRef.current = options.onIdle;
  }, [options.onIdle]);

  const reset = useCallback(() => {
    lastActivityRef.current = now();
    firedRef.current = false;
    setMsUntilIdle(timeoutMs);
  }, [now, timeoutMs]);

  useEffect(() => {
    if (!options.enabled) return;

    reset();

    const markActivity = (): void => {
      // Once idle has fired, activity must not silently revive the session: the
      // user has been logged out and has to re-authenticate.
      if (firedRef.current) return;
      lastActivityRef.current = now();
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, markActivity, { passive: true });
    }
    // Coming back to the tab is activity; leaving it is not.
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') markActivity();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const interval = window.setInterval(() => {
      const elapsed = now() - lastActivityRef.current;
      const remaining = Math.max(0, timeoutMs - elapsed);
      setMsUntilIdle(remaining);
      if (remaining === 0 && !firedRef.current) {
        firedRef.current = true;
        onIdleRef.current();
      }
    }, TICK_MS);

    return () => {
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, markActivity);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [options.enabled, now, reset, timeoutMs]);

  return { msUntilIdle, isWarning: msUntilIdle > 0 && msUntilIdle <= warningMs, reset };
}
