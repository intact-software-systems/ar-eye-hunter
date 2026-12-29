import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { proxyPageSettings } from '../../scripts/proxy-page-settings.ts';

import { attachNightDisplay } from './server/attach-night-display.ts';

const target = process.env.GAME_NIGHT_API_TARGET ?? 'http://127.0.0.1:18481';
export default defineConfig({
    cacheDir: '../../tmp/game-night-vite',
    plugins: [react(), {
        name: 'game-night-settings',
        configureServer(server) {
            proxyPageSettings(server, target);
            attachNightDisplay(server.httpServer, target);
        },
        configurePreviewServer(server) {
            proxyPageSettings(server, target);
            attachNightDisplay(server.httpServer, target);
        }
    }],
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
        port: 5481,
        strictPort: true,
        proxy: { '/api': { target, ws: true } }
    }
});
