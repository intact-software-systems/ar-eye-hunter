import react from '@vitejs/plugin-react';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { readPublicGames } from '../../scripts/public-apps/read-public-games.ts';
import { readWebTargets } from '../../scripts/public-apps/read-web-targets.ts';

import { appDirectory } from './app-directory.ts';
import { readAppCatalog } from './read-app-catalog.ts';

const artifacts = join(import.meta.dirname, '.artifacts');
mkdirSync(artifacts, { recursive: true });
const publicDir = mkdtempSync(join(artifacts, 'artwork-'));
process.once('exit', () => rmSync(publicDir, { recursive: true, force: true }));
const { entries, unclassified } = readAppCatalog(readWebTargets());
for (const key of unclassified) {
    console.warn('Unclassified app omitted from Arena', key);
}
const games = readPublicGames({ directory: publicDir, apps: entries });

export default defineConfig(({ mode }) => ({
    publicDir,
    appType: 'mpa',
    build: { rolldownOptions: { input: ['index.html', 'apps/index.html'] } },
    define: {
        __LOCAL_MATCHES__: mode === 'matches',
        __LOCAL_RELIC__: mode === 'relic' || mode === 'sources',
        __LOCAL_EYE__: mode === 'sources',
        __GAMES__: JSON.stringify(games)
    },
    plugins: [react(), appDirectory(entries, games)],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-react': join(import.meta.dirname, '../../packages/shared-react'),
            '@shared-web': join(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': join(import.meta.dirname, '../../packages/shared-graph'),
            '@shared': join(import.meta.dirname, '../../packages/shared')
        }
    },
    server: { port: 5384, strictPort: true },
    preview: mode === 'matches'
        ? {
            proxy: {
                '/rallar-cards/api/': matchProxy(18381),
                '/rallar-party/api/': matchProxy(18282)
            }
        }
        : {}
}));

function matchProxy(port: number) {
    return {
        target: 'http://127.0.0.1:' + port,
        changeOrigin: true,
        rewrite: (path: string) => path.slice(path.indexOf('/api/'))
    };
}
