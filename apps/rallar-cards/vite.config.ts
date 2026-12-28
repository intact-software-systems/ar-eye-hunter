import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export default defineConfig({
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared': fileURLToPath(new URL('../../packages/shared', import.meta.url))
        }
    },
    server: { port: 5281, strictPort: true }
});
