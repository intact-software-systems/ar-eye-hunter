import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { createPageHeadersPlugin } from '../../scripts/page-headers/create-page-headers-plugin.ts';
import { proxyPageSettings } from '../../scripts/proxy-page-settings.ts';

import { attachTournamentStorage } from './server/persistence/attach-tournament-storage.ts';

const nearby = process.env.VITE_TABLE_NEARBY === 'true';
const target = process.env.TABLE_API_TARGET ?? 'http://127.0.0.1:8080';
/** The page's Worker relays API calls, and a relayed call has no network, so nearby requests go to the API directly. */
const nearbyApi = nearby ? target : undefined;

export default defineConfig({
    define: { 'import.meta.env.TABLE_NEARBY_API': JSON.stringify(nearbyApi ?? '') },
    plugins: [
        react(),
        createPageHeadersPlugin({
            camera: true,
            compilesSchemas: false,
            unpacksTextures: false,
            directApi: nearbyApi
        }),
        {
            name: 'table-nearby-address',
            config(_config, { command }) {
                if (command === 'build' && nearby && !process.env.TABLE_API_TARGET) {
                    throw new Error(
                        'Set TABLE_API_TARGET to the API address that players can reach. A page built with ' +
                            'VITE_TABLE_NEARBY=true asks that address directly.'
                    );
                }
            }
        },
        {
            name: 'table-play',
            configureServer(server) {
                proxyPageSettings(server, target);
                attachTournamentStorage(server.httpServer, target);
                server.middlewares.use('/src/install/table-worker.ts', (_request, response, next) => {
                    response.setHeader('Service-Worker-Allowed', '/');
                    next();
                });
            },
            configurePreviewServer(server) {
                proxyPageSettings(server, target);
                attachTournamentStorage(server.httpServer, target);
            }
        },
        {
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
                        /^[a-z0-9-]+\.(webp|png|svg|webmanifest)$/.test(name)
                    ) {
                        assets[name === 'index.html' ? '/' : '/' + name] = toIntegrity(readFileSync(join(dir, name)));
                    }
                }
                const version = toIntegrity(JSON.stringify(assets));
                const manifest = JSON.stringify({ version, assets });
                const worker = join(dir, 'table-worker.js');
                writeFileSync(worker, 'const tableRelease=' + manifest + ';\n' + readFileSync(worker, 'utf8'));
            }
        }
    ],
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
