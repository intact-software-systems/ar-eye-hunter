import { describe, expect, it } from 'vitest';

import { isALHopCompletionAck, type ALAckPayload, type ALAckStatus } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import type { ALOutboundAckTrackingPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    isALOutboundReceiptRefused,
    toALOutboundReceiptClasses,
    toALOutboundStandingRefusals
} from '@shared/alm/outbound/control/to-al-outbound-receipt-classes.ts';
import {
    acceptALOutboundOutsideAudienceNack,
    acceptALOutboundPendingAckSnapshot,
    isALOutboundReceiptComplete,
    toALOutboundAckedPeerId,
    toALOutboundAcknowledgementFact,
    toALOutboundCompletedHopPeerIds,
    toALOutboundTrackedReceipt,
    trackALOutboundPendingAckSnapshot
} from '@shared/alm/outbound/transition-al-outbound-pending-ack.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

const RECEIVER_TRACKING: ALOutboundAckTrackingPlan = {
    enabled: true,
    timeoutMs: 2_000,
    maxAttempts: 3,
    expectedPeerIds: ['r1', 'r2'],
    nextHopPeerIds: ['r1', 'r2'],
    mode: 'receiver'
};

describe('outbound pending ACK transition under `receiver`', () => {
    it('counts the logical recipients the history confirmed and never a hop naming itself', () => {
        const pending = trackALOutboundPendingAckSnapshot({
            msgId: 'message',
            current: undefined,
            // The relay's ACK for `r1` counts `r1`; its hop ACK naming itself counts nobody.
            acks: [relayAck('r1'), relayAck('relay')],
            tracking: RECEIVER_TRACKING,
            nowMs: 1_000
        });

        expect(pending).toMatchObject({ mode: 'receiver', expectedPeerIds: ['r1', 'r2'], ackedPeerIds: ['r1'] });
    });

    it('keeps a confirmed logical recipient across a re-plan that replaces the audience', () => {
        const pending = trackALOutboundPendingAckSnapshot({
            msgId: 'message',
            current: {
                msgId: 'message',
                mode: 'receiver',
                expectedPeerIds: ['r1', 'r2'],
                ackedPeerIds: ['r1'],
                outsideAudiencePeerIds: [],
                refusedPeers: [],
                timeoutMs: 2_000,
                maxAttempts: 3,
                attempts: 1,
                deadlineAtMs: 3_000
            },
            acks: [],
            tracking: { ...RECEIVER_TRACKING, expectedPeerIds: ['r1', 'r2', 'r3'], expectedPeerIdsUpdate: 'replace' },
            nowMs: 4_000
        });

        expect(pending).toMatchObject({ expectedPeerIds: ['r1', 'r2', 'r3'], ackedPeerIds: ['r1'], attempts: 1 });
    });
});

describe('the attempt a tracked receipt names', () => {
    const FIRST_ATTEMPT = { attemptIdentity: 'claim-1', phase: 'dequeue' } as const;

    it.each([
        { label: 'adds to', tracking: RECEIVER_TRACKING },
        { label: 'replaces', tracking: { ...RECEIVER_TRACKING, expectedPeerIdsUpdate: 'replace' as const } }
    ])('keeps the current row\'s first attempt when the re-plan $label the audience', ({ tracking }) => {
        const tracked = toALOutboundTrackedReceipt({
            msgId: 'message',
            current: receiverRow({ firstAttempt: FIRST_ATTEMPT }),
            acks: [],
            tracking,
            nowMs: 4_000
        });

        expect(tracked.firstAttempt).toEqual(FIRST_ATTEMPT);
    });

    it.each([
        { label: 'a current row that names none', current: receiverRow({}) },
        { label: 'no current row', current: undefined }
    ])('names no first attempt over $label', ({ current }) => {
        const tracked = toALOutboundTrackedReceipt({ msgId: 'message', current, acks: [], tracking: RECEIVER_TRACKING, nowMs: 4_000 });

        expect(tracked).not.toHaveProperty('firstAttempt');
    });
});

