import { build } from 'esbuild';
import path from 'node:path';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

const REPOSITORY = path.resolve(import.meta.dirname, '../..');

/** Bundles a page's entry file, a path from the repository's root, with the packages an app's page build takes. */
export async function bundlePageScript(entryPoint: string): Promise<string> {
    const result = await build({
        absWorkingDir: REPOSITORY,
        entryPoints: [entryPoint],
        tsconfig: path.join(REPOSITORY, 'tsconfig.json'),
        alias: pageBundleAlias,
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: false,
        keepNames: true,
        write: false,
        logLevel: 'silent'
    });
    return result.outputFiles[0]!.text;
}
