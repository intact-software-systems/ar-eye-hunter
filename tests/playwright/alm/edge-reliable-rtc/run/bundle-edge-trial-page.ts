import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

export const EDGE_TRIAL_PAGE_ENTRY: BuildOptions = {
    entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts']
};

/** One script of `entry` and all it imports, for a browser. */
export async function bundleBrowserScript(entry: BuildOptions): Promise<string> {
    const { outputFiles } = await build({
        absWorkingDir: REPOSITORY_ROOT,
        tsconfig: join(REPOSITORY_ROOT, 'tsconfig.json'),
        bundle: true,
        platform: 'browser',
        target: 'es2022',
        logLevel: 'error',
        ...entry,
        write: false
    });
    return outputFiles[0]!.text;
}

export async function bundleEdgeTrialPage(): Promise<string> {
    return await bundleBrowserScript({ ...EDGE_TRIAL_PAGE_ENTRY, format: 'esm' });
}
