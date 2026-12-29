import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { pageBundleAlias } from '../../../packages/shared-web/page-bundle/page-bundle-alias.ts';

const root = import.meta.dirname;
export default defineConfig({
    root,
    base: '/creature/',
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared': resolve(root, '../../../packages/shared'),
            '@shared-web': resolve(root, '../../../packages/shared-web'),
            '@shared-graph': resolve(root, '../../../packages/shared-graph')
        }
    },
    build: {
        outDir: '../../../tmp/creature-build',
        target: 'es2022',
        rolldownOptions: {
            input: { index: resolve(root, 'index.html'), worker: resolve(root, 'worker.ts') },
            output: { entryFileNames: (chunk) => chunk.name === 'worker' ? 'worker.js' : 'assets/[name]-[hash].js' }
        }
    },
    plugins: [{
        name: 'creature-install',
        apply: 'build',
        generateBundle: {
            order: 'post',
            handler(_, bundle) {
                const worker = bundle['worker.js'];
                if (worker?.type !== 'chunk' || !bundle['index.html']) {
                    throw new Error('Missing creature entry');
                }
                const assets = Object.values(bundle).filter((file) => file !== worker).map((file) => {
                    const bytes = file.type === 'asset' ? file.source : file.code;
                    return [file.fileName, 'sha256-' + createHash('sha256').update(bytes).digest('base64')];
                });
                const manifest = JSON.stringify(assets);
                const version = createHash('sha256').update(manifest).update(worker.code).digest('hex');
                worker.code = 'const studioFiles=' + manifest + ', studioVersion="' + version + '";\n' + worker.code;
            }
        }
    }]
});
