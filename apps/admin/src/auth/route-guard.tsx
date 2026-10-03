import { useMatches } from '@tanstack/react-router';
import type { AdminRole } from '@corridor/shared';
import { ShieldAlert, ShieldOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from './auth-context';
import { ROLE_LABELS, describeRoles, isRouteAccessible, type RouteAccess } from './roles';
import { LoginScreen } from '@/features/auth/login-screen';

/**
 * The route guard. Default deny, in three steps:
 *
 *  1. every matched route in the chain must carry a `requiredRoles` declaration.
 *     `staticData.requiredRoles` is a REQUIRED field (see `src/routes/__root.tsx`),
 *     so omitting it is a type error; if one ever reaches runtime without it, the
 *     answer is "denied", never "allowed";
 *  2. the deepest declaration that refuses the held roles wins, and the operator
 *     is told WHICH role the route needs. A silent redirect to the dashboard
 *     teaches people that the app is broken; naming the role tells them who to
 *     ask;
 *  3. an unauthenticated visitor gets the login screen, not an access-denied
 *     screen — those are different problems with different remedies.
 */

interface MatchWithAccess {
  readonly routeId: string;
  readonly staticData?: { readonly requiredRoles?: RouteAccess };
}

export interface AccessDecision {
  readonly allowed: boolean;
  /** The declaration that refused, or the deepest one when allowed. */
  readonly required: RouteAccess | undefined;
  readonly routeId: string | null;
  /** True when no declaration was found at all — the fail-closed case. */
  readonly undeclared: boolean;
}

/**
 * Pure decision function, exported so the behaviour is testable without a router.
 * `matches` is ordered root-first, as TanStack Router produces it.
 */
export function decideAccess(
  matches: readonly MatchWithAccess[],
  heldRoles: readonly AdminRole[],
): AccessDecision {
  let deepest: RouteAccess | undefined;
  let deepestRouteId: string | null = null;

  for (const match of matches) {
    const required = match.staticData?.requiredRoles;
    if (required === undefined) {
      // Fail closed. A route that forgot to declare is not a public route.
      return { allowed: false, required: undefined, routeId: match.routeId, undeclared: true };
    }
    if (required !== 'PUBLIC') {
      deepest = required;
      deepestRouteId = match.routeId;
    }
    if (!isRouteAccessible(heldRoles, required)) {
      return { allowed: false, required, routeId: match.routeId, undeclared: false };
    }
  }

  return { allowed: true, required: deepest, routeId: deepestRouteId, undeclared: false };
}

export function RouteGuard({ children }: { readonly children: ReactNode }): ReactNode {
  const matches = useMatches();
  const { state, roles } = useAuth();

  const declarations: readonly MatchWithAccess[] = matches.map((match) => ({
    routeId: match.routeId,
    staticData: match.staticData as { requiredRoles?: RouteAccess } | undefined,
  }));

  const decision = decideAccess(declarations, roles);

  // A public route (the login screen) renders before any session exists.
  const isPublicOnly = declarations.every((match) => match.staticData?.requiredRoles === 'PUBLIC');

  if (state.status === 'loading') {
    return <SessionLoading />;
  }

  if (state.status === 'anonymous') {
    return isPublicOnly ? <>{children}</> : <LoginScreen reason={state.reason} />;
  }

  if (!decision.allowed) {
    return <AccessDenied decision={decision} heldRoles={roles} />;
  }

  return <>{children}</>;
}

function SessionLoading(): ReactNode {
  return (
    <div className="flex min-h-screen items-center justify-center bg-admin-bg">
      <p className="text-sm text-admin-text-muted">Verification de la session…</p>
    </div>
  );
}

export function AccessDenied({
  decision,
  heldRoles,
}: {
  readonly decision: AccessDecision;
  readonly heldRoles: readonly AdminRole[];
}): ReactNode {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div
        role="alert"
        className="w-full max-w-xl rounded-md border border-admin-border bg-admin-surface p-6"
      >
        <div className="mb-3 flex items-center gap-2">
          {decision.undeclared ? (
            <ShieldOff className="h-5 w-5 text-state-error" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-5 w-5 text-state-warning" aria-hidden="true" />
          )}
          <h1 className="text-base font-semibold text-admin-text">Acces refuse</h1>
        </div>

        {decision.undeclared ? (
          <p className="text-sm text-admin-text-muted">
            Cette route ne declare aucun role requis. Le controle d&rsquo;acces etant a refus par
            defaut, elle est inaccessible : une declaration oubliee echoue en fermeture, jamais en
            ouverture. Signalez-la a l&rsquo;equipe technique.
          </p>
        ) : (
          <p className="text-sm text-admin-text-muted">
            Cette page requiert l&rsquo;un des roles suivants :{' '}
            <span className="font-medium text-admin-text">{describeRoles(decision.required)}</span>.
          </p>
        )}

        <dl className="mt-4 space-y-1 border-t border-admin-border pt-4 text-sm">
          <div className="flex gap-2">
            <dt className="text-admin-text-muted">Vos roles :</dt>
            <dd className="text-admin-text">
              {heldRoles.length === 0
                ? 'aucun'
                : heldRoles.map((role) => ROLE_LABELS[role]).join(', ')}
            </dd>
          </div>
          {decision.routeId !== null ? (
            <div className="flex gap-2">
              <dt className="text-admin-text-muted">Route :</dt>
              <dd className="font-mono text-admin-text">{decision.routeId}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </div>
  );
}
