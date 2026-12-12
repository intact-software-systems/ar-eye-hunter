import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

const proxy = {
    '/api': { target: process.env.FJORDFALL_API_TARGET || 'http://127.0.0.1:18189', changeOrigin: true, ws: true }
};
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
        proxy
    },
    preview: { proxy },
    build: { target: 'es2023' }
});
