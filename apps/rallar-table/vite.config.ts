import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite';
import { decodeTableApiSettings } from './server/table-api-settings.ts';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { attachTournamentStorage } from './server/persistence/attach-tournament-storage.ts';

const target = process.env.TABLE_API_TARGET ?? 'http://127.0.0.1:8080';

function proxyTableSettings(server: PreviewServer | ViteDevServer) {
    server.middlewares.use(async (request, response, next) => {
        if (request.method !== 'GET' || request.url !== '/api/config') {
            return next();
        }
        const base = server.resolvedUrls?.local.find((value) => new URL(value).host === request.headers.host);
        if (!base) {
            return next();
        }
        try {
            const upstream = await fetch(new URL('/api/config', target), { redirect: 'error' });
            if (!upstream.ok) {
                return next();
            }
            const settings = decodeTableApiSettings(await upstream.json(), new URL(base));
            if (!settings) {
                throw new TypeError('Invalid API configuration.');
            }
            response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify(settings));
        }
        catch (error) {
            next(error);
        }
    });
}

export default defineConfig({
    plugins: [react(), {
        name: 'table-play',
        configureServer(server) {
            proxyTableSettings(server);
            attachTournamentStorage(server.httpServer, target);
            server.middlewares.use('/src/install/table-worker.ts', (_request, response, next) => {
                response.setHeader('Service-Worker-Allowed', '/');
                next();
            });
        },
        configurePreviewServer(server) {
            proxyTableSettings(server);
            attachTournamentStorage(server.httpServer, target);
        }
    }, {
        name: 'table-offline-assets',
        apply: 'build',
        enforce: 'post',
        writeBundle({ dir }, bundle) {
            if (!dir || !bundle['table-worker.js'] || !bundle['index.html']) {
                throw new Error('Missing production Table worker or library');
            }

            // Vite finalizes preload references after generateBundle. Hash the bytes actually served.
            const assets: Record<string, string> = {};
            for (const name of [...Object.keys(bundle), ...readdirSync(dir)].sort()) {
                if (
                    name === 'index.html' || /^assets\/[^/]+\.(js|css)$/.test(name) ||
                    /^[a-z0-9-]+\.(webp|png|webmanifest)$/.test(name)
                ) {
                    assets[name === 'index.html' ? '/' : '/' + name] = toIntegrity(readFileSync(join(dir, name)));
                }
            }
            const version = toIntegrity(JSON.stringify(assets));
            const manifest = JSON.stringify({ version, assets });
            const worker = join(dir, 'table-worker.js');
            writeFileSync(worker, 'const tableRelease=' + manifest + ';\n' + readFileSync(worker, 'utf8'));
        }
    }],
    worker: {
        rolldownOptions: {
            output: {
                entryFileNames: ({ name }) => name === 'table-worker' ? 'table-worker.js' : 'assets/[name]-[hash].js'
            }
        }
    },
    resolve: {
        alias: {
            ...pageBundleAlias,
            ...Object.fromEntries(
                ['shared', 'shared-react', 'shared-web', 'shared-graph'].map(
                    (name) => ['@' + name, fileURLToPath(new URL('../../packages/' + name, import.meta.url))]
                )
            )
        }
    },
    server: {
        port: 5181,
        strictPort: true,
        proxy: { '/api': { target, ws: true } }
    }
});

function toIntegrity(content: string | Uint8Array): string {
    return 'sha256-' + createHash('sha256').update(content).digest('base64');
}
