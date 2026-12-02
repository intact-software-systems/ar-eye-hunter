import { describe, expect, it } from 'vitest';

import { computeRoomSendReport } from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/report/compute-room-send-report.ts';
import type {
    RoomSendCellArrival,
    RoomSendCellObservations,
    RoomSendCellSend
} from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-cell-observations.ts';

const DELAY_BOUNDS_MS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 60_000];

function toSend(seq: number): RoomSendCellSend {
    return {
        msgId: `send-${seq}`,
        publisherPeerId: 'publisher-1',
        seq,
        dueAtMs: seq * 100,
        sentAtMs: seq * 100,
        answeredAtMs: seq * 100 + 1,
        acceptance: 'admitted',
        expectedRecipientPeerIds: ['recipient-1', 'silent-1']
    };
}

function toArrival(msgId: string, recipientPeerId: string, atMs: number): RoomSendCellArrival {
    return { msgId, recipientPeerId, atMs, namesOrderingKey: false };
}

/**
 * Four sends of one publisher to one recipient that ACKs and one that never does. The silent one was written send-1
 * five times, send-2 twice, send-3 once and send-4 never; the other was written send-1 twice and every other send once.
 */
const OBSERVATIONS: RoomSendCellObservations = {
    ordering: 'unordered',
    silentRecipientPeerIds: ['silent-1'],
    sends: [1, 2, 3, 4].map(toSend),
    resends: [],
    acks: [],
    arrivals: [
        toArrival('send-1', 'silent-1', 110),
        toArrival('send-1', 'recipient-1', 112),
        toArrival('send-1', 'recipient-1', 115),
        toArrival('send-2', 'silent-1', 210),
        toArrival('send-2', 'recipient-1', 211),
        toArrival('send-3', 'silent-1', 310),
        toArrival('send-3', 'recipient-1', 311),
        toArrival('send-4', 'recipient-1', 411),
        toArrival('send-1', 'silent-1', 2_110),
        toArrival('send-2', 'silent-1', 2_250),
        toArrival('send-1', 'silent-1', 4_110),
        toArrival('send-1', 'silent-1', 6_110),
        toArrival('send-1', 'silent-1', 6_120),
        toArrival('unknown-1', 'silent-1', 7_000)
    ],
    handOffs: [],
    receipts: [],
    controls: [],
    unclassifiedControls: [],
    sendEnds: [],
    declinedRepairs: [],
    capacityByInstance: [],
    liveResendByInstance: [],
    observationEndedAtMs: 95_000
};

describe('computeRoomSendReport: what the silent recipients were written', () => {
    it('counts the writes of each copy at a silent recipient, its first-to-second write, and the copies written again elsewhere', () => {
        expect(computeRoomSendReport(OBSERVATIONS).silentRecipients).toEqual({
            kind: 'silent',
            silentRecipientPeerIds: ['silent-1'],
            copiesExpected: 4,
            writesPerCopy: {
                p50: 1,
                histogram: {
                    upperBounds: [0, 1, 2, 3],
                    bucketCounts: [1, 1, 1, 0, 1],
                    count: 4,
                    sum: 8,
                    min: 0,
                    max: 5
                }
            },
            firstToSecondWriteMs: {
                count: 2,
                p50: 2_000,
                p95: 2_040,
                p99: 2_040,
                max: 2_040,
                histogram: {
                    upperBounds: DELAY_BOUNDS_MS,
                    bucketCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0],
                    count: 2,
                    sum: 4_040,
                    min: 2_000,
                    max: 2_040
                },
                unrecordedSamples: 0
            },
            otherRecipientCopiesWrittenAgain: 1
        });
    });

    it('states no figure for a run whose recipients all ACK', () => {
        expect(computeRoomSendReport({ ...OBSERVATIONS, silentRecipientPeerIds: [] }).silentRecipients)
            .toEqual({ kind: 'none' });
    });
});
