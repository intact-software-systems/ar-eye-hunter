import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: Object.fromEntries(
            ['shared', 'shared-web', 'shared-graph'].map(
                (name) => ['@' + name, fileURLToPath(new URL('../../packages/' + name, import.meta.url))]
            )
        )
    },
    server: {
        port: 5181,
        strictPort: true,
        proxy: { '/api': { target: process.env.TABLE_API_TARGET ?? 'http://127.0.0.1:8080', ws: true } }
    }
});
