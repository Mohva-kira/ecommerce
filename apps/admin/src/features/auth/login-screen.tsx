import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Landmark } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ERROR_CODE } from '@corridor/shared';
import { ApiClientError } from '@/api/client';
import { useAuth, type LogoutReason } from '@/auth/auth-context';
import { Button, Field, Input } from '@/components/ui/primitives';

/**
 * Administrator sign-in: email + password + TOTP, in a single submission.
 *
 * TOTP is mandatory (architecture.md, "Authentification Administrateur"), and it
 * is asked for on the same form rather than on a second screen. A two-step flow
 * needs an intermediate "password accepted, awaiting TOTP" token, which is a
 * credential in its own right and one more thing that can be replayed. One
 * request, one decision, no half-authenticated state.
 *
 * The response carries only an access token. The refresh token is the server's
 * httpOnly / Secure / SameSite=Strict cookie, which this screen never sees.
 */

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Adresse email requise.').email('Adresse email invalide.'),
  password: z.string().min(1, 'Mot de passe requis.'),
  totpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Code TOTP a 6 chiffres requis.'),
});

type LoginValues = z.infer<typeof loginSchema>;

const REASON_MESSAGE: Readonly<Record<LogoutReason, string>> = {
  USER: 'Vous avez ete deconnecte.',
  IDLE: 'Session fermee apres 15 minutes d’inactivite. Reconnectez-vous.',
  SESSION_LOST: 'Session expiree ou revoquee. Reconnectez-vous.',
};

export function LoginScreen({ reason = null }: { readonly reason?: LogoutReason | null }): ReactNode {
  const { login } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', totpCode: '' },
  });

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    setIsPending(true);
    try {
      await login(values);
    } catch (cause) {
      // The error code drives the message, never the HTTP status or a string
      // match: @corridor/shared's ERROR_CODE registry is the contract.
      if (cause instanceof ApiClientError) {
        if (cause.code === ERROR_CODE.TOTP_INVALID || cause.code === ERROR_CODE.TOTP_REQUIRED) {
          setError('totpCode', { message: 'Code TOTP invalide ou expire.' });
        } else if (cause.code === ERROR_CODE.RATE_LIMITED) {
          setFormError('Trop de tentatives. Patientez avant de reessayer.');
        } else if (cause.code === ERROR_CODE.UNAUTHENTICATED) {
          // Deliberately does not say which of the three factors was wrong.
          setFormError('Identifiants invalides.');
        } else {
          setFormError(cause.message);
        }
      } else {
        setFormError('Echec de la connexion.');
      }
    } finally {
      setIsPending(false);
    }
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-admin-bg p-6">
      <div className="w-full max-w-sm rounded-md border border-admin-border bg-admin-surface p-6">
        <div className="mb-4 flex items-center gap-2">
          <Landmark className="h-5 w-5 text-accent-primary" aria-hidden="true" />
          <h1 className="text-base font-semibold text-admin-text">Corridor Back-Office</h1>
        </div>

        {reason !== null ? (
          <p
            role="status"
            className="mb-3 rounded-md border border-state-warning bg-admin-surface-muted p-2 text-sm text-state-warning"
          >
            {REASON_MESSAGE[reason]}
          </p>
        ) : null}

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-3"
        >
          <Field label="Email" htmlFor="login-email" required error={errors.email?.message}>
            <Input
              id="login-email"
              type="email"
              autoComplete="username"
              autoFocus
              {...register('email')}
            />
          </Field>

          <Field
            label="Mot de passe"
            htmlFor="login-password"
            required
            error={errors.password?.message}
          >
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              {...register('password')}
            />
          </Field>

          <Field
            label="Code TOTP"
            htmlFor="login-totp"
            required
            error={errors.totpCode?.message}
            hint="Obligatoire : aucune session n'est emise sans second facteur."
          >
            <Input
              id="login-totp"
              mono
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              {...register('totpCode')}
            />
          </Field>

          {formError !== null ? (
            <p role="alert" className="text-sm text-state-error">
              {formError}
            </p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            isLoading={isPending}
            className="mt-1 w-full justify-center"
            icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
          >
            Se connecter
          </Button>
        </form>
      </div>
    </div>
  );
}
