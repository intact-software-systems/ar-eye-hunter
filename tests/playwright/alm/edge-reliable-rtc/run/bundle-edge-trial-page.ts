import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import { createFallbackArmPlugin, resolveFallbackArm } from './fallback-arm-plugin.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

/** The trial's page with the source of `arm`, in a browser and on the bench alike. */
export function toEdgeTrialPageEntry(arm: EdgeTrialArm): BuildOptions {
    const fallbackArm = resolveFallbackArm(arm);
    return {
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        plugins: fallbackArm === undefined ? [] : [createFallbackArmPlugin(fallbackArm)]
    };
}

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

export async function bundleEdgeTrialPage(arm: EdgeTrialArm): Promise<string> {
    return await bundleBrowserScript({ ...toEdgeTrialPageEntry(arm), format: 'esm' });
}
