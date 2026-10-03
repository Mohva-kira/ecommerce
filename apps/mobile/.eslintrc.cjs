/* eslint-env node */
module.exports = {
  root: true,
  extends: [require.resolve('@corridor/config/eslint.base.cjs')],
  plugins: ['react', 'react-hooks'],
  parserOptions: {
    project: ['./tsconfig.json'],
    tsconfigRootDir: __dirname,
    ecmaFeatures: { jsx: true },
  },
  settings: { react: { version: 'detect' } },
  env: { es2023: true },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
    'react/jsx-key': 'error',
    // code-standards.md "Design Tokens exclusifs": no raw hexadecimal value in a
    // component. Tokens live in tailwind.config.js and are consumed as class names;
    // the only sanctioned escape hatch is src/theme/tokens.ts, for native props that
    // cannot take a className (BlurView tint, LinearGradient stops, lucide color).
    'no-restricted-syntax': [
      'error',
      {
        selector:
          'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
        message:
          'No raw hex in components (code-standards.md). Use a NativeWind token class, or src/theme/tokens.ts for native-only props.',
      },
      {
        selector: 'CallExpression[callee.name="parseFloat"]',
        message: 'Money is BigInt. Use the @corridor/shared money helpers.',
      },
    ],
  },
  overrides: [
    {
      files: ['src/theme/**'],
      rules: { 'no-restricted-syntax': 'off' },
    },
    {
      files: ['**/*.test.ts', '**/*.test.tsx', '**/__tests__/**'],
      env: { jest: true },
      rules: { 'no-restricted-syntax': 'off' },
    },
  ],
  ignorePatterns: [
    'node_modules',
    '.expo',
    'coverage',
    'babel.config.js',
    'metro.config.js',
    'tailwind.config.js',
    'jest.config.js',
    'jest.setup.js',
    '.eslintrc.cjs',
  ],
};
