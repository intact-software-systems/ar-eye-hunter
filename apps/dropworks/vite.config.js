import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const cert = process.env.DROPWORKS_TLS_CERT;
const key = process.env.DROPWORKS_TLS_KEY;
if (Boolean(cert) !== Boolean(key)) throw new Error('Provide both TLS files.');
const https = cert && { cert: readFileSync(cert), key: readFileSync(key) };
const upstream = process.env.DROPWORKS_API_TARGET || 'http://127.0.0.1:18086';
const proxy = { '/api': { target: upstream, changeOrigin: true, ws: true } };

export default defineConfig({
    resolve: { alias: Object.fromEntries(['shared-web', 'shared-graph', 'shared'].map(name =>
        ['@' + name, resolve(import.meta.dirname, '../../packages', name)])) },
    server: { proxy, https },
    preview: { proxy, https },
    build: { target: 'es2023' }
});
