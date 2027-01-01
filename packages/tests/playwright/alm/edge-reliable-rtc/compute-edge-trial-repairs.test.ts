import { describe, expect, it } from 'vitest';

import type { EdgeTrialArrivalWay } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeEdgeTrialRepairs } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-repairs.ts';
import type { EdgeTrialParticipant } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS
} from './edge-trial-run-fixture.ts';

/** `a>b` 10 ms after the send, and its arrival; an undefined arrival is a frame its link lost. */
interface TracedHop {
    readonly frameId: string;
    readonly key: string;
    readonly hop: string;
    readonly sentAfterMs: number;
    readonly arrivedAfterMs: number | undefined;
}

const HEALTHY_MESSAGE: readonly TracedHop[] = [
    { frameId: 'f1', key: 'a-1', hop: 'a>b', sentAfterMs: 0, arrivedAfterMs: 40 },
    { frameId: 'f1', key: 'a-1', hop: 'b>c', sentAfterMs: 50, arrivedAfterMs: 90 }
];
const HEALTHY_RECEIPTS = { b: ['a-1', 40, 'first-copy'], c: ['a-1', 90, 'first-copy'] } as const;

describe('the repairs of an edge trial run, in a room where a reaches c through b', () => {
    it('are none when each first copy arrived', () => {
        expect(computeRepairs(HEALTHY_MESSAGE, { b: [HEALTHY_RECEIPTS.b], c: [HEALTHY_RECEIPTS.c] })).toMatchObject({
            repairs: [],
            hopFrames: 2,
            hopFramesLost: 0,
            hopDelaysMs: [40, 40]
        });
    });

    it('name who made a repair, how far the recipient is from the sender, and the link that lost the first copy', () => {
        const repairs = computeRepairs([
            ...HEALTHY_MESSAGE,
            { frameId: 'f2', key: 'a-2', hop: 'a>b', sentAfterMs: 1_000, arrivedAfterMs: 1_040 },
            { frameId: 'f2', key: 'a-2', hop: 'b>c', sentAfterMs: 1_050, arrivedAfterMs: undefined },
            { frameId: 'lent', key: 'a-2', hop: 'b>c', sentAfterMs: 1_500, arrivedAfterMs: 1_540 }
        ], {
            b: [HEALTHY_RECEIPTS.b, ['a-2', 1_040, 'first-copy']],
            c: [HEALTHY_RECEIPTS.c, ['a-2', 1_540, 'cache']]
        });

        expect(repairs.repairs).toEqual([
            { key: 'a-2', recipientId: 'c', way: 'cache', arrivedAfterMs: 540, hops: 2, firstCopy: 'lost-on-its-last-link' }
        ]);
        expect(repairs.hopFramesLost).toBe(1);
    });

    it('do not blame a link beside the way for a first copy that stopped before its last link', () => {
        const repairs = computeRepairs([
            { frameId: 'f1', key: 'a-1', hop: 'a>b', sentAfterMs: 0, arrivedAfterMs: undefined },
            { frameId: 'lent', key: 'a-1', hop: 'b>c', sentAfterMs: 500, arrivedAfterMs: 540 }
        ], { b: [], c: [['a-1', 540, 'cache']] });

        expect(repairs.repairs).toMatchObject([{ recipientId: 'c', firstCopy: 'stopped-before-its-last-link' }]);
    });

    it('tell a first copy no carrier took from one that stopped at a page on the way', () => {
        const repairs = computeRepairs([
            ...HEALTHY_MESSAGE,
            { frameId: 'f2', key: 'a-2', hop: 'a>b', sentAfterMs: 1_000, arrivedAfterMs: 1_040 },
            { frameId: 'r2', key: 'a-2', hop: 'a>b', sentAfterMs: 3_000, arrivedAfterMs: 3_040 },
            { frameId: 'r2', key: 'a-2', hop: 'b>c', sentAfterMs: 3_050, arrivedAfterMs: 3_090 },
            { frameId: 'r3', key: 'a-3', hop: 'a>b', sentAfterMs: 4_000, arrivedAfterMs: 4_040 }
        ], {
            b: [HEALTHY_RECEIPTS.b, ['a-2', 1_040, 'first-copy'], ['a-3', 4_040, 'resend']],
            c: [HEALTHY_RECEIPTS.c, ['a-2', 3_090, 'resend']]
        }, [{ key: 'a-2', afterMs: 3_000, owed: ['c'] }, { key: 'a-3', afterMs: 4_000, owed: ['b', 'c'] }]);

        expect(repairs.repairs).toEqual([
            { key: 'a-2', recipientId: 'c', way: 'resend', arrivedAfterMs: 2_090, hops: 2, firstCopy: 'stopped-before-its-last-link' },
            { key: 'a-3', recipientId: 'b', way: 'resend', arrivedAfterMs: 2_040, hops: 1, firstCopy: 'never-left' }
        ]);
    });

    it('call a resend needless for a recipient that had the message, or got it by another way', () => {
        const repairs = computeRepairs([
            { frameId: 'f1', key: 'a-1', hop: 'a>b', sentAfterMs: 0, arrivedAfterMs: 40 },
            { frameId: 'f1', key: 'a-1', hop: 'b>c', sentAfterMs: 50, arrivedAfterMs: 2_500 }
        ], {
            b: [HEALTHY_RECEIPTS.b],
            c: [['a-1', 2_500, 'first-copy']]
        }, [{ key: 'a-1', afterMs: 2_000, owed: ['b', 'c'] }]);

        expect(repairs.resendsOwed).toEqual({ 'had-it': 1, 'came-another-way': 1, 'repaired-by-it': 0, 'not-repaired': 0 });
    });
});

function computeRepairs(
    hops: readonly TracedHop[],
    receipts: Readonly<Record<'b' | 'c', readonly (readonly [string, number, EdgeTrialArrivalWay])[]>>,
    resends: readonly { readonly key: string; readonly afterMs: number; readonly owed: readonly string[]; }[] = []
) {
    const toParticipant = (id: string, observed: Partial<EdgeTrialParticipant>) =>
        createTrialParticipant(id, {
            framesSent: hops.filter(({ hop }) => hop.startsWith(`${id}>`)).map(({ frameId, key, hop, sentAfterMs }) => ({
                frameId,
                keys: [key],
                toSessionId: hop.slice(2),
                atMs: TRIAL_SENT_AT_MS + sentAfterMs,
                unsentBytes: 0
            })),
            framesArrived: hops.flatMap(({ frameId, hop, arrivedAfterMs }) =>
                hop.endsWith(`>${id}`) && arrivedAfterMs !== undefined
                    ? [{ frameId, atMs: TRIAL_SENT_AT_MS + arrivedAfterMs, fromSessionId: hop.slice(0, 1) }]
                    : []
            ),
            ...observed
        });
    const toReceipts = (of: 'b' | 'c') => receipts[of].map(([key, afterMs, way]) => ({ key, atMs: TRIAL_SENT_AT_MS + afterMs, way }));
    const keys = [...new Set(hops.map(({ key }) => key))];
    return computeEdgeTrialRepairs(createTrialRun([
        toParticipant('a', {
            sends: keys.map((key, index) => createTrialSend({ key, atMs: TRIAL_SENT_AT_MS + index * 1_000 })),
            resends: resends.map(({ key, afterMs, owed }) => ({ key, atMs: TRIAL_SENT_AT_MS + afterMs, owed, waitsOver: undefined }))
        }),
        toParticipant('b', { receipts: toReceipts('b') }),
        toParticipant('c', { receipts: toReceipts('c') })
    ]));
}
