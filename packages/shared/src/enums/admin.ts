/**
 * Admin RBAC roles. The guard defaults to deny: a controller without an explicit
 * role declaration is rejected, so a forgotten decorator fails closed.
 */
export const ADMIN_ROLE = {
  COMPLIANCE_ANALYST: 'COMPLIANCE_ANALYST',
  COMPLIANCE_OFFICER: 'COMPLIANCE_OFFICER',
  TREASURY_OPS: 'TREASURY_OPS',
  SUPPORT_AGENT: 'SUPPORT_AGENT',
  ADMIN_SUPER: 'ADMIN_SUPER',
  READ_ONLY_AUDITOR: 'READ_ONLY_AUDITOR',
} as const;
export type AdminRole = (typeof ADMIN_ROLE)[keyof typeof ADMIN_ROLE];
export const ADMIN_ROLE_VALUES = Object.values(ADMIN_ROLE) as readonly AdminRole[];

export const USER_STATUS = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  CLOSED: 'CLOSED',
} as const;
export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

export const IDEM_STATUS = {
  IN_FLIGHT: 'IN_FLIGHT',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type IdemStatus = (typeof IDEM_STATUS)[keyof typeof IDEM_STATUS];

export const WEBHOOK_STATUS = {
  RECEIVED: 'RECEIVED',
  PROCESSED: 'PROCESSED',
  IGNORED: 'IGNORED',
  FAILED: 'FAILED',
} as const;
export type WebhookStatus = (typeof WEBHOOK_STATUS)[keyof typeof WEBHOOK_STATUS];
