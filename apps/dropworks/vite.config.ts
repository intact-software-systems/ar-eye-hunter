import { readFileSync } from 'node:fs';
import path from 'node:path';

import { defineConfig } from 'vite';

import { createPageBuildDefine } from '../../packages/shared-web/browser/connection/server-clock/page-build.ts';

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
    define: createPageBuildDefine(process.env),
    resolve: {
        alias: {
            '@shared-web': path.resolve(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': path.resolve(import.meta.dirname, '../../packages/shared-graph'),
            '@shared': path.resolve(import.meta.dirname, '../../packages/shared')
        }
    },
    server: { proxy, https },
    preview: { proxy, https },
    build: { target: 'es2023' }
});
