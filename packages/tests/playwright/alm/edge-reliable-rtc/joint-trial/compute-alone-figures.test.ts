import { describe, expect, it } from 'vitest';

import type { EdgeTrialRoomView } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeAloneFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-alone-figures.ts';
import type { EdgeTrialParticipant } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS,
    TRIAL_STARTED_AT_MS
} from '../edge-trial-run-fixture.ts';

type Arm = 'today' | 'ends-joining';
type Way = EdgeTrialParticipant['receipts'][number]['way'];

const ROWS = [
    { atMs: TRIAL_STARTED_AT_MS, rows: [{ relname: 'AdmissionRecord', n_tup_ins: 10 }] },
    { atMs: TRIAL_STARTED_AT_MS + 90_000, rows: [{ relname: 'AdmissionRecord', n_tup_ins: 13 }] }
];

function toReceipt(afterMs: number, way: Way = 'rtc') {
    return { key: 'a-1', atMs: TRIAL_SENT_AT_MS + afterMs, way };
}

/** Whom the page could send to, from each time after the send on. */
function toLinks(...views: readonly (readonly [afterMs: number, readyPeerIds: readonly string[]])[]) {
    const roomViews = views.map(([afterMs, readyPeerIds]): EdgeTrialRoomView => ({
        atMs: TRIAL_SENT_AT_MS + afterMs,
        layoutVersion: 1,
        nextHopsBySessionId: {},
        readyPeerIds
    }));
    return { linkObservation: { roomViews, hops: [], deadLinkReportsAtMs: [], probeSends: [], probeReceipts: [] } };
}

function toFigures(participants: readonly EdgeTrialParticipant[], arm: Arm = 'today') {
    const run = createTrialRun(participants);
    return computeAloneFigures({ ...run, input: { ...run.input, arm } }, ROWS);
}

describe('the players that a message reached without the server', () => {
    it('are told by the time it took, up to the end of the message', () => {
        const audience = ['b', 'c', 'd', 'e', 'f'];
        const { reach } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ audience })] }),
            ...[900, 7_000, 18_000, 29_000].map((afterMs, index) => createTrialParticipant(audience[index]!, { receipts: [toReceipt(afterMs)] })),
            createTrialParticipant('f')
        ]);

        expect(reach).toEqual({ pairs: 5, within1s: 0.2, within3s: 0.2, within8s: 0.4, within18s: 0.6, byTheEnd: 0.8 });
    });
});

describe('a pair without a way between its two players', () => {
    const toPairs = (links: Readonly<Record<'a' | 'b' | 'c', readonly (readonly [number, readonly string[]])[]>>, c = {}) => {
        const { reach, withoutWay, reachWithAWay } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()], ...toLinks(...links.a) }),
            createTrialParticipant('b', { receipts: [toReceipt(100)], ...toLinks(...links.b) }),
            createTrialParticipant('c', { ...toLinks(...links.c), ...c })
        ]);
        return { withoutWay, shares: [reach.byTheEnd, reachWithAWay?.byTheEnd] };
    };

    it('is counted apart, and the shares are told without it too', () => {
        expect(toPairs({ a: [[-9_000, ['b']]], b: [[-9_000, ['a']]], c: [] })).toEqual({
            withoutWay: { pairs: 1, arrivedAllTheSame: 0 },
            shares: [0.5, 1]
        });
    });

    it('is none when another page could pass the message on, even if its link opened after the first had closed', () => {
        const a = [[-9_000, ['b']], [5_000, []]] as const;

        expect(toPairs({ a, b: [[-9_000, []], [20_000, ['c']]], c: [] }).withoutWay?.pairs).toBe(0);
    });

    it('is one when the links were open in the wrong order, or only once the message had ended', () => {
        const late = [[-9_000, []], [5_000, ['b']]] as const;

        expect(toPairs({ a: late, b: [[-9_000, ['c']], [4_000, []]], c: [] }).withoutWay?.pairs).toBe(1);
        expect(toPairs({ a: late, b: [[-9_000, []], [30_001, ['c']]], c: [] }).withoutWay?.pairs).toBe(1);
    });

    it('is none when the message arrived, which shows that the records miss a link', () => {
        const arrived = { receipts: [toReceipt(300)] };

        expect(toPairs({ a: [[-9_000, ['b']]], b: [], c: [] }, arrived)).toEqual({
            withoutWay: { pairs: 0, arrivedAllTheSame: 1 },
            shares: [1, 1]
        });
    });

    it('does not count a link to a page that had left', () => {
        const figures = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ audience: ['c'] })], ...toLinks([-9_000, ['b']]) }),
            createTrialParticipant('b', { leftAtMs: TRIAL_SENT_AT_MS - 1_000, ...toLinks([-9_000, ['c']]) }),
            createTrialParticipant('c', toLinks())
        ]);

        expect(figures.withoutWay?.pairs).toBe(1);
    });

    it('is not told of a run that did not observe its links', () => {
        const figures = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })] }),
            createTrialParticipant('b')
        ]);

        expect([figures.withoutWay, figures.reachWithAWay]).toEqual([undefined, undefined]);
    });
});

