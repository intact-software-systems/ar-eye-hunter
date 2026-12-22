import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { attachTables } from './server/attach-tables.ts';
const target = process.env.TABLE_API_TARGET ?? 'http://127.0.0.1:8080';
export default defineConfig({
    plugins: [react(), {
        name: 'table-play',
        configureServer(server) {
            attachTables(server.httpServer, target);
        },
        configurePreviewServer(server) {
            attachTables(server.httpServer, target);
        }
    }],
    resolve: {
        alias: Object.fromEntries(
            ['shared', 'shared-web', 'shared-graph'].map(
                (name) => ['@' + name, fileURLToPath(new URL('../../packages/' + name, import.meta.url))]
            )
        )
    },
    server: {
        port: 5181,
        strictPort: true,
        proxy: { '/api': { target, ws: true } }
    }
});
