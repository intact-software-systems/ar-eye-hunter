import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';

import type { NarrowResendSetting } from '../../../../../packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';

/** Of today's arms alone, and told apart by their directories, since they send by the same arm. */
export const NARROW_RESEND_OPTIONS = {
    /** `today-times` is M, which resends after 2, 4 and 6 s as today. `early` is M2, with the waits of `ends-joining`. */
    'narrow-resend': { type: 'string', default: 'off' },
    /** Of `early` alone: the receipt ends at the latest this long after the send. As `ends-joining` hands over. */
    'narrow-ends-after': { type: 'string', default: '8000' }
} as const;

const SETTING_PATH = /narrow-resend-setting\.ts$/;
const OBSERVER_PATH = /observe-narrow-resends\.ts$/;
const NO_VALUE = 'NARROW_RESEND: NarrowResendSetting | undefined = undefined;';

export function toNarrowResendSetting(
    values: Readonly<Record<keyof typeof NARROW_RESEND_OPTIONS, string>>
): NarrowResendSetting | undefined {
    switch (values['narrow-resend']) {
        case 'off':
            return undefined;
        case 'today-times':
            return { wait: undefined };
        case 'early':
            return {
                wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs: Number(values['narrow-ends-after']) }
            };
        default:
            throw new Error(`--narrow-resend is off, today-times or early, and not ${values['narrow-resend']}`);
    }
}

/** The product ships without the setting, so a page that resends narrowly is bundled with its own. */
export function createNarrowResendPlugin(setting: NarrowResendSetting): Plugin {
    return {
        name: 'narrow-resend',
        setup: ({ onLoad }) => {
            onLoad({ filter: SETTING_PATH }, async ({ path }) => ({
                contents: toNarrowlyResendingProduct(await readFile(path, 'utf8'), setting),
                loader: 'ts'
            }));
        }
    };
}

/** The product of the ways T and O does not have the resend, so a page that makes none does not look for it. */
export function createNoNarrowResendPlugin(): Plugin {
    return {
        name: 'no-narrow-resend',
        setup: ({ onLoad }) => {
            onLoad({ filter: OBSERVER_PATH }, () => ({
                contents: 'export const observeNarrowResends = () => [];',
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
