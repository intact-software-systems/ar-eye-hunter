import { describe, expect, it } from 'vitest';

import type { EdgeTrialSettlement } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeJointTrialFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-joint-trial-figures.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS,
    TRIAL_STARTED_AT_MS
} from '../edge-trial-run-fixture.ts';

const DATA_TYPE_ID = 'edge.trial.data.v1';
const SLOW_PAGE = {
    name: 'c',
    shareOfPairs: 0.6,
    linksBefore: {},
    linksAfter: {},
    slowedAtMs: TRIAL_STARTED_AT_MS + 15_000,
    freedAtMs: TRIAL_STARTED_AT_MS + 45_000
};

function toReceipt(afterMs: number, way: EdgeTrialParticipant['receipts'][number]['way'] = 'rtc', key = 'a-1') {
    return { key, atMs: TRIAL_SENT_AT_MS + afterMs, way };
}

function toHandOver(reason: string, afterMs: number) {
    return { atMs: TRIAL_SENT_AT_MS + afterMs, reason, unconfirmed: [] };
}

function toFigures(participants: readonly EdgeTrialParticipant[], observed: Partial<EdgeTrialRun> = {}) {
    return computeJointTrialFigures(createTrialRun(participants, observed), undefined);
}

describe('the truth of one run', () => {
    it('counts a player who got nothing as missed and its sender as wrongly told, and says who and which copies', () => {
        const { figures, cases } = toFigures([
            createTrialParticipant('a', {
                sends: [createTrialSend()],
                framesSent: [
                    { frameId: 'message-a-1', keys: ['a-1'], toSessionId: 'c', atMs: TRIAL_SENT_AT_MS + 5, unsentBytes: 0 }
                ]
            }),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c')
        ]);

        expect(figures.truth).toMatchObject({ pairs: 2, missed: 1, wronglyAcknowledged: 1 });
        expect(figures.shareLaterThan['15s']).toBe(0.5);
        expect(figures.p99Ms).toBe('never');
        expect(cases.map(({ kind }) => kind)).toEqual(['missed', 'wrongly-acknowledged']);
        expect(cases[0]).toMatchObject({
            key: 'a-1',
            sender: 'a',
            state: 'acknowledged',
            endedAfterMs: 100,
            players: [{ name: 'c', joinedAfterMs: -30_000, leftAfterMs: undefined, got: [] }],
            copies: [{ from: 'a', to: 'c', afterMs: 5, arrivedAfterMs: undefined }]
        });
    });

    it('counts a second copy that reached the application', () => {
        const { figures, cases } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })] }),
            createTrialParticipant('b', { receipts: [toReceipt(100), toReceipt(8_100, 'ws')] })
        ]);

        expect(figures.truth).toMatchObject({ pairs: 1, missed: 0, givenTwice: 1 });
        expect(cases).toMatchObject([
            { kind: 'given-twice', players: [{ name: 'b', got: [{ afterMs: 100, way: 'rtc' }, { afterMs: 8_100, way: 'ws' }] }] }
        ]);
    });

    it('counts a wrong undelivered of a room that stayed', () => {
        const { figures } = toFigures([
            createTrialParticipant('a', {
                sends: [createTrialSend({ state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + 30_000 })]
            }),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c', { receipts: [toReceipt(100)] })
        ]);

        expect(figures.truth)
            .toMatchObject({ undeliveredThoughAllHadItAndStayed: 1, undeliveredThoughAllHadItOneLeft: 0 });
    });

    it('counts acknowledged apart when only a player who left has no record of the message', () => {
        const { figures, cases } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()] }),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c', { leftAtMs: TRIAL_SENT_AT_MS - 40, leftBy: 'closed-tab' })
        ]);

        expect(figures.truth).toMatchObject({ pairs: 1, missed: 0, wronglyAcknowledged: 0, acknowledgedThoughALeaverLacksIt: 1 });
        expect(cases[0]!.players).toMatchObject([{ name: 'c', leftAfterMs: -40, leftBy: 'closed-tab' }]);
    });

    it('counts who stayed without the message of a sender that left, and no pair of it', () => {
        const { figures } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()], leftAtMs: TRIAL_SENT_AT_MS + 50 }),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c'),
            createTrialParticipant('d', { sends: [createTrialSend({ key: 'd-1', audience: ['b'] })] })
        ]);

        expect(figures.lostToALeaver).toBe(1);
        expect(figures.truth.pairs).toBe(1);
    });
});

