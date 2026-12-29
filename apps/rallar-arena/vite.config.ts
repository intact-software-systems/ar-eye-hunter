import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { readPublicGames } from '../../scripts/public-apps/read-public-games.ts';

const publicDir = join(import.meta.dirname, '.artifacts', 'artwork');
const local = process.env.ARENA_LOCAL_RELIC === 'true';
const publicMatches = process.env.ARENA_LOCAL_MATCHES === 'true';
const unavailable = process.env.ARENA_UNAVAILABLE_APPS ?? '';

export default defineConfig({
    publicDir,
    define: {
        __LOCAL_MATCHES__: JSON.stringify(publicMatches),
        __RELIC_SOURCE__: JSON.stringify(
            local ? 'local' : process.env.ARENA_RELIC_TOURNAMENTS === 'true' ? 'hosted' : 'off'
        ),
        __EYE_SOURCE__: JSON.stringify(
            process.env.ARENA_LOCAL_EYE === 'true'
                ? 'local'
                : process.env.ARENA_EYE_TOURNAMENTS === 'true'
                ? 'hosted'
                : 'off'
        ),
        __GAMES__: JSON.stringify(readPublicGames(publicDir, unavailable))
    },
    plugins: [react()],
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
    preview: publicMatches
        ? {
            proxy: {
                '/rallar-cards/api/': matchProxy(18381),
                '/rallar-party/api/': matchProxy(18282)
            }
        }
        : {}
});

function matchProxy(port: number) {
    return {
        target: 'http://127.0.0.1:' + port,
        changeOrigin: true,
        rewrite: (path: string) => path.slice(path.indexOf('/api/'))
    };
}
