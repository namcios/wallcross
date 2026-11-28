import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'wallcross-state',
    compatibilityDate: '2026-11-01',
    entrypoint,
    workersDev: true,
    exports: {
      WallcrossSessionDO: exports.durableObject({
        storage: 'sqlite',
      }),
    },
    env: {
      WALLCROSS_SESSION: bindings.durableObject({
        worker: 'wallcross-state',
        exportName: 'WallcrossSessionDO',
      }),
      STATE_AUTH_TOKEN: bindings.secret(),
    },
  },
});
