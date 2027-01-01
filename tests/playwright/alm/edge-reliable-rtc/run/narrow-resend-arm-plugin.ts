import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';

import type { NarrowResendSetting } from '../../../../../packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';
import type { EdgeTrialArm } from '../edge-trial-contract.ts';

const SETTING_PATH = /narrow-resend-setting\.ts$/;
const NO_VALUE = 'NARROW_RESEND: NarrowResendSetting | undefined = undefined;';

/** M resends at today's times, M2 at those of `ends-joining` as it was judged. */
export function toNarrowResendSetting(arm: EdgeTrialArm, endsAfterMs: number): NarrowResendSetting | undefined {
    switch (arm) {
        case 'today-narrow-resend':
            return { wait: undefined };
        case 'today-narrow-resend-early':
            return { wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs } };
        default:
            return undefined;
    }
}

/** The product ships without the value, so the pages of the arms that resend narrowly are bundled with their own. */
export function createNarrowResendArmPlugin(setting: NarrowResendSetting): Plugin {
    return {
        name: 'narrow-resend-arm',
        setup: ({ onLoad }) => {
            onLoad({ filter: SETTING_PATH }, async ({ path }) => ({
                contents: toNarrowlyResendingProduct(await readFile(path, 'utf8'), setting),
                loader: 'ts'
            }));
        }
    };
}

export function toNarrowlyResendingProduct(source: string, setting: NarrowResendSetting): string {
    if (!source.includes(NO_VALUE)) {
        throw new Error('The product does not state the narrow resend where the trial sets it.');
    }
    return source.replace(NO_VALUE, `NARROW_RESEND: NarrowResendSetting | undefined = ${JSON.stringify(setting)};`);
}