describe('a wrong undelivered in a room that somebody left', () => {
    const FAILED = { state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + 30_000 };
    const toConfirmed = (
        sessionId: string,
        afterMs: number,
        copy: Partial<EdgeTrialSettlement> = {}
    ): EdgeTrialSettlement => ({
        atMs: TRIAL_SENT_AT_MS + afterMs,
        msgId: 'message-a-1',
        carrier: 'rtc',
        kind: 'acknowledgement',
        confirmed: [sessionId],
        complete: false,
        ...copy
    });
    const toTruth = (sender: Partial<EdgeTrialParticipant>, leftAfterMs = 200) =>
        toFigures([
            createTrialParticipant('a', sender),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c', { receipts: [toReceipt(100)], leftAtMs: TRIAL_SENT_AT_MS + leftAfterMs })
        ]).figures.truth;
    const REAL = { undeliveredThoughAllHadItAndStayed: 1, undeliveredThoughAllHadItOneLeft: 0 };
    const APART = { undeliveredThoughAllHadItAndStayed: 0, undeliveredThoughAllHadItOneLeft: 1 };

    it('stands apart when anybody on the list had left before the sender was told, whoever was unconfirmed', () => {
        const sends = [createTrialSend(FAILED)];

        expect(toTruth({ sends })).toMatchObject(APART);
        expect(toTruth({ sends, settlements: [toConfirmed('c', 150)] })).toMatchObject(APART);
        expect(toTruth({ sends, settlements: [toConfirmed('b', 150)] })).toMatchObject(APART);
        expect(toTruth({ sends: [createTrialSend({ ...FAILED, msgId: undefined, missing: ['b', 'c'] })] })).toMatchObject(APART);
    });

    it('is a case of its own when they left only after the sender was told', () => {
        expect(toTruth({ sends: [createTrialSend(FAILED)] }, 30_001)).toMatchObject(REAL);
    });

    it('is no wrong one, and told without a mark, where only a player who left lacks the message', () => {
        const { figures, cases } = toFigures([
            createTrialParticipant('a', {
                sends: [
                    createTrialSend({ ...FAILED, msgId: undefined, missing: ['c'] }),
                    createTrialSend({ ...FAILED, key: 'a-2', msgId: undefined, missing: ['b', 'c'] }),
                    createTrialSend({ ...FAILED, key: 'a-3', msgId: 'message-a-3' })
                ],
                // The server, which waited for the leaver, names the others only as the message runs out.
                settlements: [toConfirmed('b', 30_500, { msgId: 'message-a-3', carrier: 'ws' })]
            }),
            createTrialParticipant('b', {
                receipts: [toReceipt(100), toReceipt(100, 'rtc', 'a-2'), toReceipt(100, 'rtc', 'a-3')]
            }),
            createTrialParticipant('c', { leftAtMs: TRIAL_SENT_AT_MS + 200 })
        ]);

        expect(figures.undeliveredOnlyLeaversLackIt).toEqual({ count: 3, withAStayerUnconfirmed: 1 });
        expect(cases).toEqual([]);
    });
});

describe('a room with a slowed page', () => {
    it('keeps the pairs with that page apart, as recipient and as sender', () => {
        const { figures, cases } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend()] }),
            createTrialParticipant('b', { receipts: [toReceipt(100)] }),
            createTrialParticipant('c', { sends: [createTrialSend({ key: 'c-1', audience: ['a', 'b'] })] })
        ], { slowPage: SLOW_PAGE });

        expect(figures.truth).toMatchObject({ pairs: 1, missed: 0, wronglyAcknowledged: 0 });
        expect(figures.ofSlowedPage).toMatchObject({ name: 'c', shareOfPairs: 0.6, pairs: 3, missed: 3, wronglyAcknowledged: 2 });
        expect(figures.pairsLaterThan3s).toBe(0);
        expect(cases.every(({ isOfSlowedPage }) => isOfSlowedPage)).toBe(true);
    });

    it('puts a wrong undelivered aside when only the slowed page had not confirmed, as the two ends name it', () => {
        const toCases = (missing: readonly string[]) =>
            toFigures([
                createTrialParticipant('a', {
                    sends: [createTrialSend({ msgId: undefined, state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + 30_000, missing })]
                }),
                createTrialParticipant('b', { receipts: [toReceipt(100, 'first-copy')] }),
                createTrialParticipant('c', { receipts: [toReceipt(9_000, 'ws')] })
            ], { slowPage: SLOW_PAGE }).figures;

        expect(toCases(['c']).truth.undeliveredThoughAllHadItAndStayed).toBe(0);
        expect(toCases(['c']).ofSlowedPage!.undeliveredThoughAllHadItAndStayed).toBe(1);
        expect(toCases(['b', 'c']).truth.undeliveredThoughAllHadItAndStayed).toBe(1);
    });
});

