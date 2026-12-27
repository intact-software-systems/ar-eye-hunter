import react from '@vitejs/plugin-react';
import path from 'node:path';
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
            '@ar-eye-hunter': path.resolve(directory, '../../packages/ar-eye-hunter'),
            '@shared-react': path.resolve(directory, '../../packages/shared-react'),
            '@shared-web': path.resolve(directory, '../../packages/shared-web'),
            '@shared-graph': path.resolve(directory, '../../packages/shared-graph'),
            '@shared': path.resolve(directory, '../../packages/shared')
        }
    },
    server: {
        port: 5174,
        strictPort: true,
        proxy: {
            '/api': {
                target: 'http://localhost:8080',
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
                    chunk.name === 'seat-alert-worker' ? 'seat-alert-worker.js' : 'assets/[name]-[hash].js'
            }
        }
    }
});
