import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

import { API_ORIGIN, PAGE_PORT } from './scripts/local-addresses.ts';

const address = {
    host: '127.0.0.1',
    port: PAGE_PORT,
    strictPort: true,
    proxy: { '/api': { target: API_ORIGIN, ws: true } }
};

export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            ...pageBundleAlias,
            ...Object.fromEntries(
                ['shared', 'shared-web', 'shared-graph'].map(
                    (name) => ['@' + name, fileURLToPath(new URL('../../packages/' + name, import.meta.url))]
                )
            )
        }
    },
    server: address,
    preview: address
});
