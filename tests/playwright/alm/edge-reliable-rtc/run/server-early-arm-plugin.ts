import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';

const RESENDS_PATH = /fallback-leg-max-receipt-resends\.ts$/;
const NO_VALUE = 'FALLBACK_LEG_MAX_RECEIPT_RESENDS: number | undefined = undefined;';

/** The product ships without the value, so the page of `today-server-early` is bundled with its own: no resend over RTC. */
export function createServerEarlyArmPlugin(): Plugin {
    return {
        name: 'server-early-arm',
        setup: ({ onLoad }) => {
            onLoad({ filter: RESENDS_PATH }, async ({ path }) => ({
                contents: toFallbackLegWithoutResends(await readFile(path, 'utf8')),
                loader: 'ts'
            }));
        }
    };
}

export function toFallbackLegWithoutResends(source: string): string {
    if (!source.includes(NO_VALUE)) {
        throw new Error('The product does not state the resends of a leg with a fallback where the trial sets them.');
    }
    return source.replace(NO_VALUE, 'FALLBACK_LEG_MAX_RECEIPT_RESENDS: number | undefined = 0;');
}
