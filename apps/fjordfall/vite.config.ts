import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: Object.fromEntries(
            ['shared', 'shared-web', 'shared-graph'].map(
                (name) => ['@' + name, path.resolve(import.meta.dirname, '../../packages', name)]
            )
        )
    },
    server: {
        port: 5181,
        strictPort: true,
        proxy: { '/api': { target: 'http://localhost:8080', changeOrigin: true, ws: true } }
    },
    build: { target: 'es2023' }
});
