import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { defineConfig, type Rolldown } from 'vite';

import type { ModelLevel } from '../../packages/game-assets/model-quality.ts';
import { createPageBuildPlugin } from '../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { createPageHeadersPlugin } from '../../scripts/page-headers/create-page-headers-plugin.ts';
import { createGameAssetPlugin } from '../../scripts/prepare-game-assets/create-game-asset-plugin.ts';

const proxy = {
    '/api': { target: process.env.FJORDFALL_API_TARGET || 'http://127.0.0.1:18189', changeOrigin: true, ws: true }
};

export default defineConfig({
    plugins: [
        react(),
        createPageBuildPlugin(process.env),
        createPageHeadersPlugin({ camera: false, compilesSchemas: true, unpacksTextures: true }),
        createGameAssetPlugin(import.meta.dirname),
        {
            name: 'fjordfall-offline',
            apply: 'build',
            // Vite rewrites dynamic import preloads during generateBundle. Hash the final bytes.
            generateBundle: {
                order: 'post',
                handler(_, bundle) {
                    inlineStartup(bundle);
                    const index = this.environment.config.define?.['import.meta.env.GAME_ASSET_FILES'];
                    writeOfflineManifest(bundle, JSON.parse(index));
                }
            }
        }
    ],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared': path.resolve(import.meta.dirname, '../../packages/shared'),
            '@shared-react': path.resolve(import.meta.dirname, '../../packages/shared-react'),
            '@shared-web': path.resolve(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': path.resolve(import.meta.dirname, '../../packages/shared-graph')
        }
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
            input: { index: 'index.html', offline: 'offline.ts', start: 'src/start.ts' },
            output: {
                entryFileNames: (entry) =>
                    entry.name === 'offline' || entry.name === 'start' ? '[name].js' : 'assets/[name]-[hash].js'
            }
        }
    }
});

function writeOfflineManifest(bundle: Rolldown.OutputBundle, models: Record<string, ModelLevel[]>): void {
    const worker = bundle['offline.js'];
    const html = bundle['index.html'];
    if (worker?.type !== 'chunk' || html?.type !== 'asset') {
        throw new Error('Missing Fjordfall build entry');
    }

    // ShoreLantern and LostLighthouse use levels 0–2. Low draws a light without a beacon model.
    const optional = new Set(
        [...models['fjord-alpine'], ...models['atlas-beacon'].slice(3)].map((level) => level.file)
    );
    const files = Object.keys(bundle).filter((file) =>
        file === 'index.html' ||
        file.startsWith('assets/') && !file.endsWith('.map') && !optional.has(file)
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

// Defer Vite's game scripts and styles until the first offline install has
// claimed the page. Keep the loader in the HTML so it needs no cached assets.
function inlineStartup(bundle: Rolldown.OutputBundle) {
    const start = bundle['start.js'];
    const html = bundle['index.html'];
    if (
        start?.type !== 'chunk' || start.imports.length || start.dynamicImports.length || /<\/script/i.test(start.code)
    ) {
        throw new Error('Missing standalone Fjordfall loader');
    }
    if (html?.type !== 'asset' || typeof html.source !== 'string' || !html.source.includes('</body>')) {
        throw new Error('Missing Fjordfall page body');
    }
    const tags =
        /<script type="module"[^>]*src="[^"]+"[^>]*><\/script>|<link rel="(?:stylesheet|modulepreload)"[^>]*>/g;
    const entries = html.source.match(tags);
    if (!entries?.some((tag) => tag.startsWith('<script')) || !entries.some((tag) => tag.includes('stylesheet'))) {
        throw new Error('Missing Fjordfall game assets');
    }
    const template = '<template id="fjordfall-game">' + entries.join('') + '</template>';
    const loader = '<script type="module">' + start.code + '</script>';
    html.source = html.source.replace(tags, '').replace('</body>', () => template + loader + '</body>');
    delete bundle['start.js'];
}
