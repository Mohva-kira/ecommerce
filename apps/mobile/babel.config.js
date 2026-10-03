/* eslint-env node */
module.exports = function babelConfig(api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
    // Reanimated's plugin must stay last: it rewrites worklets and has to see the
    // already-transformed output of every other plugin.
    plugins: ['react-native-reanimated/plugin'],
  };
};
