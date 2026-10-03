/**
 * apps/server ESLint. Extends the monorepo base and adds the *mechanical*
 * module-boundary enforcement that code-standards.md "separation stricte des
 * contextes" otherwise leaves aspirational.
 */
const path = require('path');

/**
 * Bans the Prisma *client* while still allowing the generated *types*.
 *
 * A blanket ban on '@prisma/client' is too blunt: the generated enums
 * (PayoutOperator, TxStatus, ...) are part of the domain vocabulary and a provider
 * adapter legitimately names them in a signature. What must never cross the boundary
 * is the runtime client, because that is what grants database access.
 *
 * `allowTypeImports` draws exactly that line - `import type { TxStatus }` passes,
 * `import { PrismaClient }` does not - which is why the @typescript-eslint variant of
 * the rule is used rather than the core one.
 */
const noPrismaClient = {
  group: ['**/infrastructure/prisma/**'],
  message: 'A controller never imports PrismaService (code-standards.md layering).',
};

const noPrismaRuntime = {
  name: '@prisma/client',
  importNames: ['PrismaClient', 'Prisma'],
  message:
    'Import Prisma TYPES only here (import type { ... }). The runtime client belongs behind a service.',
  allowTypeImports: true,
};

module.exports = {
  root: true,
  extends: [require.resolve('@corridor/config/eslint.base.cjs')],
  parserOptions: {
    project: [path.join(__dirname, 'tsconfig.json')],
    tsconfigRootDir: __dirname,
  },
  env: { node: true, es2023: true },
  ignorePatterns: ['dist', 'node_modules', 'coverage', '*.cjs', 'prisma/migrations'],
  rules: {
    // process.env is read only in src/config (CLAUDE.md non-negotiable).
    'no-restricted-properties': [
      'error',
      { object: 'Math', property: 'round', message: 'Money is BigInt. Use src/common/money.' },
      { object: 'Number', property: 'parseFloat', message: 'Money is BigInt.' },
      { object: 'process', property: 'env', message: 'process.env is read only in src/config.' },
    ],
    '@typescript-eslint/explicit-module-boundary-types': 'off',
    '@typescript-eslint/no-unnecessary-type-assertion': 'off',
    '@typescript-eslint/require-await': 'off',
    '@typescript-eslint/no-redundant-type-constituents': 'off',
    '@typescript-eslint/unbound-method': 'off',
    '@typescript-eslint/no-base-to-string': 'off',
    '@typescript-eslint/restrict-template-expressions': 'off',
  },
  overrides: [
    {
      // src/config is the ONLY place allowed to read process.env.
      files: ['src/config/**/*.ts'],
      rules: { 'no-restricted-properties': 'off' },
    },
    {
      // Only ledger/posting.service.ts may write ledger rows (invariant #3).
      files: ['src/**/*.ts'],
      excludedFiles: [
        'src/modules/ledger/posting.service.ts',
        'src/infrastructure/prisma/*.ts',
        'src/common/**',
      ],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector:
              "CallExpression[callee.property.name=/^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/] > MemberExpression[property.name=/^(ledgerEntry|ledgerTransaction)$/]",
            message: 'Only ledger/posting.service.ts writes ledger rows (invariant #3).',
          },
          {
            selector:
              "CallExpression[callee.property.name=/^(update|updateMany|upsert)$/][callee.object.property.name='transaction'] Property[key.name='status']",
            message:
              'Only transaction-engine/fsm writes Transaction.status, through the transition table.',
          },
        ],
      },
    },
    {
      // The FSM owns Transaction.status, so it is exempt from the second selector.
      files: ['src/modules/transaction-engine/fsm/**/*.ts'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector:
              "CallExpression[callee.property.name=/^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/] > MemberExpression[property.name=/^(ledgerEntry|ledgerTransaction)$/]",
            message: 'Only ledger/posting.service.ts writes ledger rows (invariant #3).',
          },
        ],
      },
    },
    {
      // Provider adapters are protocol code: no ledger, no FSM, no Prisma.
      files: ['src/modules/payment-in/**/*.ts', 'src/modules/payment-out/**/*.ts'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [noPrismaRuntime],
            patterns: [
              {
                group: ['**/modules/ledger/**', '**/modules/transaction-engine/**'],
                message:
                  'payment-in/payment-out are protocol adapters. The engine calls them, never the reverse.',
              },
              noPrismaClient,
            ],
          },
        ],
      },
    },
    {
      // No controller may import PrismaService: Controller -> Service -> Repository.
      files: ['src/**/*.controller.ts'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          { paths: [noPrismaRuntime], patterns: [noPrismaClient] },
        ],
      },
    },
    {
      files: ['test/**/*.ts', 'prisma/seed.ts', '**/*.spec.ts'],
      rules: {
        'no-restricted-properties': 'off',
        'no-restricted-syntax': 'off',
        'no-restricted-imports': 'off',
        '@typescript-eslint/no-restricted-imports': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/no-floating-promises': 'off',
      },
    },
  ],
};
