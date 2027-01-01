import { build, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import { createNarrowResendArmPlugin, toNarrowResendSetting } from './narrow-resend-arm-plugin.ts';
import { createServerEarlyArmPlugin } from './server-early-arm-plugin.ts';

/** When `ends-joining` hands over at the latest, as judged. */
export const NARROW_RESENDS_END_AFTER_MS = 8_000;
const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');

/** The trial's page with the product as `arm` has it, in a browser and on the bench alike. */
export function toEdgeTrialPageEntry(arm: EdgeTrialArm, narrowResendsEndAfterMs: number): BuildOptions {
    const narrowResend = toNarrowResendSetting(arm, narrowResendsEndAfterMs);
    return {
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        plugins: [
            ...(arm === 'today-server-early' ? [createServerEarlyArmPlugin()] : []),
            ...(narrowResend === undefined ? [] : [createNarrowResendArmPlugin(narrowResend)])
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
    narrowResendsEndAfterMs = NARROW_RESENDS_END_AFTER_MS
): Promise<string> {
    return await bundleBrowserScript({ ...toEdgeTrialPageEntry(arm, narrowResendsEndAfterMs), format: 'esm' });
}
