import { readFileSync } from 'node:fs';
import path from 'node:path';

import { defineConfig } from 'vite';

import { createPageBuildPlugin } from '../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

const certificatePath = process.env.DROPWORKS_TLS_CERT;
const keyPath = process.env.DROPWORKS_TLS_KEY;
if (Boolean(certificatePath) !== Boolean(keyPath)) {
    throw new Error('Provide both TLS files.');
}
const https = certificatePath && keyPath
    ? { cert: readFileSync(certificatePath), key: readFileSync(keyPath) }
    : undefined;
const proxy = {
    '/api': {
        target: process.env.DROPWORKS_API_TARGET || 'http://127.0.0.1:18086',
        changeOrigin: true,
        ws: true
    }
};

export default defineConfig({
    plugins: [createPageBuildPlugin(process.env)],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-web': path.resolve(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': path.resolve(import.meta.dirname, '../../packages/shared-graph'),
            '@shared': path.resolve(import.meta.dirname, '../../packages/shared')
        }
    },
    server: { proxy, https },
    preview: { proxy, https },
    build: { target: 'es2023' }
});
