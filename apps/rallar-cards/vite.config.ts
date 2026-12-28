import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export const devPort = 5381;

export default defineConfig({
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared': fileURLToPath(new URL('../../packages/shared', import.meta.url))
        }
    },
    server: { port: devPort, strictPort: true }
});
