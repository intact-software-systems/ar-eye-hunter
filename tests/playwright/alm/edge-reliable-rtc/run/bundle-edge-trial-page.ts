import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

import { isEdgeDeliveryArm } from '../edge-trial-contract.ts';
import type { EdgeTrialRunInput } from './run-edge-trial.ts';
import { createServerEarlyArmPlugin } from './server-early-arm-plugin.ts';
import { createEdgeDeliveryPlugin, createNarrowResendPlugin } from './way-product-plugin.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

/** What of a run its page is bundled for. */
export type EdgeTrialPageProduct = Pick<EdgeTrialRunInput, 'arm' | 'narrowEndsAfterMs'>;

/** The trial's page with the product as the run has it, in a browser and on the bench alike. */
export function toEdgeTrialPageEntry({ arm, narrowEndsAfterMs }: EdgeTrialPageProduct): BuildOptions {
    return {
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        plugins: [
            ...(arm === 'today-server-early' ? [createServerEarlyArmPlugin()] : []),
            ...(isEdgeDeliveryArm(arm) ? [createEdgeDeliveryPlugin()] : []),
            ...(narrowEndsAfterMs === undefined ? [] : [createNarrowResendPlugin(narrowEndsAfterMs)])
        ]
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

export async function bundleEdgeTrialPage(product: EdgeTrialPageProduct): Promise<string> {
    return await bundleBrowserScript({ ...toEdgeTrialPageEntry(product), format: 'esm' });
}