describe('the hand-overs and resends of one run', () => {
    it('reads today\'s from the carrier: a wait, a first copy refused, and a resend refused', () => {
        const toTried = (msgId: string): EdgeTrialSettlement => ({
            atMs: TRIAL_SENT_AT_MS + 2_000,
            msgId,
            carrier: 'rtc',
            kind: 'attempt-settled',
            attemptId: 'x/ack-timeout%3A1%3Ay',
            outcome: 'sent'
        });
        const { figures } = toFigures([
            createTrialParticipant('a', {
                sends: [
                    createTrialSend({ key: 'a-1', msgId: 'm1', handedOver: toHandOver('receipt-exhausted', 8_000) }),
                    createTrialSend({ key: 'a-2', msgId: 'm2', handedOver: toHandOver('no-route', 15) }),
                    createTrialSend({ key: 'a-3', msgId: 'm3', handedOver: toHandOver('not-ready', 2_200) })
                ],
                settlements: [toTried('m1'), toTried('m3')]
            }),
            createTrialParticipant('b', { receipts: [toReceipt(100), toReceipt(300, 'rtc', 'a-3')] }),
            createTrialParticipant('c', { receipts: [toReceipt(100), toReceipt(2_190, 'ws', 'a-3')] })
        ]);

        expect(figures.resends).toEqual({
            afterWait: 2,
            afterRefusal: 0,
            mostOfOneMessage: 1,
            latestAfterSendMs: 2_000,
            latestAfterFirstCopyMs: undefined
        });
        expect(figures.handOvers).toMatchObject({
            count: 3,
            byReason: { 'receipt-exhausted': 1, 'no-route': 1, 'not-ready': 1 },
            afterWait: { count: 1, medianAfterMs: 8_000, needless: 1 },
            refusedAtOnce: { count: 1, medianAfterMs: 15, needless: 0 },
            // The server's own copy came before the note of the hand-over, and does not make it needless.
            refusedLater: { count: 1, medianAfterMs: 2_200, needless: 0 }
        });
    });

    it('reads those of the two ends from their ledger', () => {
        const { figures } = toFigures([
            createTrialParticipant('a', {
                sends: [
                    createTrialSend({ msgId: undefined, handedOver: toHandOver('unanswered', 1_500) }),
                    createTrialSend({ key: 'a-2', msgId: undefined, handedOver: toHandOver('first-copy-refused', 12) }),
                    createTrialSend({ key: 'a-3', msgId: undefined, handedOver: toHandOver('resend-refused', 8_000) })
                ],
                resends: [500, 760, 1_010].map((afterMs) => ({ key: 'a-3', atMs: TRIAL_SENT_AT_MS + afterMs, owed: ['b'], waitsOver: undefined }))
            }),
            createTrialParticipant('b', { receipts: [toReceipt(100, 'first-copy')] }),
            createTrialParticipant('c', { leftAtMs: TRIAL_SENT_AT_MS + 1_000 })
        ], { input: { ...createTrialRun([]).input, maxResends: 1 } });

        expect(figures.resends).toMatchObject({ afterWait: 1, afterRefusal: 2 });
        expect(figures.handOvers).toMatchObject({
            afterWait: { count: 1, needless: 0, onlyForLeavers: 1 },
            refusedAtOnce: { count: 1 },
            refusedLater: { count: 1 }
        });
    });
});

