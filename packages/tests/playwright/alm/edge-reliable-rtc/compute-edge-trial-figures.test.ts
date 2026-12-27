import { describe, expect, it } from 'vitest';

import type { EdgeTrialSendRecord } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeEdgeTrialFigures } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-figures.ts';
import type { EdgeTrialParticipant } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS,
    TRIAL_STARTED_AT_MS
} from './edge-trial-run-fixture.ts';

/** One message from `a` to `b` and `c`: what each page saw of it, and what the figures say. */
interface JudgedMessage {
    readonly name: string;
    readonly send: Partial<EdgeTrialSendRecord>;
    /** After the send; undefined for a page that never got it. */
    readonly arrivedAfterMs: { readonly b: number | undefined; readonly c: number | undefined; };
    readonly sender?: Partial<EdgeTrialParticipant>;
    readonly recipientC?: Partial<EdgeTrialParticipant>;
    readonly expected: Partial<ReturnType<typeof computeEdgeTrialFigures>>;
}

const FAILED_AFTER_BUDGET = { state: 'failed', endedAtMs: TRIAL_SENT_AT_MS + 8_050 };
const NOTHING_WRONG = {
    pairs: 2,
    missed: 0,
    missedNeverSent: 0,
    missedByJoiner: 0,
    late: 0,
    falselyAcknowledged: 0,
    falselyFailed: 0,
    failedByLeaver: 0
};

const JUDGED_MESSAGES: readonly JudgedMessage[] = [
    {
        name: 'counts a message everyone had in time as two pairs and nothing else',
        send: {},
        arrivedAfterMs: { b: 20, c: 500 },
        expected: { ...NOTHING_WRONG, states: { acknowledged: 1 } }
    },
    {
        name: 'counts no pair of a sender that left within the 9 s a message may stay open',
        send: {},
        arrivedAfterMs: { b: 20, c: undefined },
        sender: { leftAtMs: TRIAL_SENT_AT_MS + 9_000 },
        expected: { ...NOTHING_WRONG, pairs: 0, states: {} }
    },
    {
        name: 'counts no pair of a recipient that left within those 9 s',
        send: {},
        arrivedAfterMs: { b: 20, c: undefined },
        recipientC: { leftAtMs: TRIAL_SENT_AT_MS + 9_000 },
        expected: { ...NOTHING_WRONG, pairs: 1 }
    },
    {
        name: 'calls a pair never sent when the carrier refused the message at once',
        send: { state: 'failed', endedAtMs: TRIAL_SENT_AT_MS + 5 },
        arrivedAfterMs: { b: undefined, c: undefined },
        recipientC: { joinedAtMs: TRIAL_SENT_AT_MS - 100 },
        expected: { ...NOTHING_WRONG, missed: 2, missedNeverSent: 2 }
    },
    {
        name: 'calls a pair sent and lost when the message failed only after its receipt ran out',
        send: FAILED_AFTER_BUDGET,
        arrivedAfterMs: { b: 20, c: undefined },
        expected: { ...NOTHING_WRONG, missed: 1 }
    },
    {
        name: 'names a lost pair whose recipient had just joined',
        send: FAILED_AFTER_BUDGET,
        arrivedAfterMs: { b: 20, c: undefined },
        recipientC: { joinedAtMs: TRIAL_SENT_AT_MS - 2_999 },
        expected: { ...NOTHING_WRONG, missed: 1, missedByJoiner: 1 }
    },
    {
        name: 'names no joiner among the pages the room was formed with',
        send: { ...FAILED_AFTER_BUDGET, atMs: TRIAL_STARTED_AT_MS + 1_000 },
        arrivedAfterMs: { b: undefined, c: undefined },
        recipientC: { joinedAtMs: TRIAL_STARTED_AT_MS },
        expected: { ...NOTHING_WRONG, missed: 2 }
    },
    {
        name: 'calls a message falsely acknowledged when a counted recipient never had it',
        send: {},
        arrivedAfterMs: { b: 20, c: undefined },
        expected: { ...NOTHING_WRONG, missed: 1, falselyAcknowledged: 1 }
    },
    {
        name: 'calls a message falsely failed when every recipient had it and stayed until it ended',
        send: FAILED_AFTER_BUDGET,
        arrivedAfterMs: { b: 20, c: 30 },
        recipientC: { leftAtMs: TRIAL_SENT_AT_MS + 8_051 },
        expected: { ...NOTHING_WRONG, pairs: 1, falselyFailed: 1 }
    },
    {
        name: 'lays the same failure to a leaver when a recipient had it and left before it ended',
        send: FAILED_AFTER_BUDGET,
        arrivedAfterMs: { b: 20, c: 30 },
        recipientC: { leftAtMs: TRIAL_SENT_AT_MS + 200 },
        expected: { ...NOTHING_WRONG, pairs: 1, failedByLeaver: 1 }
    },
    {
        name: 'judges a message that expired as one that failed',
        send: { state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + 30_000 },
        arrivedAfterMs: { b: 20, c: 30 },
        recipientC: { leftAtMs: TRIAL_SENT_AT_MS + 200 },
        expected: { ...NOTHING_WRONG, pairs: 1, failedByLeaver: 1 }
    },
    {
        name: 'calls an arrival after more than 500 ms late',
        send: {},
        arrivedAfterMs: { b: 20, c: 501 },
        expected: { ...NOTHING_WRONG, late: 1, lateMedianMs: 501, lateP95Ms: 501 }
    }
];

