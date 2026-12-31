import { readFileSync } from 'node:fs';
import path from 'node:path';

import { defineConfig } from 'vite';

import { createPageBuildPlugin } from '../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { createPageHeadersPlugin } from '../../scripts/page-headers/create-page-headers-plugin.ts';

const certificatePath = process.env.GRUMPY_TOWN_TLS_CERT;
const keyPath = process.env.GRUMPY_TOWN_TLS_KEY;
if (Boolean(certificatePath) !== Boolean(keyPath)) {
    throw new Error('Set both GRUMPY_TOWN_TLS_CERT and GRUMPY_TOWN_TLS_KEY to enable HTTPS.');
}

export default defineConfig({
    plugins: [
        createPageBuildPlugin(process.env),
        createPageHeadersPlugin({ camera: false, compilesSchemas: true, unpacksTextures: false })
    ],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-web': path.resolve(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': path.resolve(import.meta.dirname, '../../packages/shared-graph'),
            '@shared': path.resolve(import.meta.dirname, '../../packages/shared')
        }
    },
    server: {
        port: 5180,
        strictPort: true,
        https: certificatePath && keyPath
            ? { cert: readFileSync(certificatePath), key: readFileSync(keyPath) }
            : undefined,
        proxy: {
            '/api': {
                target: process.env.GRUMPY_TOWN_RALLAR_PROXY_TARGET || 'http://127.0.0.1:8084',
                changeOrigin: true,
                ws: true
            }
        }
    },
    build: { target: 'es2023' }
});
