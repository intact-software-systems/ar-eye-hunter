import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';

const PLANNER_PATH = /to-al-outbound-fallback-carrier-planner\.ts$/;
const RESENDS = /(const FALLBACK_LEG_MAX_RECEIPT_RESENDS = )\d+;/;

/** How often the RTC leg resends in each arm that has a fallback: `today-fallback` keeps the message's own three. */
export function resolveFallbackLegResends(arm: EdgeTrialArm): number | undefined {
    switch (arm) {
        case 'today-fallback':
            return 3;
        case 'early-fallback':
            return 1;
        case 'deadline-fallback':
            return 0;
        default:
            return undefined;
    }
}

/** The product has no setting for it, so the trial bundles one page an arm with the constant of that arm. */
export function createFallbackLegResendsPlugin(resends: number): Plugin {
    return {
        name: 'fallback-leg-resends',
        setup: ({ onLoad }) => {
            onLoad({ filter: PLANNER_PATH }, async ({ path }) => ({
                contents: toPlannerWithResends(await readFile(path, 'utf8'), resends),
                loader: 'ts'
            }));
        }
    };
}

export function toPlannerWithResends(source: string, resends: number): string {
    if (!RESENDS.test(source)) {
        throw new Error('The fallback planner does not state its resends where the trial sets them.');
    }
    return source.replace(RESENDS, `$1${resends};`);
}
