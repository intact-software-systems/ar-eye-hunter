import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { defineConfig, type Rolldown } from 'vite';

import { createGameAssetPlugin } from '../../scripts/prepare-game-assets/create-game-asset-plugin.ts';

const proxy = {
    '/api': { target: process.env.FJORDFALL_API_TARGET || 'http://127.0.0.1:18189', changeOrigin: true, ws: true }
};

export default defineConfig({
    plugins: [react(), createGameAssetPlugin(import.meta.dirname), {
        name: 'fjordfall-offline',
        apply: 'build',
        // Vite rewrites dynamic import preloads during generateBundle. Hash the final bytes.
        generateBundle: {
            order: 'post',
            handler(_, bundle) {
                writeOfflineManifest(bundle);
            }
        }
    }],
    resolve: {
        alias: Object.fromEntries(
            ['shared', 'shared-web', 'shared-graph'].map(
                (name) => ['@' + name, path.resolve(import.meta.dirname, '../../packages', name)]
            )
        )
    },
    server: {
        port: 5181,
        strictPort: true,
        proxy
    },
    preview: { proxy },
    build: {
        target: 'es2023',
        rolldownOptions: {
            input: { index: 'index.html', offline: 'offline.ts' },
            output: { entryFileNames: (entry) => entry.name === 'offline' ? 'offline.js' : 'assets/[name]-[hash].js' }
        }
    }
});

function writeOfflineManifest(bundle: Rolldown.OutputBundle) {
    const worker = bundle['offline.js'];
    const html = bundle['index.html'];
    if (worker?.type !== 'chunk' || html?.type !== 'asset') {
        throw new Error('Missing Fjordfall build entry');
    }

    const files = Object.keys(bundle).filter((file) =>
        file === 'index.html' || file.startsWith('assets/') && !file.endsWith('.map')
    ).sort();
    const manifest = JSON.stringify(files.map((path) => {
        const file = bundle[path];
        const content = file.type === 'asset' ? file.source : file.code;
        return { path, integrity: 'sha256-' + createHash('sha256').update(content).digest('base64') };
    }));

    const version = createHash('sha256').update(manifest).update(worker.code).digest('hex');
    worker.code = 'const fjordfallAssets=' + manifest + ', fjordfallVersion=' + JSON.stringify(version) +
        ';\n' + worker.code;
}