describe('a message told complete after the time at which M2Plus and Edge end', () => {
    it('is counted from its first copy, for every way', () => {
        const framesSent = ['a-1', 'a-2', 'a-3'].map((key) => ({
            frameId: key,
            keys: [key],
            toSessionId: 'b',
            atMs: TRIAL_SENT_AT_MS + 1_000,
            unsentBytes: 0
        }));
        const toEnded = (key: string, state: string, afterFirstCopyMs: number) =>
            createTrialSend({ key, state, audience: ['b'], endedAtMs: TRIAL_SENT_AT_MS + 1_000 + afterFirstCopyMs });
        const { figures } = toFigures([
            createTrialParticipant('a', {
                sends: [toEnded('a-1', 'acknowledged', 16_500), toEnded('a-2', 'acknowledged', 16_501), toEnded('a-3', 'failed', 18_000)],
                framesSent
            }),
            createTrialParticipant('b')
        ]);

        expect(figures.acknowledgedLaterThan16500Ms).toBe(1);
    });

    it('counts neither a sender that left nor what the slowed page alone held up, as the truth of the room does', () => {
        const toLate = (key: string, audience: readonly string[], confirmedInTime: readonly string[]) => ({
            sends: [createTrialSend({ key, msgId: key, audience, endedAtMs: TRIAL_SENT_AT_MS + 17_000 })],
            framesSent: [{ frameId: key, keys: [key], toSessionId: 'b', atMs: TRIAL_SENT_AT_MS, unsentBytes: 0 }],
            settlements: [
                { atMs: TRIAL_SENT_AT_MS + 900, confirmed: confirmedInTime, complete: false },
                { atMs: TRIAL_SENT_AT_MS + 17_000, confirmed: audience, complete: true }
            ].map((receipt) => ({ ...receipt, msgId: key, carrier: 'rtc', kind: 'acknowledgement' } as const))
        });
        const participants = [
            createTrialParticipant('a', toLate('a-1', ['b', 's'], ['b'])),
            createTrialParticipant('b', toLate('b-1', ['a', 's'], [])),
            createTrialParticipant('c', { ...toLate('c-1', ['a'], []), leftAtMs: TRIAL_SENT_AT_MS + 17_500 }),
            createTrialParticipant('s', toLate('s-1', ['a', 'b'], []))
        ];
        const count = (run: Parameters<typeof toFigures>[1]) => toFigures(participants, run).figures.acknowledgedLaterThan16500Ms;
        const input = { ...createTrialRun([]).input, pairStayMs: 31_000 };

        expect(count({ input })).toBe(3);
        expect(count({ input, slowPage: { ...SLOW_PAGE, name: 's' } })).toBe(1);
    });
});

describe('the resends of a way with more than one', () => {
    it('tells the retries of a refused copy from the resends after a wait, a refused first copy among them', () => {
        const resends = [[250, 0], [1_000, 1], [1_250, 1], [3_000, 2]].map(([afterMs, waitsOver]) => ({
            key: 'a-1',
            atMs: TRIAL_SENT_AT_MS + afterMs!,
            owed: ['b'],
            waitsOver
        }));
        const { figures } = toFigures(
            [createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })], resends }), createTrialParticipant('b')],
            { input: { ...createTrialRun([]).input, maxResends: 8 } }
        );

        expect(figures.resends).toMatchObject({ afterWait: 2, afterRefusal: 2, mostOfOneMessage: 2, latestAfterSendMs: 3_000 });
    });

    it('counts a resend that went as a message of its own', () => {
        const narrowResends = [{ atMs: TRIAL_SENT_AT_MS + 2_000, msgId: 'message-a-1', resendMsgId: 'resend', recipients: ['b'] }];
        const { figures } = toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })], narrowResends }),
            createTrialParticipant('b')
        ]);

        expect(figures.resends).toMatchObject({ afterWait: 1, afterRefusal: 0, latestAfterSendMs: 2_000 });
    });
});

describe('the price of one run', () => {
    it('counts the confirmations of the two ends into the busiest page, with that page\'s own processor share', () => {
        const { figures } = toFigures([
            createTrialParticipant('a', {
                sends: [createTrialSend({ audience: ['b'] })],
                sentFrames: { [DATA_TYPE_ID]: { frames: 1, bytes: 700 } },
                taskMs: 45_000
            }),
            createTrialParticipant('b', {
                receipts: [toReceipt(100, 'first-copy')],
                sentFrames: {
                    [DATA_TYPE_ID]: { frames: 1, bytes: 500 },
                    'edge.trial.confirmation.v1': { frames: 1, bytes: 300 },
                    'other.v1': { frames: 9, bytes: 9_000 }
                }
            })
        ]);

        expect(figures.busiestPage).toEqual({
            name: 'b',
            bytesPerMessage: 800,
            bytesPerMessageWithoutSetting: 800,
            processorShare: 0.1,
            largestProcessorShare: 0.5
        });
    });

    it('counts the rows inserted from the note nearest to the start of the sending, by table', () => {
        const toNote = (afterMs: number, inbox: number, store: number) => ({
            atMs: TRIAL_STARTED_AT_MS + afterMs,
            rows: [{ relname: 'inbox', n_tup_ins: inbox }, { relname: 'store', n_tup_ins: store }]
        });
        const { figures } = computeJointTrialFigures(
            createTrialRun([
                createTrialParticipant('a', {
                    sends: [createTrialSend({ audience: ['b'] }), createTrialSend({ key: 'a-2', audience: ['b'] })]
                }),
                createTrialParticipant('b')
            ]),
            [toNote(-6_000, 1, 1), toNote(-1_000, 10, 4), toNote(4_000, 12, 4), toNote(120_000, 20, 4)]
        );

        expect(figures.rows).toEqual({ insertedPerMessage: 5, insertedPerMessageByTable: { inbox: 5 } });
    });

    it('is collapsed with more than a thousand pairs later than 3 s, missed ones among them', () => {
        const toRoom = (count: number) =>
            toFigures([
                createTrialParticipant('a', {
                    sends: Array.from({ length: count }, (_, index) => createTrialSend({ key: `a-${index}`, audience: ['b'] }))
                }),
                createTrialParticipant('b', { receipts: [toReceipt(3_001, 'ws', 'a-0')] })
            ]).figures.isCollapsed;

        expect([toRoom(1_000), toRoom(1_001)]).toEqual([false, true]);
    });
});

