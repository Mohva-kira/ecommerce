import { Outlet, createRootRoute } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useAuth } from '@/auth/auth-context';
import { RouteGuard } from '@/auth/route-guard';
import { ROLE_SETS, type RouteAccess } from '@/auth/roles';
import { AppShell } from '@/components/layout/app-shell';

/**
 * Makes the access declaration part of the route type.
 *
 * `requiredRoles` is REQUIRED, not optional: a route that forgets to declare its
 * roles does not compile. That is the first half of "default deny" — the second
 * half is `decideAccess`, which refuses an undeclared route at runtime too, so a
 * route that somehow reaches production without a declaration is inaccessible
 * rather than open. Both halves are needed: the type system protects us from a
 * mistake, the runtime check protects us from the type system being bypassed.
 */
declare module '@tanstack/router-core' {
  interface StaticDataRouteOption {
    requiredRoles: RouteAccess;
  }
}

export const Route = createRootRoute({
  // The root itself is public: the login screen lives under it. Every child
  // declares its own requirement.
  staticData: { requiredRoles: ROLE_SETS.PUBLIC },
  component: RootLayout,
});

function RootLayout(): ReactNode {
  const { isAuthenticated } = useAuth();

  // The guard decides what renders; the shell only wraps it once a session
  // exists, so the login screen is not framed by a navigation nobody can use.
  return (
    <RouteGuard>
      {isAuthenticated ? (
        <AppShell>
          <Outlet />
        </AppShell>
      ) : (
        <Outlet />
      )}
    </RouteGuard>
  );
}
