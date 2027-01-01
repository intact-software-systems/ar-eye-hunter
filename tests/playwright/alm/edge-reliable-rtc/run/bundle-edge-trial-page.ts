import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

import type { NarrowResendSetting } from '../../../../../packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';
import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import { createNarrowResendPlugin, createNoNarrowResendPlugin } from './narrow-resend-plugin.ts';
import { createServerEarlyArmPlugin } from './server-early-arm-plugin.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

/** The trial's page with the product as `arm` and `narrowResend` have it, in a browser and on the bench alike. */
export function toEdgeTrialPageEntry(
    arm: EdgeTrialArm,
    narrowResend: NarrowResendSetting | undefined
): BuildOptions {
    return {
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        plugins: [
            ...(arm === 'today-server-early' ? [createServerEarlyArmPlugin()] : []),
            narrowResend === undefined ? createNoNarrowResendPlugin() : createNarrowResendPlugin(narrowResend)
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

export async function bundleEdgeTrialPage(
    arm: EdgeTrialArm,
    narrowResend: NarrowResendSetting | undefined
): Promise<string> {
    return await bundleBrowserScript({ ...toEdgeTrialPageEntry(arm, narrowResend), format: 'esm' });
}
