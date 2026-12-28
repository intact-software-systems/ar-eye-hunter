import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { readPublicGames } from '../../scripts/public-apps/read-public-games.ts';

const publicDir = join(import.meta.dirname, '.artifacts', 'artwork');
const unavailable = process.env.ARENA_UNAVAILABLE_APPS?.split(',') ?? [];

export default defineConfig({
    publicDir,
    define: { __GAMES__: JSON.stringify(readPublicGames(publicDir, unavailable)) },
    plugins: [react()],
    resolve: { alias: pageBundleAlias },
    server: { port: 5384, strictPort: true }
});
