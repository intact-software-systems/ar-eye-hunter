import { resolve } from 'node:path';

import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export default defineConfig({
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared': resolve(import.meta.dirname, '../../packages/shared')
        }
    },
    server: {
        port: 5282,
        strictPort: true,
        fs: {
            allow: [
                resolve(import.meta.dirname, 'src'),
                resolve(import.meta.dirname, 'trivia.ts'),
                resolve(import.meta.dirname, 'index.html'),
                resolve(import.meta.dirname, '../../node_modules')
            ]
        }
    }
});
