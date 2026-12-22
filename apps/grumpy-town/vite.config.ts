import { readFileSync } from 'node:fs';
import path from 'node:path';

import { defineConfig } from 'vite';

import { toPageBuildDefine } from '../../packages/shared-web/browser/page-reload/page-build.ts';

const certificatePath = process.env.GRUMPY_TOWN_TLS_CERT;
const keyPath = process.env.GRUMPY_TOWN_TLS_KEY;
if (Boolean(certificatePath) !== Boolean(keyPath)) {
    throw new Error('Set both GRUMPY_TOWN_TLS_CERT and GRUMPY_TOWN_TLS_KEY to enable HTTPS.');
}

export default defineConfig(({ mode }) => ({
    define: toPageBuildDefine(process.env),
    resolve: {
        alias: {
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
    // Deployment publishes `dist`, so the browser tests' coarse picture never lands there (D1155).
    build: { target: 'es2023', outDir: mode === 'coarse-picture' ? 'dist-coarse-picture' : 'dist' }
}));
