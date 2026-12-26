import { describe, expect, it } from 'vitest';

import { computeClosedLinkFigures } from '../../../../../tests/playwright/alm/edge-reliable-rtc/closed-link/compute-closed-link-figures.ts';
import type {
    EdgeTrialHop,
    EdgeTrialLinkObservation
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

const CLOSED_AT_MS = TRIAL_SENT_AT_MS;
const RELEASED_AT_MS = CLOSED_AT_MS + 60_000;
const NAMES_LINK = { x: ['r', 's'], r: ['x'], s: ['x'] };
const DROPS_LINK = { x: ['s'], r: ['s'], s: ['x', 'r'] };

describe('the figures of a run that closed the link between x and r', () => {
    it('proves the link closed by the frames that crossed it, and tells when each end stopped to use it', () => {
        const figures = computeFigures({
            x: {
                roomViews: [toView(-10_000, 1, ['r', 's']), toView(5_200, 1, ['s']), toView(61_000, 1, ['r', 's'])],
                hops: [toHop(-50, 'sent'), toHop(3_000, 'sent')]
            },
            r: {
                roomViews: [toView(-10_000, 1, ['x']), toView(5_300, 1, []), toView(61_200, 1, ['x'])],
                hops: [toHop(-40, 'received')]
            }
        });

        expect(figures).toMatchObject({
            framesReceivedOverClosedLink: 0,
            framesSentIntoClosedLink: 1,
            noticedAfterMs: [5_200, 5_300],
            usableAgainAfterMs: 61_200,
            leftLayoutAfterMs: undefined
        });
    });

    it('counts the time in which an end takes the closed link for open again', () => {
        const figures = computeFigures({
            x: { roomViews: [toView(-10_000, 1, ['r']), toView(5_000, 1, []), toView(20_000, 1, ['r']), toView(23_000, 1, [])] },
            r: { roomViews: [toView(-10_000, 1, ['x']), toView(4_000, 1, [])] }
        });

        expect(figures.takenForOpenMs).toEqual([8_000, 4_000]);
        expect(figures.usableAgainAfterMs).toBeUndefined();
    });

    it('tells when a new layout stopped naming the link, and not when a page held none for a moment', () => {
        const figures = computeFigures({
            x: {
                roomViews: [
                    toView(-10_000, 1, ['r', 's']),
                    { ...toView(9_000, undefined, ['s']), nextHopsBySessionId: {} },
                    toView(9_500, 2, ['s'], DROPS_LINK)
                ]
            },
            r: { roomViews: [toView(-10_000, 1, ['x']), toView(9_600, 2, ['s'], DROPS_LINK)] }
        });

        expect(figures.leftLayoutAfterMs).toBe(9_600);
        expect(figures.layoutChanges).toBe(1);
    });

    it('measures the probe\'s outage from the first lost position to the next one that arrived', () => {
        const probeSends = Array.from({ length: 10 }, (_, index) => ({ number: index + 1, atMs: CLOSED_AT_MS - 200 + index * 100, toSessionId: 'r' }));
        const toAnotherPage = { number: 0, atMs: CLOSED_AT_MS - 5_000, toSessionId: 'x' };
        const arrived = [1, 2, 3, 7, 9, 10];
        const figures = computeFigures({
            s: { probeSends: [toAnotherPage, ...probeSends] },
            r: { probeReceipts: arrived.map((number) => ({ number, atMs: CLOSED_AT_MS - 295 + number * 100 })) }
        });

        expect(figures.probe).toEqual({
            sent: 10,
            lost: 4,
            lostBeforeClosing: 0,
            firstLostAfterMs: 100,
            lastLostAfterMs: 500,
            longestOutageMs: 300,
            lostWithEveryRepeat: 0
        });
    });

    it('does not take an earlier probe of another page, numbered alike, for the arrival of a lost position', () => {
        const figures = computeFigures({
            s: { probeSends: [{ number: 1, atMs: CLOSED_AT_MS + 100, toSessionId: 'r' }] },
            r: { probeReceipts: [{ number: 1, atMs: CLOSED_AT_MS - 4_000 }] }
        });

        expect(figures.probe).toMatchObject({ sent: 1, lost: 1 });
    });

    it('counts the lost positions of which the copies 2, 4 and 6 s later were lost as well', () => {
        const probeSends = Array.from({ length: 10 }, (_, index) => ({ number: index + 1, atMs: CLOSED_AT_MS + index * 1_000, toSessionId: 'r' }));
        const lostUpTo = (last: number) =>
            computeFigures({
                s: { probeSends },
                r: { probeReceipts: probeSends.filter(({ number }) => number > last) }
            }).probe.lostWithEveryRepeat;

        expect(lostUpTo(6)).toBe(0);
        expect(lostUpTo(8)).toBe(2);
        // The last six have no copy 6 s later, so nothing is known of them.
        expect(lostUpTo(10)).toBe(4);
    });

    it('judges the messages sent while the link was closed apart from the others', () => {
        const failed = { state: 'failed', audience: ['r'] };
        const figures = computeClosedLinkFigures(createTrialRun([
            createTrialParticipant('s', {
                linkObservation: createObservation({}),
                sends: [
                    createTrialSend({ key: 'before', atMs: CLOSED_AT_MS - 1_000, audience: ['r'] }),
                    createTrialSend({ ...failed, key: 'told-wrong', atMs: CLOSED_AT_MS + 1_000, endedAtMs: CLOSED_AT_MS + 9_000 }),
                    createTrialSend({ ...failed, key: 'lost', atMs: CLOSED_AT_MS + 2_000, endedAtMs: CLOSED_AT_MS + 10_000 })
                ]
            }),
            createTrialParticipant('x', { linkObservation: createObservation({}) }),
            createTrialParticipant('r', {
                linkObservation: createObservation({}),
                receipts: ['before', 'told-wrong'].map((key) => ({ key, atMs: CLOSED_AT_MS + 1_010, way: 'first-copy' as const }))
            })
        ], { closedLink: CLOSED_LINK }));

        expect(figures!.whileClosed).toEqual({ messages: 2, pairs: 2, missed: 1, late: 0, toldFailed: 2, falselyFailed: 1 });
        expect(figures!.otherwise).toEqual({ messages: 1, pairs: 1, missed: 0, late: 1, toldFailed: 0, falselyFailed: 0 });
    });

    it('reports the sends that an end refused for a full queue, as they void no round', () => {
        const congested = { '{"kind":"refused","reason":"congested"}': 2, '{"kind":"unroutable","reason":"no-route"}': 5 };
        const participants = ['s', 'x', 'r'].map((sessionId) =>
            createTrialParticipant(sessionId, { linkObservation: createObservation({}), refusals: sessionId === 'r' ? {} : congested })
        );

        expect(computeClosedLinkFigures(createTrialRun(participants, { closedLink: CLOSED_LINK }))!.congestedSendsAtEnds).toBe(2);
    });

    it('has none for a run that closed no link', () => {
        expect(computeClosedLinkFigures(createTrialRun([]))).toBeUndefined();
    });
});

const CLOSED_LINK = {
    effect: { link: ['x', 'r'], pathPairs: [{ from: 's', to: 'r' }], deadEndPairs: [{ from: 's', to: 'r' }] },
    probePair: { from: 's', to: 'r' },
    closedAtMs: CLOSED_AT_MS,
    releasedAtMs: RELEASED_AT_MS
} as const;

function computeFigures(observed: Readonly<Partial<Record<'s' | 'x' | 'r', Partial<EdgeTrialLinkObservation>>>>) {
    return computeClosedLinkFigures(createTrialRun(
        (['s', 'x', 'r'] as const).map((sessionId) => createTrialParticipant(sessionId, { linkObservation: createObservation(observed[sessionId] ?? {}) })),
        { closedLink: CLOSED_LINK }
    ))!;
}

function createObservation(observed: Partial<EdgeTrialLinkObservation>): EdgeTrialLinkObservation {
    return { roomViews: [], hops: [], deadLinkReportsAtMs: [], probeSends: [], probeReceipts: [], ...observed };
}

function toView(
    afterMs: number,
    layoutVersion: number | undefined,
    readyPeerIds: readonly string[],
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>> = NAMES_LINK
) {
    return { atMs: CLOSED_AT_MS + afterMs, layoutVersion, readyPeerIds, nextHopsBySessionId };
}

function toHop(afterMs: number, direction: EdgeTrialHop['direction']): EdgeTrialHop {
    return {
        atMs: CLOSED_AT_MS + afterMs,
        direction,
        typeId: 'edge.trial.data.v1',
        messageId: 'message',
        originSessionId: 's',
        fromSessionId: 'x',
        toSessionId: 'r',
        onlyRecipient: 'r',
        key: 'a-1'
    };
}