describe('what voids a run of the joint trial', () => {
    const OPEN = '{"kind":"unroutable","reason":"circuit-open"}';
    const LIMITED = '{"kind":"refused","reason":"rate-limited"}';
    const { input } = createTrialRun([]);
    const WITH_SERVER = { input: { ...input, arm: 'today-fallback' as const } };
    const toHandedOver = (reason: string, observed: Partial<EdgeTrialRun>) =>
        toFigures([
            createTrialParticipant('a', { sends: [createTrialSend({ handedOver: toHandOver(reason, 1) })] }),
            createTrialParticipant('b', { receipts: [toReceipt(20, 'ws')] }),
            createTrialParticipant('c', { receipts: [toReceipt(20, 'ws')] })
        ], observed).figures.voidReasons;
    const toRefused = (refusal: string, observed: Partial<EdgeTrialRun>) =>
        toFigures([createTrialParticipant('a', { refusals: { [refusal]: 1 } })], observed).figures.voidReasons;

    it('tells a full channel and voids nothing for it, since the ways do not record it alike', () => {
        const congested = { '{"kind":"refused","reason":"congested"}': 2 };
        const { figures } = toFigures([createTrialParticipant('a', { refusals: congested })]);

        expect(figures).toMatchObject({ voidReasons: [], refusals: congested });
    });

    it('voids today\'s arms for a leg that the rate limit or an open circuit sent to the server, as it voids the two ends', () => {
        const withServer = { ...input, arm: 'ends-joining' as const, repair: { ...input.repair, handOverAfterMs: 8_000 } };

        expect(toHandedOver('rate-limited', WITH_SERVER)).toEqual(['1 message(s) handed over as rate-limited']);
        expect(toHandedOver('circuit-open', WITH_SERVER)).toEqual(['1 message(s) handed over as circuit-open']);
        expect(toHandedOver('no-route', WITH_SERVER)).toEqual([]);
        expect(toRefused(OPEN, { input: withServer })).toEqual([OPEN]);
    });

    it('voids nothing for an open circuit in a room without the server, and still a rate refusal', () => {
        for (const arm of ['today', 'ends-joining'] as const) {
            const withoutServer = { input: { ...input, arm } };

            expect([toRefused(OPEN, withoutServer), toHandedOver('circuit-open', withoutServer)]).toEqual([[], []]);
            expect(toRefused(LIMITED, withoutServer)).toEqual([LIMITED]);
        }
    });

    it('tells a refused confirmation of the two ends and voids nothing for it, since today\'s are not noted', () => {
        const limited = { '{"kind":"unroutable","reason":"rate-limited"}': 3 };
        const { figures } = toFigures([createTrialParticipant('a', { confirmationRefusals: limited })]);

        expect(figures).toMatchObject({ voidReasons: [], refusals: {}, confirmationRefusals: limited });
    });

    it('voids a run for a rate refusal', () => {
        expect(toRefused(LIMITED, WITH_SERVER)).toEqual([LIMITED]);
    });
});

describe('the connections to the server that ended', () => {
    it('tells whose ended, by whom, and how long the page was without one', () => {
        const { figures } = toFigures([
            createTrialParticipant('a'),
            createTrialParticipant('c', {
                serverConnections: [
                    {
                        openedAtMs: TRIAL_STARTED_AT_MS - 9_000,
                        closedByPage: undefined,
                        end: { atMs: TRIAL_STARTED_AT_MS + 77_000, code: 1006, reason: '', wasClean: false }
                    },
                    { openedAtMs: TRIAL_STARTED_AT_MS + 79_000, closedByPage: undefined, end: undefined }
                ]
            })
        ], { slowPage: SLOW_PAGE });

        expect(figures.serverConnectionEnds).toEqual([{
            page: 'c',
            isOfSlowedPage: true,
            endedAtMs: 77_000,
            code: 1006,
            reason: '',
            closedByPage: false,
            withoutConnectionMs: 2_000
        }]);
    });
});
