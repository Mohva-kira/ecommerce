import { Link } from '@tanstack/react-router';
import {
  BookOpenCheck,
  ClipboardList,
  Clock,
  LogOut,
  Landmark,
  ScrollText,
  Search,
  ServerCrash,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { useAuth } from '@/auth/auth-context';
import { ROLE_LABELS, ROLE_SETS, hasAnyRole, type RequiredRoles } from '@/auth/roles';
import { Button } from '@/components/ui/primitives';

/**
 * The back-office shell: a fixed left navigation and a dense content column.
 *
 * Navigation entries are filtered by the roles actually held, so an analyst does
 * not see a treasury section they cannot open. This is a usability measure and
 * nothing more — the route guard and the server's RBAC are what actually enforce
 * access. Hiding a link has never stopped a request.
 */

/**
 * The literal route paths, so `<Link to={...}>` stays checked against the
 * generated route tree. A `string` here would silently allow a dead link.
 */
type NavPath =
  | '/kyc'
  | '/aml'
  | '/transactions'
  | '/ledger'
  | '/ops'
  | '/treasury'
  | '/audit';

interface NavEntry {
  readonly to: NavPath;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  readonly roles: RequiredRoles;
}

const NAV_ENTRIES: readonly NavEntry[] = [
  { to: '/kyc', label: 'Revue KYC', icon: ClipboardList, roles: ROLE_SETS.COMPLIANCE_READ },
  { to: '/aml', label: 'Alertes LBC/FT', icon: ShieldAlert, roles: ROLE_SETS.COMPLIANCE_READ },
  { to: '/transactions', label: 'Transactions', icon: Search, roles: ROLE_SETS.TRANSACTION_READ },
  { to: '/ledger', label: 'Grand livre', icon: BookOpenCheck, roles: ROLE_SETS.LEDGER_READ },
  { to: '/ops', label: 'Operations / DLQ', icon: ServerCrash, roles: ROLE_SETS.OPS },
  { to: '/treasury', label: 'Tresorerie / Float', icon: Wallet, roles: ROLE_SETS.TREASURY },
  { to: '/audit', label: 'Journal d’audit', icon: ScrollText, roles: ROLE_SETS.AUDIT_READ },
];

export function AppShell({ children }: { readonly children: ReactNode }): ReactNode {
  const { state, roles, logout, isIdleWarning, msUntilIdle, keepAlive } = useAuth();
  const admin = state.status === 'authenticated' ? state.admin : null;
  const visible = NAV_ENTRIES.filter((entry) => hasAnyRole(roles, entry.roles));

  return (
    <div className="flex min-h-screen bg-admin-bg">
      <nav
        aria-label="Navigation principale"
        className="flex w-56 shrink-0 flex-col border-r border-admin-border bg-admin-surface"
      >
        <div className="flex h-12 items-center gap-2 border-b border-admin-border px-3">
          <Landmark className="h-5 w-5 text-accent-primary" aria-hidden="true" />
          <span className="text-sm font-semibold text-admin-text">Corridor Back-Office</span>
        </div>

        <ul className="flex flex-1 flex-col gap-0.5 p-2">
          {visible.map((entry) => (
            <li key={entry.to}>
              <Link
                to={entry.to}
                className="flex h-9 items-center gap-2 rounded-md px-3 text-sm text-admin-text-muted hover:bg-admin-surface-muted hover:text-admin-text"
                activeProps={{
                  className:
                    'flex h-9 items-center gap-2 rounded-md px-3 text-sm bg-admin-surface-muted text-admin-text font-medium border-l-2 border-accent-primary',
                }}
              >
                <entry.icon className="h-5 w-5" aria-hidden="true" />
                {entry.label}
              </Link>
            </li>
          ))}
        </ul>

        {admin !== null ? (
          <div className="border-t border-admin-border p-3">
            <p className="truncate text-sm font-medium text-admin-text" title={admin.email}>
              {admin.displayName}
            </p>
            <p className="mt-0.5 text-sm text-admin-text-muted">
              {admin.roles.map((role) => ROLE_LABELS[role]).join(', ')}
            </p>
            <Button
              variant="ghost"
              className="mt-2 w-full justify-start"
              icon={<LogOut className="h-4 w-4" aria-hidden="true" />}
              onClick={() => {
                void logout('USER');
              }}
            >
              Se deconnecter
            </Button>
          </div>
        ) : null}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {isIdleWarning ? <IdleWarningBanner msUntilIdle={msUntilIdle} onStay={keepAlive} /> : null}
        <main className="min-w-0 flex-1 p-4">{children}</main>
      </div>
    </div>
  );
}

/**
 * The idle warning. The session really does end at zero: an operator must not be
 * surprised by a logout while reading an identity document, but the timeout is not
 * negotiable either (architecture.md: 15 minutes of inactivity).
 */
function IdleWarningBanner({
  msUntilIdle,
  onStay,
}: {
  readonly msUntilIdle: number;
  readonly onStay: () => void;
}): ReactNode {
  const seconds = Math.ceil(msUntilIdle / 1_000);
  return (
    <div
      role="status"
      className="flex h-10 items-center justify-between gap-3 border-b border-state-warning bg-admin-surface px-4 text-sm text-state-warning"
    >
      <span className="flex items-center gap-2">
        <Clock className="h-4 w-4" aria-hidden="true" />
        Session inactive : deconnexion dans{' '}
        <span className="font-mono tabular-nums">{String(seconds)} s</span>.
      </span>
      <Button variant="secondary" onClick={onStay}>
        Rester connecte
      </Button>
    </div>
  );
}
