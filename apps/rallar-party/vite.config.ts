import { resolve } from 'node:path';

import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export default defineConfig({
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-web': resolve(import.meta.dirname, '../../packages/shared-web'),
            '@shared-graph': resolve(import.meta.dirname, '../../packages/shared-graph'),
            '@shared-react': resolve(import.meta.dirname, '../../packages/shared-react'),
            '@shared': resolve(import.meta.dirname, '../../packages/shared')
        }
    },
    server: {
        port: 5282,
        strictPort: true,
        proxy: { '/api': { target: process.env.PARTY_API_TARGET ?? 'http://127.0.0.1:18282', ws: true } },
        fs: {
            allow: [
                resolve(import.meta.dirname, '../../packages/shared-web'),
                resolve(import.meta.dirname, '../../packages/shared-react'),
                resolve(import.meta.dirname, '../../packages/shared-graph'),
                resolve(import.meta.dirname, '../../packages/shared'),
                resolve(import.meta.dirname, 'src'),
                resolve(import.meta.dirname, 'trivia.ts'),
                resolve(import.meta.dirname, 'public-description.ts'),
                resolve(import.meta.dirname, 'index.html'),
                resolve(import.meta.dirname, '../../node_modules')
            ]
        }
    }
});
