/**
 * Extends the monorepo base (no `any`, no float arithmetic on money, typed
 * imports) and adds the browser/React rules plus the back-office boundaries.
 */
module.exports = {
  root: true,
  env: { browser: true, es2023: true },
  extends: ['@corridor/config/eslint.base.cjs'],
  parserOptions: {
    project: ['./tsconfig.json'],
    tsconfigRootDir: __dirname,
    ecmaFeatures: { jsx: true },
  },
  plugins: ['react-hooks', 'react-refresh'],
  ignorePatterns: ['dist', 'node_modules', 'src/routeTree.gen.ts', '*.config.js', '.eslintrc.cjs'],
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
    // A JSX component's return type is inferred and an explicit annotation is
    // noise; the base rule still applies to every non-component module.
    '@typescript-eslint/explicit-module-boundary-types': 'off',
    // ui-context.md: no raw hex in JSX. Tokens from tailwind.config.js only.
    'no-restricted-syntax': [
      'error',
      {
        selector: 'JSXAttribute Literal[value=/#[0-9a-fA-F]{3,8}/]',
        message: 'No raw hex in JSX. Use the admin-* / state-* / accent-* Tailwind tokens.',
      },
      {
        selector: 'JSXElement TemplateElement[value.raw=/#[0-9a-fA-F]{3,8}/]',
        message: 'No raw hex in JSX. Use the admin-* / state-* / accent-* Tailwind tokens.',
      },
    ],
  },
  overrides: [
    {
      files: ['**/*.spec.ts', '**/*.spec.tsx', 'src/test/**/*.ts', 'src/test/**/*.tsx', 'e2e/**/*.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        'no-console': 'off',
      },
    },
  ],
};
