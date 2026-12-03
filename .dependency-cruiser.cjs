/** Module boundaries. A module (modules/<id>) may import only @hct/kernel-sdk, @hct/contracts, @hct/ui,
 *  npm packages, and its own files. Never another module. Kernel packages never import modules. */
module.exports = {
  forbidden: [
    {
      name: 'no-module-to-module',
      comment: 'Modules cooperate through @hct/contracts capabilities, slots and events, never by importing each other.',
      severity: 'error',
      from: { path: '^modules/([^/]+)/' },
      to: { path: '^modules/([^/]+)/', pathNot: '^modules/$1/' },
    },
    {
      name: 'no-module-to-module-package',
      severity: 'error',
      from: { path: '^modules/([^/]+)/' },
      to: { path: '^node_modules/@hct/module-', pathNot: '^node_modules/@hct/module-$1/' },
    },
    {
      name: 'modules-only-sdk-contracts-ui',
      comment: 'Modules may not import the kernel, apps, or the testing package from production code.',
      severity: 'error',
      from: { path: '^modules/[^/]+/(server|ui|shared)/' },
      to: { path: '^(packages/(kernel|testing)/|apps/)' },
    },
    {
      name: 'kernel-not-to-modules',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^modules/' },
    },
    {
      name: 'ui-is-a-leaf',
      comment: '@hct/ui must not depend on the sdk, kernel or modules.',
      severity: 'error',
      from: { path: '^packages/ui/' },
      to: { path: '^(packages/(kernel|kernel-sdk|testing)/|modules/|apps/)' },
    },
    {
      name: 'web-not-server-code',
      comment: 'The web app may only import types from the kernel (import type), never server code at runtime.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^packages/kernel/', dependencyTypesNot: ['type-only'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.json'],
    },
  },
};
