import path from 'node:path';
import { defineConfig } from 'vite';

import { toPageBuildDefine } from '../../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../../packages/shared-web/page-bundle/page-bundle-alias.ts';

import { readBuildCommit } from './read-build-commit.ts';

const packages = path.resolve(import.meta.dirname, '../../../packages');

export default defineConfig({
    root: import.meta.dirname,
    define: {
        ...toPageBuildDefine(process.env),
        __TRIAL_BUILT_FROM__: JSON.stringify(readBuildCommit(path.resolve(import.meta.dirname, '../../..')))
    },
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-web': `${packages}/shared-web`,
            '@shared-graph': `${packages}/shared-graph`,
            '@shared': `${packages}/shared`
        }
    },
    build: { outDir: process.env.TRIAL_DIST, emptyOutDir: true, target: 'es2023', minify: false }
});
