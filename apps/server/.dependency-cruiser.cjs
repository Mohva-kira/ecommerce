/**
 * Architectural boundaries as a build-time check. These mirror the ESLint
 * overrides but catch transitive paths a per-file import rule cannot see.
 */
module.exports = {
  forbidden: [
    {
      name: 'ledger-journals-are-private',
      comment: 'Only ledger/posting.service.ts may reach the journal builders.',
      severity: 'error',
      from: { path: '^src', pathNot: '^src/modules/ledger/' },
      to: { path: '^src/modules/ledger/journals/' },
    },
    {
      name: 'fsm-owns-status',
      comment: 'Only transaction-engine may import the transition table.',
      severity: 'error',
      from: { path: '^src', pathNot: '^src/modules/transaction-engine/' },
      to: { path: '^src/modules/transaction-engine/fsm/transitions\\.ts$' },
    },
    {
      name: 'adapters-are-protocol-only',
      comment: 'payment-in/payment-out must not depend on the ledger or the engine.',
      severity: 'error',
      from: { path: '^src/modules/(payment-in|payment-out)/' },
      to: { path: '^src/modules/(ledger|transaction-engine)/' },
    },
    {
      name: 'controllers-do-not-touch-prisma',
      severity: 'error',
      from: { path: '\\.controller\\.ts$' },
      to: { path: '^src/infrastructure/prisma/' },
    },
    {
      name: 'env-only-in-config',
      comment: 'The raw env reader is reachable only from src/config.',
      severity: 'error',
      from: { path: '^src', pathNot: '^src/config/' },
      to: { path: '^src/config/env\\.schema\\.ts$' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    exclude: { path: '(^|/)(dist|node_modules|test)/' },
  },
};
