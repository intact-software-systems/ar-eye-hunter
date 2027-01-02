import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export const devPort = 5381;

export default defineConfig({
    build: { rolldownOptions: { input: ['index.html', 'watch.html'] } },
    resolve: {
        alias: {
            ...pageBundleAlias,
            ...Object.fromEntries(
                ['shared', 'shared-react', 'shared-graph', 'shared-web'].map(
                    (name) => ['@' + name, fileURLToPath(new URL('../../packages/' + name, import.meta.url))]
                )
            )
        }
    },
    server: { port: devPort, strictPort: true, proxy: { '/api': { target: 'http://127.0.0.1:18381', ws: true } } }
});