describe('the retry of a refused first copy', () => {
    const toResend = (afterMs: number, waitsOver: number) => ({ key: 'a-1', atMs: TRIAL_SENT_AT_MS + afterMs, owed: ['b', 'c'], waitsOver });
    const toRefused = (resends: EdgeTrialParticipant['resends'], arm: Arm = 'ends-joining') =>
        toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()], resends }),
            createTrialParticipant('b', { receipts: [toReceipt(400, 'resend')] }),
            createTrialParticipant('c', { receipts: [toReceipt(900, 'resend')] })
        ], arm).refusedFirstCopies;

    it('counts the pairs that had the message before the first resend after a wait', () => {
        expect(toRefused([toResend(250, 0), toResend(800, 1)])).toEqual({ messages: 1, pairs: 2, beforeFirstWaitEnded: 1, broughtByRetry: 1 });
        expect(toRefused([toResend(250, 0), toResend(500, 0)])).toMatchObject({ pairs: 2, broughtByRetry: 2 });
    });

    it('counts none of a message whose first copy RTC took, and nothing for a way without the step', () => {
        expect(toRefused([toResend(800, 1), toResend(1_050, 1)])).toMatchObject({ messages: 0, pairs: 0 });
        expect(toRefused([], 'today')).toBeUndefined();
    });
});

describe('the load of a room without the server', () => {
    const webSocket = (sent: number, received: number) => {
        const nothing = { frames: 0, bytes: 0 };
        const toDirection = (frames: number) => ({ data: { frames, bytes: 0 }, confirmations: nothing, other: nothing });
        return { sent: toDirection(sent), received: toDirection(received) };
    };
    const SENT_FRAMES = { 'edge.trial.data.v1': { frames: 1, bytes: 600 }, 'al.control.ack.v3': { frames: 1, bytes: 200 }, other: { frames: 1, bytes: 9 } };

    it('spreads the data and confirmation bytes of all pages over each player that got a message, a leaver too', () => {
        const { rtcBytesPerDelivery } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()], sentFrames: SENT_FRAMES }),
            createTrialParticipant('b', { receipts: [toReceipt(100), toReceipt(200)], sentFrames: SENT_FRAMES }),
            createTrialParticipant('c', { receipts: [toReceipt(100)], leftAtMs: TRIAL_SENT_AT_MS + 500 })
        ]);

        expect(rtcBytesPerDelivery).toBe(800);
    });

    it('tells each room message that passed the server, unrounded, and the rows by table', () => {
        const { server, rows } = toFigures([
            createTrialParticipant('a', {
                sends: [createTrialSend()],
                webSocket: webSocket(1, 0)
            }),
            createTrialParticipant('b', { receipts: [toReceipt(100, 'ws')], webSocket: webSocket(0, 1) })
        ]);

        expect(server).toEqual({ copiesToServer: 1, copiesFromServer: 1, arrivalsFromServer: 1 });
        expect(rows?.insertedPerMessageByTable).toEqual({ AdmissionRecord: 3 });
    });
});
