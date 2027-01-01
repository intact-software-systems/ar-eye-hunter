import { describe, expect, it } from 'vitest';

import type {
    EdgeTrialRoomView,
    EdgeTrialSettlement
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeHeldFirstCopyFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-held-first-copies.ts';
import { computeEdgeTrialMessageOutcomes } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS
} from '../edge-trial-run-fixture.ts';

type View = Partial<Omit<EdgeTrialRoomView, 'atMs'>> & { readonly afterMs: number; };

const NOT_READY = { kind: 'attempt-settled', outcome: 'not-ready', attemptId: 'row' } as const;

function toSettlement(afterMs: number, fact: Pick<EdgeTrialSettlement, 'kind'> & Partial<EdgeTrialSettlement>): EdgeTrialSettlement {
    return { atMs: TRIAL_SENT_AT_MS + afterMs, msgId: 'message-a-1', carrier: 'rtc', ...fact };
}

function toObservation(views: readonly View[]): Partial<EdgeTrialParticipant> {
    const roomViews = views.map(({ afterMs, ...view }): EdgeTrialRoomView => ({
        atMs: TRIAL_SENT_AT_MS + afterMs,
        layoutVersion: undefined,
        nextHopsBySessionId: {},
        readyPeerIds: [],
        ...view
    }));
    return { linkObservation: { roomViews, hops: [], deadLinkReportsAtMs: [], probeSends: [], probeReceipts: [] } };
}

interface Held {
    readonly settlements: readonly EdgeTrialSettlement[];
    readonly views?: readonly View[];
    readonly sender?: Partial<EdgeTrialParticipant>;
    readonly neighbour?: Partial<EdgeTrialParticipant>;
}

function toFigures({ settlements, views, sender, neighbour }: Held) {
    const run = createTrialRun([
        createTrialParticipant('a', {
            sends: [createTrialSend({ state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + 30_000 })],
            settlements,
            ...(views && toObservation(views)),
            ...sender
        }),
        createTrialParticipant('b', { receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 2_100, way: 'rtc' }], ...neighbour }),
        createTrialParticipant('c')
    ]);
    return computeHeldFirstCopyFigures(run, computeEdgeTrialMessageOutcomes(run));
}

const PLACED = { layoutVersion: 2, nextHopsBySessionId: { a: ['b'] } };

describe('a message whose first copy the page held', () => {
    it('is told with its pairs, how long it was held, and when a way opened', () => {
        const settlements = [
            toSettlement(5, NOT_READY),
            toSettlement(1_005, NOT_READY),
            toSettlement(2_000, { kind: 'attempt-started', attemptId: 'copy' })
        ];
        const framesSent = [{ frameId: 'f', keys: ['a-1'], toSessionId: 'b', atMs: TRIAL_SENT_AT_MS + 2_010, unsentBytes: 0 }];
        const views = [{ afterMs: -500 }, { afterMs: 900, ...PLACED }, { afterMs: 1_950, ...PLACED, readyPeerIds: ['b'] }];

        expect(toFigures({ settlements, views, sender: { framesSent } })).toEqual({
            messages: 1,
            pairs: 2,
            arrived: 1,
            neverLeft: 0,
            neverLeftDespiteAWay: 0,
            held: [{ key: 'a-1', pairs: 2, arrived: 1, heldForMs: 2_000, firstCopyAfterMs: 2_010, wayAfterMs: 1_950 }]
        });
    });

    it('is told apart when it ended without having left, and again when a way was there', () => {
        const settlements = [toSettlement(5, NOT_READY)];

        expect(toFigures({ settlements, views: [{ afterMs: -500, ...PLACED }] })).toMatchObject({
            neverLeft: 1,
            neverLeftDespiteAWay: 0,
            held: [{ heldForMs: 30_000, firstCopyAfterMs: undefined, wayAfterMs: undefined }]
        });
        expect(toFigures({ settlements, views: [{ afterMs: -500, ...PLACED, readyPeerIds: ['b'] }, { afterMs: 10 }] })).toMatchObject({
            neverLeft: 1,
            neverLeftDespiteAWay: 1,
            held: [{ wayAfterMs: 0 }]
        });
    });

    it('had a way also when the copy waited on for the link of a layout that had come', () => {
        const settlements = [toSettlement(5, NOT_READY), toSettlement(1_000, { kind: 'attempt-started', attemptId: 'copy' })];

        expect(toFigures({ settlements, views: [{ afterMs: 900, ...PLACED }, { afterMs: 4_000, ...PLACED, readyPeerIds: ['b'] }] }))
            .toMatchObject({ neverLeftDespiteAWay: 1, held: [{ heldForMs: 1_000, wayAfterMs: 4_000 }] });
    });

    it('had no way over a link to a next hop that had left, to a page that is none, or after its end', () => {
        const settlements = [toSettlement(5, NOT_READY)];
        const open = [{ afterMs: 100, ...PLACED, readyPeerIds: ['b'] }];

        expect(toFigures({ settlements, views: open, neighbour: { leftAtMs: TRIAL_SENT_AT_MS + 50 } }).neverLeftDespiteAWay).toBe(0);
        expect(toFigures({ settlements, views: [{ afterMs: 100, ...PLACED, readyPeerIds: ['c'] }] }).neverLeftDespiteAWay).toBe(0);
        expect(toFigures({ settlements, views: [{ ...open[0]!, afterMs: 30_001 }] }).neverLeftDespiteAWay).toBe(0);
    });

    it('is none when a copy was tried before it had to wait, or when its sender left', () => {
        const waiting = [toSettlement(5, { kind: 'attempt-started', attemptId: 'copy' }), toSettlement(6, { ...NOT_READY, attemptId: 'copy' })];

        expect(toFigures({ settlements: waiting }).messages).toBe(0);
        expect(toFigures({ settlements: [toSettlement(5, NOT_READY)], sender: { leftAtMs: TRIAL_SENT_AT_MS + 3_000 } }).messages).toBe(0);
    });
});
