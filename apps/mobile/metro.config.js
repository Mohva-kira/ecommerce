/* eslint-env node */
/**
 * Metro, configured for the npm-workspaces monorepo.
 *
 * `apps/mobile` imports `@corridor/shared`, which is hoisted to the repo root and
 * lives outside the app directory. Metro does not walk above its project root by
 * default, so three things have to be set explicitly:
 *   - `watchFolders`: the workspace root, so edits in packages/shared invalidate the
 *     bundle instead of serving stale code;
 *   - `nodeModulesPaths`: both the app's own node_modules and the hoisted root one;
 *   - `disableHierarchicalLookup: false`: keep Metro's normal upward node_modules
 *     walk, which is what actually resolves a hoisted dependency.
 */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot, path.resolve(workspaceRoot, 'packages/shared')];

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.disableHierarchicalLookup = false;
// packages/shared declares an `exports` map; Metro only honours it when told to.
config.resolver.unstable_enablePackageExports = true;
config.resolver.unstable_conditionNames = ['require', 'default'];

module.exports = withNativeWind(config, { input: './global.css' });
