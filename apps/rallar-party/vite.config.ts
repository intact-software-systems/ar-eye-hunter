import { resolve } from 'node:path';

import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { proxyPageSettings } from '../../scripts/proxy-page-settings.ts';

const target = process.env.PARTY_API_TARGET ?? 'http://127.0.0.1:18282';

export default defineConfig({
    plugins: [{
        name: 'party-settings',
        configureServer(server) {
            proxyPageSettings(server, target);
        },
        configurePreviewServer(server) {
            proxyPageSettings(server, target);
        }
    }],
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
        proxy: { '/api': { target, ws: true } },
        fs: {
            allow: [
                resolve(import.meta.dirname, '../../packages/shared-web'),
                resolve(import.meta.dirname, '../../packages/shared-react'),
                resolve(import.meta.dirname, '../../packages/shared-graph'),
                resolve(import.meta.dirname, '../../packages/shared'),
                resolve(import.meta.dirname, 'src'),
                resolve(import.meta.dirname, 'trivia.ts'),
                resolve(import.meta.dirname, 'beacon-course.ts'),
                resolve(import.meta.dirname, 'beacon-protocol.ts'),
                resolve(import.meta.dirname, 'compute-beacon-heat.ts'),
                resolve(import.meta.dirname, 'sketch.ts'),
                resolve(import.meta.dirname, 'public-description.ts'),
                resolve(import.meta.dirname, 'index.html'),
                resolve(import.meta.dirname, '../../node_modules')
            ]
        }
    }
});
