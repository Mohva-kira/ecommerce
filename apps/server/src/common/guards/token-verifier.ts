/**
 * The seam between the guards and the auth module.
 *
 * The guards live in `common` and the signing keys live in `modules/auth`. Importing
 * `TokenService` directly from here would make `common` depend on a feature module,
 * which is the start of a cycle (`auth` already imports the error hierarchy from
 * `common`).
 *
 * An abstract class rather than an interface, so it can double as the DI token: Nest
 * resolves providers by runtime value, and an interface has none.
 */
import type { AdminRole } from '@prisma/client';

export interface VerifiedUserClaims {
  readonly sub: string;
  readonly deviceId: string;
}

export interface VerifiedAdminClaims {
  readonly sub: string;
  readonly roles: readonly AdminRole[];
  readonly sid: string;
}

export abstract class TokenVerifier {
  abstract verifyUserToken(token: string): Promise<VerifiedUserClaims>;
  abstract verifyAdminToken(token: string): Promise<VerifiedAdminClaims>;
}
