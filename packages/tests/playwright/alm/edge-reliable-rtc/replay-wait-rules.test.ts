import { describe, expect, it } from 'vitest';

import {
    computeSenderHistories,
    type MessageHistory
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/resend-wait/compute-message-histories.ts';
import { replayWaitRule } from '../../../../../tests/playwright/alm/edge-reliable-rtc/resend-wait/replay-wait-rules.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_SENT_AT_MS
} from './edge-trial-run-fixture.ts';

function toMessage(
    { index, confirmedAfterMs, leftAfterMs = Infinity }: {
        readonly index: number;
        readonly confirmedAfterMs: number | undefined;
        readonly leftAfterMs?: number;
    }
): MessageHistory {
    return {
        key: `a-${index}`,
        sentAtMs: TRIAL_SENT_AT_MS + index * 1_000,
        firstLeftAfterMs: 0,
        recipients: [{
            sessionId: 'b',
            leftAfterMs,
            arrival: confirmedAfterMs === undefined ? undefined : { afterMs: confirmedAfterMs, broughtBy: 0 },
            confirmedAfterMs
        }],
        completeAfterMs: confirmedAfterMs,
        resends: [],
        repairedAfterMs: [],
        handedOver: undefined,
        senderLeftAfterMs: Infinity
    };
}

const replay = (messages: readonly MessageHistory[], rule: 'today' | 'F' | 'W' | 'WH') => replayWaitRule({ sessionId: 'a', messages }, rule, 'arrival');

describe('replaying a wait rule on recorded confirmations', () => {
    const quick = Array.from({ length: 20 }, (_, index) => toMessage({ index, confirmedAfterMs: 300 }));
    const lost = toMessage({ index: 20, confirmedAfterMs: undefined });

    it('sends a lost message again at 2, 4 and 6 s as today, and hands it over at 8 s', () => {
        const [replayed] = replay([lost], 'today');

        expect(replayed).toMatchObject({ resends: 3, isHandedOver: true, rtcEndsAfterMs: 8_000 });
    });

    it('sends it again at 2 and 6 s with W, and waits 4 s for a message sent meanwhile', () => {
        const meanwhile = toMessage({ index: 23, confirmedAfterMs: 3_500 });
        const [replayed, next] = replay([...quick, lost, meanwhile], 'W').slice(-2);

        expect(replayed).toMatchObject({ resends: 2, isHandedOver: true });
        expect(next).toMatchObject({ learnedWaitMs: 4_000, resends: 0 });
    });

    it('takes a sample again once a message is confirmed without a resend', () => {
        const next = toMessage({ index: 23, confirmedAfterMs: 300 });
        const last = toMessage({ index: 40, confirmedAfterMs: 300 });

        expect(replay([...quick, lost, next, last], 'W').at(-1)!.learnedWaitMs).toBe(8_000);
        expect(replay([...quick, next, last], 'W').at(-1)!.learnedWaitMs).toBeLessThan(500);
    });

    it('ends RTC with WH after four learned waits, and at 2 s at the least', () => {
        expect(replay([...quick, lost], 'WH').at(-1)).toMatchObject({ resends: 0, isHandedOver: true, rtcEndsAfterMs: 2_000 });
        expect(replay([lost], 'WH')[0]!.rtcEndsAfterMs).toBe(8_000);
    });

    it('counts no copy for a player who has left', () => {
        const [replayed] = replay([toMessage({ index: 0, confirmedAfterMs: undefined, leftAfterMs: 3_000 })], 'today');

        expect(replayed).toMatchObject({ resends: 1, isHandedOver: true });
    });
});

describe('tracing a message to the try that brought it', () => {
    const msgId = 'message-a-1';
    const sent = (afterMs: number, reason: 'admission-dispatch' | 'receipt-timeout-resend' | 'other-resend') => {
        const attemptId = reason === 'receipt-timeout-resend' ? 'x%3Aack-timeout%3A1%3A5' : 'x';
        const atMs = TRIAL_SENT_AT_MS + afterMs;
        const attempt = { atMs, msgId, carrier: 'rtc', attemptId, reason } as const;
        return [{ ...attempt, kind: 'attempt-started' }, { ...attempt, kind: 'attempt-settled', outcome: 'sent' }] as const;
    };
    const frame = (toSessionId: string, afterMs: number) => ({
        frameId: msgId,
        keys: ['a-1'],
        toSessionId,
        atMs: TRIAL_SENT_AT_MS + afterMs,
        unsentBytes: 0
    });
    const arrival = (fromSessionId: string, afterMs: number) => ({
        frameId: msgId,
        atMs: TRIAL_SENT_AT_MS + afterMs,
        fromSessionId
    });

    it('leaves out a try that wrote no copy', () => {
        const [, settled] = sent(2_000, 'receipt-timeout-resend');
        const sender = createTrialParticipant('a', {
            sends: [createTrialSend({ audience: ['a'], msgId })],
            settlements: [...sent(0, 'admission-dispatch'), { ...settled, outcome: 'not-ready' }]
        });
        const [message] = computeSenderHistories(createTrialRun([sender]))[0]!.messages;

        expect(message!.resends).toEqual([]);
    });

    it.each(
        [
            ['a resend that a relay passed on', 'other-resend', 1],
            ['a first copy that a relay held until its link opened', 'admission-dispatch', 0]
        ] as const
    )('names %s', (_, relayReason, broughtBy) => {
        const run = createTrialRun([
            createTrialParticipant('a', {
                sends: [createTrialSend({ audience: ['b', 'c'], msgId })],
                framesSent: [frame('b', 0), frame('b', 2_000)],
                settlements: [...sent(0, 'admission-dispatch'), ...sent(2_000, 'receipt-timeout-resend')]
            }),
            createTrialParticipant('b', {
                framesArrived: [arrival('a', 10), arrival('a', 2_010)],
                framesSent: [frame('c', 2_011)],
                settlements: sent(2_011, relayReason),
                receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 10, way: 'rtc' }]
            }),
            createTrialParticipant('c', {
                framesArrived: [arrival('b', 2_020)],
                receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 2_020, way: 'rtc' }]
            })
        ]);
        const [message] = computeSenderHistories(run)[0]!.messages;

        expect(message!.resends).toEqual([{ number: 1, afterMs: 2_000 }]);
        expect(message!.recipients.map(({ arrival: came }) => came)).toEqual([
            { afterMs: 10, broughtBy: 0 },
            { afterMs: 2_020, broughtBy }
        ]);
    });
});
