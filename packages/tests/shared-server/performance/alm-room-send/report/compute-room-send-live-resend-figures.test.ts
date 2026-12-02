import { describe, expect, it } from 'vitest';

import { computeRoomSendReport } from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/report/compute-room-send-report.ts';
import type {
    RoomSendCellInstanceLiveResend,
    RoomSendCellObservations,
    RoomSendCellSend
} from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-cell-observations.ts';

const NO_LIVE_RESEND: RoomSendCellInstanceLiveResend['wsLiveResend'] = {
    republished: 0,
    recipientsResent: 0,
    failed: 0,
    heldPasses: 0,
    lateResends: 0,
    droppedAtDeadline: 0,
    notScheduled: { full: 0, ownerFull: 0, referenceTooLong: 0, memberIdTooLong: 0, failed: 0 }
};

function toSend(seq: number): RoomSendCellSend {
    return {
        msgId: `send-${seq}`,
        publisherPeerId: 'publisher-1',
        seq,
        dueAtMs: seq * 100,
        sentAtMs: seq * 100,
        answeredAtMs: seq * 100 + 1,
        acceptance: 'admitted',
        expectedRecipientPeerIds: ['recipient-1']
    };
}

const INSTANCE_A: RoomSendCellInstanceLiveResend = {
    instanceIndex: 0,
    wsLiveResend: {
        ...NO_LIVE_RESEND,
        republished: 9,
        recipientsResent: 9,
        heldPasses: 2,
        lateResends: 1,
        droppedAtDeadline: 3,
        notScheduled: { ...NO_LIVE_RESEND.notScheduled, ownerFull: 4 }
    },
    republishedSamples: [
        { atMs: 1_000, count: 0 },
        { atMs: 2_001, count: 0 },
        { atMs: 3_004, count: 3 },
        { atMs: 4_010, count: 8 },
        { atMs: 5_011, count: 9 }
    ]
};

/**
 * Three sends: instance a handed send-1 on and, with instance b, send-2; nobody handed send-3. An instance that read
 * its republications only once has no second to compare with.
 */
const OBSERVATIONS: RoomSendCellObservations = {
    ordering: 'ordering-key',
    silentRecipientPeerIds: ['recipient-1'],
    sends: [1, 2, 3].map(toSend),
    resends: [],
    acks: [],
    arrivals: [],
    handOffs: [
        { msgId: 'send-1', instanceIndex: 0, atMs: 110 },
        { msgId: 'send-2', instanceIndex: 0, atMs: 210 },
        { msgId: 'send-2', instanceIndex: 1, atMs: 220 },
        { msgId: 'send-1', instanceIndex: 0, atMs: 230 },
        { msgId: 'unknown-1', instanceIndex: 2, atMs: 240 }
    ],
    receipts: [],
    controls: [],
    unclassifiedControls: [],
    sendEnds: [],
    declinedRepairs: [],
    capacityByInstance: [],
    liveResendByInstance: [
        INSTANCE_A,
        { instanceIndex: 1, wsLiveResend: NO_LIVE_RESEND, republishedSamples: [{ atMs: 1_000, count: 0 }] },
        { instanceIndex: 2, wsLiveResend: NO_LIVE_RESEND, republishedSamples: [] }
    ],
    observationEndedAtMs: 95_000
};

describe('computeRoomSendReport: what each instance\'s live resend did', () => {
    it('states each instance\'s live-resend counts, its most republications in a second and the sends it handed on', () => {
        expect(computeRoomSendReport(OBSERVATIONS).liveResend).toEqual([
            { instanceIndex: 0, sendsHandedOn: 2, peakRepublishedPerSecond: 5, wsLiveResend: INSTANCE_A.wsLiveResend },
            { instanceIndex: 1, sendsHandedOn: 1, peakRepublishedPerSecond: null, wsLiveResend: NO_LIVE_RESEND },
            { instanceIndex: 2, sendsHandedOn: 0, peakRepublishedPerSecond: null, wsLiveResend: NO_LIVE_RESEND }
        ]);
    });
});
