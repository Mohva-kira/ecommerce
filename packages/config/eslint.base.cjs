/**
 * Shared ESLint base. Enforces the non-negotiables from context/code-standards.md:
 *  - no `any`, ever
 *  - no raw `process.env` outside a validated config module
 *  - no floating-point arithmetic helpers on money
 * App-level configs extend this and add their own boundary rules.
 */
module.exports = {
  root: false,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2023, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:@typescript-eslint/recommended-requiring-type-checking',
    'prettier',
  ],
  rules: {
    // code-standards.md: "Bannissement du type `any`".
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-unsafe-assignment': 'error',
    '@typescript-eslint/no-unsafe-member-access': 'error',
    '@typescript-eslint/no-unsafe-call': 'error',
    '@typescript-eslint/no-unsafe-return': 'error',
    '@typescript-eslint/no-unsafe-argument': 'error',
    '@typescript-eslint/explicit-module-boundary-types': 'warn',
    '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/switch-exhaustiveness-check': 'error',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    // Money must never pass through a float. See code-standards.md "Typage des montants".
    'no-restricted-properties': [
      'error',
      { object: 'Math', property: 'round', message: 'Money is BigInt. Use @corridor/shared money helpers.' },
      { object: 'Number', property: 'parseFloat', message: 'Money is BigInt. Use @corridor/shared money helpers.' },
    ],
    'no-restricted-globals': [
      'error',
      { name: 'parseFloat', message: 'Money is BigInt. Use @corridor/shared money helpers.' },
    ],
  },
  overrides: [
    {
      // Tests may use loose typing against fixtures, but still no `any`.
      files: ['**/*.spec.ts', '**/*.test.ts', '**/*.spec.tsx', '**/*.test.tsx', 'test/**/*.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        'no-console': 'off',
      },
    },
  ],
};
