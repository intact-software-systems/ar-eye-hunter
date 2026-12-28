import { resolve } from 'node:path';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { readLiveExample } from './read-live-example.ts';

export default defineConfig({
    appType: 'mpa',
    resolve: { alias: pageBundleAlias },
    server: { port: 5385 },
    build: {
        rolldownOptions: {
            input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'connect/index.html')]
        }
    },
    plugins: [{
        name: 'live-channel-excerpt',
        transformIndexHtml(html) {
            return html.replace('<!-- live-example -->', () => readLiveExample());
        }
    }]
});
