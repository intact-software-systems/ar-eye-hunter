import path from 'node:path';
import { defineConfig } from 'vite';

const packages = path.resolve(import.meta.dirname, '../../../../../packages');

export default defineConfig({
    root: import.meta.dirname,
    resolve: {
        alias: {
            '@shared-web': path.join(packages, 'shared-web'),
            '@shared-graph': path.join(packages, 'shared-graph'),
            '@shared': path.join(packages, 'shared')
        }
    },
    build: {
        target: 'es2023',
        outDir: path.resolve(import.meta.dirname, '../../../../../tmp/perf/wire/room-page'),
        emptyOutDir: true
    }
});
