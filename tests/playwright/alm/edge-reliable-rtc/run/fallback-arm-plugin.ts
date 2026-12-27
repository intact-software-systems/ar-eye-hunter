import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';

/** What sets an arm with a fallback apart from the product as it stands on this branch. */
export interface FallbackArm {
    /** How often the RTC leg resends before the server gets the message; the message's own number is three. */
    readonly resends: number;
    /**
     * Whom the server's copy names: every recipient, or those that had not confirmed to the sender, the latter as the
     * product does or also on a topic that the server stores.
     */
    readonly handsOverTo: 'whole-room' | 'missing-recipients' | 'missing-recipients-everywhere';
}

const PLANNER_PATH = /to-al-outbound-fallback-carrier-planner\.ts$/;
const RESENDS = /(const FALLBACK_LEG_MAX_RECEIPT_RESENDS = )\d+;/;
const AUDIENCE_PATH = /al-frozen-multicast-audience\.ts$/;
const MISSING_RECIPIENTS =
    'const recipientPeerIds = frozen.recipientPeerIds.filter((peerId) => !confirmedPeerIds.includes(peerId));';

const LIVE_ONLY_PATH = /is-rallar-server-ws-live-only-message\.ts$/;
const LIVE_ONLY = 'return fanouts.length > 0 && fanouts.every((fanout) => fanout === \'live-only\');';

export function resolveFallbackArm(arm: EdgeTrialArm): FallbackArm | undefined {
    switch (arm) {
        case 'today-fallback':
            return { resends: 3, handsOverTo: 'whole-room' };
        case 'early-fallback':
            return { resends: 1, handsOverTo: 'whole-room' };
        case 'deadline-fallback':
            return { resends: 0, handsOverTo: 'whole-room' };
        case 'today-missing':
            return { resends: 3, handsOverTo: 'missing-recipients' };
        case 'today-missing-everywhere':
            return { resends: 3, handsOverTo: 'missing-recipients-everywhere' };
        case 'early-missing':
            return { resends: 1, handsOverTo: 'missing-recipients' };
        default:
            return undefined;
    }
}

/** The product has no setting for either, so the trial bundles one page an arm with the source of that arm. */
export function createFallbackArmPlugin({ resends, handsOverTo }: FallbackArm): Plugin {
    return {
        name: 'fallback-arm',
        setup: ({ onLoad }) => {
            onLoad({ filter: PLANNER_PATH }, async ({ path }) => ({
                contents: toPlannerWithResends(await readFile(path, 'utf8'), resends),
                loader: 'ts'
            }));
            if (handsOverTo === 'missing-recipients-everywhere') {
                onLoad({ filter: LIVE_ONLY_PATH }, async ({ path }) => ({
                    contents: toNoStoredTopics(await readFile(path, 'utf8')),
                    loader: 'ts'
                }));
            }
            if (handsOverTo === 'whole-room') {
                onLoad({ filter: AUDIENCE_PATH }, async ({ path }) => ({
                    contents: toWholeRoomAudience(await readFile(path, 'utf8')),
                    loader: 'ts'
                }));
            }
        }
    };
}

export function toPlannerWithResends(source: string, resends: number): string {
    if (!RESENDS.test(source)) {
        throw new Error('The fallback planner does not state its resends where the trial sets them.');
    }
    return source.replace(RESENDS, `$1${resends};`);
}

/** Nobody is taken off the audience, so the server gets the message as RTC admitted it, as it does on `main`. */
export function toWholeRoomAudience(source: string): string {
    if (!source.includes(MISSING_RECIPIENTS)) {
        throw new Error('The hand-over does not take the confirmed recipients off where the trial undoes it.');
    }
    return source.replace(MISSING_RECIPIENTS, 'const recipientPeerIds = frozen.recipientPeerIds;');
}

/** Every topic reads as live only, so none keeps the whole room for being stored. */
export function toNoStoredTopics(source: string): string {
    if (!source.includes(LIVE_ONLY)) {
        throw new Error('The topic rule does not state its answer where the trial undoes it.');
    }
    return source.replace(LIVE_ONLY, 'return fanouts.length > 0;');
}
