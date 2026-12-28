import { describe, expect, it } from 'vitest';

import {
    computeRelayLoadFigures,
    type RelayFrame
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/relay-load/compute-relay-load-figures.ts';

const STARTED_AT_MS = 10_000;

function toData(messageId: string, sentAtMs: number): RelayFrame {
    return {
        way: 'in',
        atMs: sentAtMs + 1,
        typeId: 'edge.trial.data.v1',
        data: { messageId, sentAtMs },
        confirmations: []
    };
}

function toAcks(messageId: string, atMs: number, recipients: readonly string[]): RelayFrame {
    return {
        way: 'out',
        atMs,
        typeId: 'al.control.ack.delivered.v1',
        data: undefined,
        confirmations: recipients.map((recipientSessionId) => ({
            madeAtMs: atMs,
            atMs,
            toSessionId: 'parent',
            messageId,
            recipientSessionId,
            status: 'delivered',
            isOwn: false,
            bytes: 1_300 / recipients.length
        }))
    };
}

function toTask(dueAtMs: number, startedAtMs: number, tookMs: number) {
    return { dueAtMs, startedAtMs, tookMs, machineStartedAtMs: 0 };
}

const RECORD = {
    startedAtMs: STARTED_AT_MS,
    stoppedAtMs: STARTED_AT_MS + 3_000,
    frames: [
        toData('early', 10_000),
        toAcks('early', 10_100, ['a', 'b']),
        toData('late', 12_500),
        toAcks('early', 12_600, ['a']),
        toAcks('late', 12_700, ['a']),
        toAcks('late', 14_000, ['b'])
    ],
    tasks: [toTask(10_001, 10_001, 600), toTask(12_501, 12_800, 300), toTask(13_500, 13_500, 100)],
    unfinishedTaskCount: 0,
    signatureMs: 100,
    sends: [
        { key: '1', atMs: 10_000, audience: ['a'], state: 'acknowledged', endedAtMs: 10_200, missing: [] },
        { key: '2', atMs: 12_500, audience: ['a'], state: 'expired', endedAtMs: 42_500, missing: [] }
    ]
};

describe('what one relay page keeps up with', () => {
    it('counts a confirmation sent again apart from the first ones, and only while the room was sending', () => {
        const figures = computeRelayLoadFigures(RECORD);

        expect(figures.confirmationsPerMessage).toBe(2);
        expect(figures.firstConfirmationsPerSecond).toBe(1);
        expect(figures.repeatedConfirmationsPerSecond).toBeCloseTo(1 / 3);
        expect(figures.ackFramesOutPerSecond).toBe(1);
        expect(figures.framesInPerSecond).toBeCloseTo(2 / 3);
    });

    it('takes a message as passed on when its last first-time confirmation left, also after the sending', () => {
        const figures = computeRelayLoadFigures(RECORD);

        expect(figures.medianLagOfLastThirdMs).toBe(1_500);
        expect(figures.longestWaitAtEndMs).toBe(299);
        expect(figures.medianAcknowledgedMs).toBe(200);
        expect(figures.states).toEqual({ acknowledged: 1, expired: 1 });
    });

    it('gives the page\'s work while the room was sending, and the part of signatures in all its work', () => {
        const figures = computeRelayLoadFigures(RECORD);

        expect(figures.busyShare).toBeCloseTo(0.3);
        expect(figures.workMsPerFrame).toBe(180);
        expect(figures.workMsPerConfirmation).toBe(225);
        expect(figures.signatureShareOfWork).toBeCloseTo(0.1);
    });

    it('says when the page had not caught up at the very end', () => {
        expect(computeRelayLoadFigures({ ...RECORD, unfinishedTaskCount: 7 }).unfinishedTaskCount).toBe(7);
    });
});
