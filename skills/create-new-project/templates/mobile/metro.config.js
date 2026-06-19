const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const connect = require('connect');
const path = require('path');
const { simMiddleware } = require('serve-sim/middleware');

const monorepoRoot = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);

// Monorepo: watch root, resolve from both app and root node_modules
config.watchFolders = [monorepoRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

// serve-sim: stream the iOS simulator to a browser preview at <metroOrigin>/.sim
// (your agent's "eyes" on the sim during dev/QA). Dev-only Metro middleware - it
// adds no runtime cost to the app. Open the /.sim path, e.g. http://localhost:8081/.sim.
config.server = config.server || {};
const originalEnhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (metroMiddleware, server) => {
  const middleware = originalEnhanceMiddleware
    ? originalEnhanceMiddleware(metroMiddleware, server)
    : metroMiddleware;
  const app = connect();
  app.use(simMiddleware({ basePath: '/.sim' }));
  app.use(middleware);
  return app;
};

module.exports = withNativeWind(config, {
  inlineVariables: false,
  globalClassNamePolyfill: true,
});