describe('a receipt with recipients outside the audience', () => {
    // Each of two frozen recipients is acked, outside the audience, or neither yet.
    it.each([
        { acked: ['r1', 'r2'], outside: [], complete: true, unconfirmed: [] },
        { acked: ['r1'], outside: ['r2'], complete: true, unconfirmed: [] },
        { acked: [], outside: ['r1', 'r2'], complete: false, unconfirmed: [] },
        { acked: ['r1'], outside: [], complete: false, unconfirmed: ['r2'] },
        { acked: [], outside: ['r2'], complete: false, unconfirmed: ['r1'] },
        { acked: [], outside: [], complete: false, unconfirmed: ['r1', 'r2'] }
    ])(
        'acked $acked and outside $outside: complete $complete, unconfirmed $unconfirmed',
        ({ acked, outside, complete, unconfirmed }) => {
            const row = receiverRow({ ackedPeerIds: acked, outsideAudiencePeerIds: outside });

            expect(isALOutboundReceiptComplete(row)).toBe(complete);
            expect(toALOutboundReceiptClasses(row)).toEqual({
                confirmedPeerIds: acked,
                refusedPeerIds: [],
                unconfirmedPeerIds: unconfirmed,
                outsideAudiencePeerIds: outside
            });
        }
    );

    it('counts a recipient that confirmed and later answered outside the audience as confirmed', () => {
        const row = receiverRow({ ackedPeerIds: ['r1', 'r2'], outsideAudiencePeerIds: ['r2'] });

        expect(toALOutboundReceiptClasses(row)).toEqual({
            confirmedPeerIds: ['r1', 'r2'],
            refusedPeerIds: [],
            unconfirmedPeerIds: [],
            outsideAudiencePeerIds: []
        });
    });

    // A stray ACK from a peer the receipt never expected confirms nobody it counts.
    it('confirms nobody from an acked peer outside the expected set, whatever the row lists', () => {
        const row = receiverRow({ ackedPeerIds: ['stray'], outsideAudiencePeerIds: ['r1', 'r2'] });
        const fact = toALOutboundAcknowledgementFact({
            receipt: { ...row, mode: 'hop' },
            hops: { nextHopPeerIds: ['r1', 'r2'], completedHopPeerIds: [] },
            complete: false,
            traceId: 'trace'
        });

        expect(isALOutboundReceiptComplete(row)).toBe(false);
        expect(fact).toMatchObject({ confirmedHopPeerIds: [], confirmedRecipientPeerIds: [] });
    });

    it('completes a receipt that expected nobody', () => {
        expect(isALOutboundReceiptComplete(receiverRow({ expectedPeerIds: [] }))).toBe(true);
    });

    it('states the outside recipients apart from the confirmed and unconfirmed ones', () => {
        const fact = toALOutboundAcknowledgementFact({
            receipt: receiverRow({
                expectedPeerIds: ['r1', 'r2', 'r3'],
                ackedPeerIds: ['r1'],
                outsideAudiencePeerIds: ['r2']
            }),
            hops: { nextHopPeerIds: ['r1', 'r2', 'r3'], completedHopPeerIds: ['r1'] },
            complete: false,
            traceId: 'trace'
        });

        expect(fact).toMatchObject({
            expectedRecipientPeerIds: ['r1', 'r2', 'r3'],
            confirmedRecipientPeerIds: ['r1'],
            unconfirmedRecipientPeerIds: ['r3'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: ['r2']
        });
    });

    it('keeps the outside recipients still expected across a re-plan that replaces the audience', () => {
        const pending = trackALOutboundPendingAckSnapshot({
            msgId: 'message',
            current: receiverRow({ expectedPeerIds: ['r1', 'r2', 'r3'], outsideAudiencePeerIds: ['r2', 'r3'] }),
            acks: [],
            tracking: { ...RECEIVER_TRACKING, expectedPeerIds: ['r1', 'r2'], expectedPeerIdsUpdate: 'replace' },
            nowMs: 4_000
        });

        expect(pending).toMatchObject({ expectedPeerIds: ['r1', 'r2'], outsideAudiencePeerIds: ['r2'] });
    });
});

describe('a receipt with refused recipients', () => {
    const A_EXPIRED = { peerId: 'r1', reason: 'expired' } as const;
    const B_STALE = { peerId: 'r2', reason: 'stale' } as const;

    it.each(
        [
            {
                name: 'one refused, one confirmed, one owed',
                row: { ackedPeerIds: ['r2'], refusedPeers: [A_EXPIRED] },
                classes: { confirmedPeerIds: ['r2'], refusedPeerIds: ['r1'], unconfirmedPeerIds: ['r3'], outsideAudiencePeerIds: [] },
                complete: false,
                refused: false
            },
            {
                name: 'one refused, the others confirmed',
                row: { ackedPeerIds: ['r2', 'r3'], refusedPeers: [A_EXPIRED] },
                classes: { confirmedPeerIds: ['r2', 'r3'], refusedPeerIds: ['r1'], unconfirmedPeerIds: [], outsideAudiencePeerIds: [] },
                complete: false,
                refused: true
            },
            {
                name: 'two refused in the order admitted, one outside',
                row: { outsideAudiencePeerIds: ['r3'], refusedPeers: [B_STALE, A_EXPIRED] },
                classes: { confirmedPeerIds: [], refusedPeerIds: ['r2', 'r1'], unconfirmedPeerIds: [], outsideAudiencePeerIds: ['r3'] },
                complete: false,
                refused: true
            },
            {
                name: 'a refusal of a peer since confirmed, one since outside, one not expected and a repeat, none standing',
                row: {
                    ackedPeerIds: ['r1'],
                    outsideAudiencePeerIds: ['r2'],
                    refusedPeers: [A_EXPIRED, B_STALE, { peerId: 'stray', reason: 'expired' }, { peerId: 'r3', reason: 'stale' }, {
                        peerId: 'r3',
                        reason: 'expired'
                    }]
                },
                classes: { confirmedPeerIds: ['r1'], refusedPeerIds: ['r3'], unconfirmedPeerIds: [], outsideAudiencePeerIds: ['r2'] },
                complete: false,
                refused: true
            }
        ] as const
    )('$name: the four classes partition the expected peers', ({ row, classes, complete, refused }) => {
        const receipt = receiverRow({ expectedPeerIds: ['r1', 'r2', 'r3'], ...row });

        expect(toALOutboundReceiptClasses(receipt)).toEqual(classes);
        expect(isALOutboundReceiptComplete(receipt)).toBe(complete);
        expect(isALOutboundReceiptRefused(receipt)).toBe(refused);
    });

    it('keeps only the first refusal of a peer standing', () => {
        const receipt = receiverRow({ refusedPeers: [A_EXPIRED, { peerId: 'r1', reason: 'stale' }] });

        expect(toALOutboundStandingRefusals(receipt)).toEqual([A_EXPIRED]);
    });

    it('takes a refused recipient\'s entry out when it confirms, as a confirmation outranks a refusal', () => {
        const accepted = acceptALOutboundPendingAckSnapshot({
            current: receiverRow({ refusedPeers: [A_EXPIRED, B_STALE] }),
            acks: [],
            ack: toTestALAckPayload({ ackedMsgId: 'message', fromPeerId: 'r1', toPeerId: 'origin', logicalRecipientPeerId: 'r1' })
        });

        expect(accepted).toMatchObject({ ackedPeerIds: ['r1'], refusedPeers: [B_STALE] });
    });

    it('takes a refused recipient\'s entry out when it answers outside the audience', () => {
        expect(acceptALOutboundOutsideAudienceNack(receiverRow({ refusedPeers: [A_EXPIRED] }), 'r1'))
            .toMatchObject({ outsideAudiencePeerIds: ['r1'], refusedPeers: [] });
    });

    it('carries the refusals of peers still expected and unconfirmed across a dispatch, and drops those a replace leaves out', () => {
        const current = receiverRow({ expectedPeerIds: ['r1', 'r2', 'r3'], refusedPeers: [A_EXPIRED, B_STALE] });

        expect(toALOutboundTrackedReceipt({ msgId: 'message', current, acks: [], tracking: RECEIVER_TRACKING, nowMs: 4_000 }).refusedPeers)
            .toEqual([A_EXPIRED, B_STALE]);
        expect(
            toALOutboundTrackedReceipt({
                msgId: 'message',
                current,
                acks: [],
                tracking: { ...RECEIVER_TRACKING, expectedPeerIds: ['r2', 'r3'], expectedPeerIdsUpdate: 'replace' },
                nowMs: 4_000
            }).refusedPeers
        ).toEqual([B_STALE]);
    });

    it('opens a row that refuses nobody', () => {
        expect(toALOutboundTrackedReceipt({ msgId: 'message', current: undefined, acks: [], tracking: RECEIVER_TRACKING, nowMs: 1_000 }))
            .toMatchObject({ refusedPeers: [] });
    });
});

describe('hop completion under `subtree`', () => {
    it.each([
        { ack: hopAck('hop', 'hop', 'delivered'), counted: 'hop', completes: true },
        { ack: hopAck('hop', 'hop', 'subtree-complete'), counted: 'hop', completes: true },
        { ack: hopAck('hop', 'below', 'delivered'), counted: undefined, completes: false },
        { ack: hopAck('hop', 'below', 'subtree-complete-not-subscribed'), counted: undefined, completes: false },
        { ack: hopAck('hop', 'hop', 'forwarded'), counted: undefined, completes: false },
        { ack: hopAck('hop', 'below', 'subtree-complete'), counted: undefined, completes: false }
    ])('counts a hop on its own completion ACK only ($ack.status for $ack.logicalRecipientPeerId)', ({ ack, counted, completes }) => {
        expect(isALHopCompletionAck(ack)).toBe(completes);
        expect(toALOutboundAckedPeerId('subtree', ack)).toBe(counted);
        expect(toALOutboundCompletedHopPeerIds([ack])).toEqual(completes ? ['hop'] : []);
    });

    it('keeps counting the sender under `hop` and the named recipient under `receiver`', () => {
        const relayed = hopAck('hop', 'below', 'delivered');

        expect(toALOutboundAckedPeerId('hop', relayed)).toBe('hop');
        expect(toALOutboundAckedPeerId('receiver', relayed)).toBe('below');
    });
});

function hopAck(fromPeerId: string, logicalRecipientPeerId: string, status: ALAckStatus): ALAckPayload {
    return { ...relayAck(logicalRecipientPeerId), fromPeerId, status };
}

function receiverRow(overrides: Partial<ALOutboundPendingAckSnapshot>): ALOutboundPendingAckSnapshot {
    return {
        msgId: 'message',
        mode: 'receiver',
        expectedPeerIds: ['r1', 'r2'],
        ackedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 1,
        deadlineAtMs: 3_000,
        ...overrides
    };
}

function relayAck(logicalRecipientPeerId: string): ALAckPayload {
    return toTestALAckPayload({
        ackedMsgId: 'message',
        fromPeerId: 'relay',
        toPeerId: 'origin',
        originPeerId: 'origin',
        logicalRecipientPeerId,
        carrier: 'ws',
        status: 'delivered',
        observedAtEpochMs: 1_000
    });
}
