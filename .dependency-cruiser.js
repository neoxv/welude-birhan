/** Which file may import which. Checked by `npm run check:boundaries`. */
const module = '^apps/api/src/modules/([^/]+)/';

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'only-through-the-public-interface',
      comment: "A module may import another module's index.ts and nothing else of it.",
      severity: 'error',
      from: { path: module },
      to: { path: module, pathNot: [`^apps/api/src/modules/$1/`, `${module}index\\.ts$`] },
    },
    {
      name: 'outsiders-use-the-public-interface',
      comment: 'Code outside the modules is held to the same rule.',
      severity: 'error',
      from: { path: '^apps/api/', pathNot: module },
      to: { path: module, pathNot: `${module}index\\.ts$` },
    },
    {
      name: 'tables-stay-private',
      comment: 'Publishing a table in index.ts would let other modules query it.',
      severity: 'error',
      from: { path: `${module}index\\.ts$` },
      to: { path: '/tables(\\.ts|/)' },
    },
    {
      name: 'no-circles-between-modules',
      comment:
        'Two modules that need each other are one module, or share something a third should own.',
      severity: 'error',
      from: { path: module },
      to: { path: `${module}index\\.ts$`, circular: true, viaOnly: { path: module } },
    },
    {
      name: 'platform-knows-no-module',
      severity: 'error',
      from: { path: '^apps/api/src/platform/' },
      to: { path: '^apps/api/src/(?!platform/)' },
    },
    {
      name: 'web-is-only-a-client',
      comment: 'The web application reaches the API over HTTP and shares only packages/shared.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^apps/api/' },
    },
    {
      name: 'shared-stands-alone',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)dist/' },
    tsConfig: { fileName: 'tsconfig.base.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'types'] },
  },
};
