import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import studio from '../creature/vite.config.ts';

const root = import.meta.dirname;
export default defineConfig({
    ...studio,
    root,
    base: '/',
    plugins: [{
        name: 'sketchbook-entry',
        apply: 'build',
        generateBundle: {
            order: 'post',
            handler(_, bundle) {
                const index = bundle['index.html'];
                if (index?.type !== 'asset') {
                    throw new Error('Missing sketchbook entry');
                }
                this.emitFile({ type: 'asset', fileName: 'sketchbook.html', source: index.source });
            }
        }
    }, studio.plugins],
    build: {
        ...studio.build,
        outDir: '../../../tmp/pencil-build',
        rolldownOptions: {
            ...studio.build?.rolldownOptions,
            input: { index: resolve(root, 'index.html'), worker: resolve(root, 'sketch/worker.ts') }
        }
    }
});