describe('the figures of one message of an edge trial run', () => {
    it.each(JUDGED_MESSAGES)('$name', ({ send, arrivedAfterMs, sender, recipientC, expected }) => {
        const run = createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend(send)], ...sender }),
            createTrialParticipant('b', { receipts: toReceipts(arrivedAfterMs.b) }),
            createTrialParticipant('c', { receipts: toReceipts(arrivedAfterMs.c), ...recipientC })
        ]);

        expect(computeEdgeTrialFigures(run)).toMatchObject(expected);
    });
});

describe('the WebSocket figures of an edge trial run', () => {
    it('state what all pages sent and received for each message, apart from the data channel figures', () => {
        const sent = {
            data: { frames: 1, bytes: 900 },
            confirmations: { frames: 3, bytes: 1_200 },
            other: { frames: 4, bytes: 400 }
        };
        const received = {
            data: { frames: 2, bytes: 1_800 },
            confirmations: { frames: 0, bytes: 0 },
            other: { frames: 5, bytes: 5_000 }
        };
        const run = createTrialRun([
            createTrialParticipant('a', {
                sends: [createTrialSend(), createTrialSend({ key: 'a-2' })],
                webSocket: { sent, received }
            }),
            createTrialParticipant('b', { webSocket: { sent, received } })
        ]);

        const figures = computeEdgeTrialFigures(run);

        expect(figures.webSocket).toEqual({
            sent: {
                dataFramesPerMessage: 1,
                confirmationFramesPerMessage: 3,
                bytesPerMessage: 2_100,
                otherFramesPerMessage: 4,
                otherBytesPerMessage: 400
            },
            received: {
                dataFramesPerMessage: 2,
                confirmationFramesPerMessage: 0,
                bytesPerMessage: 1_800,
                otherFramesPerMessage: 5,
                otherBytesPerMessage: 5_000
            }
        });
        expect(figures).toMatchObject({ dataFramesPerMessage: 0, ackFramesPerMessage: 0, bytesPerMessage: 0 });
    });

    it('are absent for a run recorded before they were counted', () => {
        const run = createTrialRun([createTrialParticipant('a', { sends: [createTrialSend()] })]);

        expect(computeEdgeTrialFigures(run).webSocket).toBeUndefined();
    });
});

describe('the busiest page of an edge trial run', () => {
    it('has its upload counted over the time it was read for, and its CPU over the time the room sent', () => {
        const toUpload = (bytes: number) => ({ sentFrames: { any: { frames: 1, bytes } }, measuredMs: 20_000 });
        const run = createTrialRun([
            createTrialParticipant('left', { ...toUpload(40_000), leftAtMs: TRIAL_STARTED_AT_MS + 30_000, taskMs: 4_000 }),
            // It stayed, so its frames of the 11 s of drain are counted too.
            createTrialParticipant('stayed', { ...toUpload(93_000), taskMs: 10_000 })
        ]);

        expect(computeEdgeTrialFigures(run)).toMatchObject({ busiestPageBytesPerSecond: 3_000, cpuShareMax: 0.5 });
    });
});

function toReceipts(arrivedAfterMs: number | undefined): EdgeTrialParticipant['receipts'] {
    return arrivedAfterMs === undefined ? [] : [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + arrivedAfterMs, way: 'rtc' }];
}
