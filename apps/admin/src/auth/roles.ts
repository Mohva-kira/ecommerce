import { ADMIN_ROLE, type AdminRole } from '@corridor/shared';

/**
 * RBAC, default deny.
 *
 * architecture.md: "Le controle d'acces est un RBAC a refus par defaut : un
 * controleur depourvu de declaration de role explicite est rejete." The same rule
 * applies on the client, for the same reason: a forgotten declaration must fail
 * CLOSED. The mechanism is in two layers:
 *
 *  1. compile time — `requiredRoles` is a REQUIRED field of every route's
 *     `staticData` (see `src/routes/__root.tsx`), so omitting it does not
 *     typecheck;
 *  2. run time — `isRouteAccessible` denies when the declaration is missing, so a
 *     route reaching production without one is inaccessible rather than open.
 *
 * The client guard is a usability layer, not the security boundary: the server
 * enforces the same RBAC on every `/admin/v1/*` controller. Hiding a button has
 * never stopped anybody from issuing the request.
 */

/** A route's access declaration. `readonly` so a feature cannot mutate it in place. */
export type RequiredRoles = readonly AdminRole[];

export const ROLE_LABELS: Readonly<Record<AdminRole, string>> = {
  [ADMIN_ROLE.COMPLIANCE_ANALYST]: 'Analyste conformite',
  [ADMIN_ROLE.COMPLIANCE_OFFICER]: 'Responsable conformite',
  [ADMIN_ROLE.TREASURY_OPS]: 'Operations tresorerie',
  [ADMIN_ROLE.SUPPORT_AGENT]: 'Agent support',
  [ADMIN_ROLE.ADMIN_SUPER]: 'Super-administrateur',
  [ADMIN_ROLE.READ_ONLY_AUDITOR]: 'Auditeur (lecture seule)',
};

/**
 * Named role sets, so a route declares an intent rather than a list that drifts.
 * ADMIN_SUPER is included explicitly everywhere rather than special-cased in the
 * guard: a wildcard in an authorization check is exactly the kind of implicit
 * grant that later turns out to cover more than anyone intended.
 */
export const ROLE_SETS = {
  /** Read the compliance queues. */
  COMPLIANCE_READ: [
    ADMIN_ROLE.COMPLIANCE_ANALYST,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.READ_ONLY_AUDITOR,
    ADMIN_ROLE.ADMIN_SUPER,
  ],
  /** Decide a KYC review or an AML alert. An auditor may not. */
  COMPLIANCE_DECIDE: [
    ADMIN_ROLE.COMPLIANCE_ANALYST,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.ADMIN_SUPER,
  ],
  /** Raise a KYC tier or block a user: officer-level, it moves a ceiling. */
  COMPLIANCE_OFFICER_ONLY: [ADMIN_ROLE.COMPLIANCE_OFFICER, ADMIN_ROLE.ADMIN_SUPER],
  /** Transaction search and the unified timeline: support needs this to work. */
  TRANSACTION_READ: [
    ADMIN_ROLE.SUPPORT_AGENT,
    ADMIN_ROLE.COMPLIANCE_ANALYST,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.TREASURY_OPS,
    ADMIN_ROLE.READ_ONLY_AUDITOR,
    ADMIN_ROLE.ADMIN_SUPER,
  ],
  /** Resolve an indeterminate transaction or issue a refund. Dual control applies. */
  TRANSACTION_RESOLVE: [
    ADMIN_ROLE.TREASURY_OPS,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.ADMIN_SUPER,
  ],
  LEDGER_READ: [ADMIN_ROLE.TREASURY_OPS, ADMIN_ROLE.READ_ONLY_AUDITOR, ADMIN_ROLE.ADMIN_SUPER],
  /** Post a manual adjustment. Dual control applies. */
  LEDGER_ADJUST: [ADMIN_ROLE.TREASURY_OPS, ADMIN_ROLE.ADMIN_SUPER],
  OPS: [ADMIN_ROLE.TREASURY_OPS, ADMIN_ROLE.ADMIN_SUPER],
  TREASURY: [ADMIN_ROLE.TREASURY_OPS, ADMIN_ROLE.ADMIN_SUPER],
  AUDIT_READ: [
    ADMIN_ROLE.READ_ONLY_AUDITOR,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.ADMIN_SUPER,
  ],
  /** Any authenticated administrator. Used by the shell and the landing page. */
  ANY_ADMIN: [
    ADMIN_ROLE.COMPLIANCE_ANALYST,
    ADMIN_ROLE.COMPLIANCE_OFFICER,
    ADMIN_ROLE.TREASURY_OPS,
    ADMIN_ROLE.SUPPORT_AGENT,
    ADMIN_ROLE.ADMIN_SUPER,
    ADMIN_ROLE.READ_ONLY_AUDITOR,
  ],
  /** A route open before authentication (the login screen). */
  PUBLIC: 'PUBLIC',
} as const satisfies Record<string, RequiredRoles | 'PUBLIC'>;

/** A route declaration: either a non-empty role list, or the explicit `PUBLIC` marker. */
export type RouteAccess = RequiredRoles | 'PUBLIC';

/** True when the holder has at least one of the required roles. */
export function hasAnyRole(held: readonly AdminRole[], required: RequiredRoles): boolean {
  return required.some((role) => held.includes(role));
}

/**
 * The default-deny decision.
 *
 * `undefined` — no declaration at all — is denied, deliberately. An empty array is
 * denied too: "nobody" is a valid thing to declare and must not be read as
 * "everybody".
 */
export function isRouteAccessible(
  held: readonly AdminRole[],
  required: RouteAccess | undefined,
): boolean {
  if (required === undefined) return false;
  if (required === 'PUBLIC') return true;
  if (required.length === 0) return false;
  return hasAnyRole(held, required);
}

export function describeRoles(required: RouteAccess | undefined): string {
  if (required === undefined) return 'aucun role declare';
  if (required === 'PUBLIC') return 'acces public';
  return required.map((role) => ROLE_LABELS[role]).join(', ');
}
