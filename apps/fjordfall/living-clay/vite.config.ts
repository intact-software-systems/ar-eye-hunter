import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import studio from '../creature/vite.config.ts';

const root = import.meta.dirname;
export default defineConfig({
    ...studio,
    root,
    base: '/',
    build: {
        ...studio.build,
        outDir: '../../../tmp/living-clay-build',
        rolldownOptions: {
            ...studio.build?.rolldownOptions,
            input: { index: resolve(root, 'index.html'), worker: resolve(root, '../creature/worker.ts') }
        }
    }
});
