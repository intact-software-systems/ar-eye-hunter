import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { toPageBuildDefine } from '../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { createGameAssetPlugin } from '../../scripts/prepare-game-assets/create-game-asset-plugin.ts';

const directory = import.meta.dirname;

export default defineConfig({
    define: toPageBuildDefine(process.env),
    plugins: [react(), createGameAssetPlugin(directory)],
    envPrefix: ['VITE_', 'API_'],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@relic-hunters': path.resolve(directory, '../../packages/relic-hunters'),
            '@shared-react': path.resolve(directory, '../../packages/shared-react'),
            '@shared-web': path.resolve(directory, '../../packages/shared-web'),
            '@shared-server': path.resolve(directory, '../../packages/shared-server'),
            '@shared-graph': path.resolve(directory, '../../packages/shared-graph'),
            '@shared': path.resolve(directory, '../../packages/shared')
        }
    },
    server: {
        port: 5175,
        strictPort: true,
        proxy: {
            '/api': {
                target: 'http://localhost:8090',
                changeOrigin: true,
                ws: true
            }
        }
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2023',
        rolldownOptions: {
            input: { app: 'index.html', 'seat-alert-worker': 'seat-alert-worker.js' },
            output: {
                entryFileNames: (chunk) =>
                    chunk.name === 'seat-alert-worker' ? 'seat-alert-worker.js' : 'assets/[name]-[hash].js',
                manualChunks(id) {
                    if (id.includes('@babylonjs/core')) {
                        return 'babylon';
                    }
                    if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
                        return 'react';
                    }
                }
            }
        }
    }
});
