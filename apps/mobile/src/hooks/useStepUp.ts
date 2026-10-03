/**
 * Step-up authorization.
 *
 * Wraps `expo-local-authentication` with the fallback code-standards.md requires, and
 * produces the `StepUpAssertion` that `createTransferRequestSchema` demands.
 *
 * The assertion is bound to a server-issued nonce, not just to the device: a biometric
 * "yes" that is not tied to a challenge the server issued is replayable, and
 * `stepUpAssertionSchema` has a `nonce` field precisely so it is not.
 *
 * The biometric result is deliberately NOT treated as proof by itself — the server still
 * validates the nonce and, for the PIN path, the PIN. The local prompt is a user-intent
 * gate; the authority stays server-side.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useState } from 'react';
import type { StepUpAssertion } from '@corridor/shared';
import { authApi } from '@/api/endpoints';
import { ApiError, isApiError } from '@/api/errors';
import { messageForCode } from '@/i18n/errors.fr';
import { useAuthStore } from '@/store/auth.store';
import type { StepUpMethodHint } from '@/components/ui/StepUpSheet';

export interface BiometricCapability {
  readonly hasHardware: boolean;
  readonly isEnrolled: boolean;
  readonly hint: StepUpMethodHint;
}

export interface UseStepUpResult {
  capability: BiometricCapability;
  methodHint: StepUpMethodHint;
  isLoading: boolean;
  hasError: boolean;
  errorMessage: string | undefined;
  showPinFallback: boolean;
  requestPinFallback: () => void;
  /** Runs the biometric prompt and returns a signed assertion, or null on refusal. */
  authorizeWithBiometric: () => Promise<StepUpAssertion | null>;
  authorizeWithPin: (pin: string) => Promise<StepUpAssertion | null>;
  reset: () => void;
}

const UNKNOWN_CAPABILITY: BiometricCapability = {
  hasHardware: false,
  isEnrolled: false,
  hint: 'PIN',
};

export function useStepUp(): UseStepUpResult {
  const deviceId = useAuthStore((state) => state.deviceId);
  const biometricEnabled = useAuthStore((state) => state.biometricEnabled);

  const [capability, setCapability] = useState<BiometricCapability>(UNKNOWN_CAPABILITY);
  const [isLoading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [showPinFallback, setShowPinFallback] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [hasHardware, isEnrolled, types] = await Promise.all([
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
          LocalAuthentication.supportedAuthenticationTypesAsync(),
        ]);
        if (cancelled) return;
        const hint: StepUpMethodHint = !hasHardware || !isEnrolled
          ? 'PIN'
          : types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)
            ? 'FACE_ID'
            : 'FINGERPRINT';
        setCapability({ hasHardware, isEnrolled, hint });
        // A device with no usable biometrics goes straight to the PIN, rather than
        // offering a prompt that can only fail.
        if (!hasHardware || !isEnrolled || !biometricEnabled) setShowPinFallback(true);
      } catch {
        if (!cancelled) {
          setCapability(UNKNOWN_CAPABILITY);
          setShowPinFallback(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [biometricEnabled]);

  /** Fetches a fresh nonce. One nonce per authorization attempt, never reused. */
  const fetchNonce = useCallback(async (): Promise<string> => {
    const response = await authApi.stepUpNonce();
    return response.nonce;
  }, []);

  const authorizeWithBiometric = useCallback(async (): Promise<StepUpAssertion | null> => {
    if (deviceId === null) {
      setErrorMessage(messageForCode(undefined));
      return null;
    }
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const nonce = await fetchNonce();
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Autoriser le transfert',
        cancelLabel: 'Annuler',
        // Forces the biometric path: falling back to the device passcode would satisfy
        // the OS but not our own PIN policy, and the server expects method PIN with a
        // PIN when biometrics were not used.
        disableDeviceFallback: true,
      });
      if (!result.success) {
        setShowPinFallback(true);
        setErrorMessage('Validation biometrique non aboutie. Utilisez votre code PIN.');
        return null;
      }
      return { method: 'BIOMETRIC', nonce, deviceId };
    } catch (error: unknown) {
      setErrorMessage(resolveMessage(error));
      setShowPinFallback(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, [deviceId, fetchNonce]);

  const authorizeWithPin = useCallback(
    async (pin: string): Promise<StepUpAssertion | null> => {
      if (deviceId === null || !/^\d{4}$/.test(pin)) {
        setErrorMessage('Le code PIN comporte 4 chiffres.');
        return null;
      }
      setLoading(true);
      setErrorMessage(undefined);
      try {
        const nonce = await fetchNonce();
        return { method: 'PIN', nonce, deviceId, pin };
      } catch (error: unknown) {
        setErrorMessage(resolveMessage(error));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [deviceId, fetchNonce],
  );

  const reset = useCallback(() => {
    setErrorMessage(undefined);
    setLoading(false);
  }, []);

  const requestPinFallback = useCallback(() => {
    setErrorMessage(undefined);
    setShowPinFallback(true);
  }, []);

  return {
    capability,
    methodHint: capability.hint,
    isLoading,
    hasError: errorMessage !== undefined,
    errorMessage,
    showPinFallback,
    requestPinFallback,
    authorizeWithBiometric,
    authorizeWithPin,
    reset,
  };
}

function resolveMessage(error: unknown): string {
  if (isApiError(error)) return messageForCode(error.code);
  if (error instanceof ApiError) return messageForCode(error.code);
  return messageForCode(undefined);
}
