module.exports = {
  root: true,
  extends: [require.resolve('@corridor/config/eslint.base.cjs')],
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  ignorePatterns: ['dist', 'node_modules', '.eslintrc.cjs'],
};
