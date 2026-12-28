import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { attachTournamentStorage } from './server/persistence/attach-tournament-storage.ts';

const target = process.env.TABLE_API_TARGET ?? 'http://127.0.0.1:8080';

export default defineConfig({
    plugins: [react(), {
        name: 'table-play',
        configureServer(server) {
            attachTournamentStorage(server.httpServer, target);
            server.middlewares.use('/src/install/table-worker.ts', (_request, response, next) => {
                response.setHeader('Service-Worker-Allowed', '/');
                next();
            });
        },
        configurePreviewServer(server) {
            attachTournamentStorage(server.httpServer, target);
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
