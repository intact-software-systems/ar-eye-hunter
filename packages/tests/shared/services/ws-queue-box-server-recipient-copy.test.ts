import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOriginUnstatedMessage } from '@shared/al-contracts/al-runtime.ts';
import { computeALOrderingObservation } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    resolveALOutboundSentPriorSeqs,
    toALOutboundOriginOrdering
} from '@shared/alm/outbound/admission/sequencing/to-al-outbound-origin-ordering.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';
import { toPublicationVerificationCrypto } from '@shared/signature/publication-crypto.ts';

import { createOriginSnapshot } from '../multicast/rtc-origin-overlay-fixture.ts';
import { createFrozenGrantedMulticast, signPublication } from '../multicast/rtc-publication-proof-fixtures.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const PROOF = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) } as const;

/** Seq 5 on `a`'s track as `a` signed it, with the record of its own sends. */
function signedFrame(): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: newALRoute('room.round.event', ROOM.groupId, 'event-5'),
            groupRef: ROOM,
            typeId: 'round.event.v1',
            resource: { msgId: 'event-5' }
        }
    );
    return {
        ...message,
        ordering: { orderingKey: 'game-1', epoch: 1, seq: 5, priorSeqByRecipient: { c: 1 } },
        proof: PROOF
    };
}

describe('the copy the WS server sends one recipient of a recorded track', () => {
    it('carries only the recipient own entry when its prior is below seq - 1, and no proof', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: signedFrame(),
            recipientPeerId: 'c',
            sentPositions: { b: 4, c: 2, d: 0 }
        });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 5, priorSeqByRecipient: { c: 2 } });
        expect(copy.right?.proof).toBeUndefined();
    });

    it('carries an empty record to a recipient last sent seq - 1', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 4 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
        expect(copy.right?.proof).toBeUndefined();
    });

    it('carries an empty record to a recipient the read did not record', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'd', sentPositions: { b: 4 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('resends a copy to a recipient already at seq: a retry of an unconfirmed copy is not an exclusion', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 5 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('skips a recipient whose position a later row of the track already moved past seq', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 6 } });

        expect(copy.left).toEqual({ kind: 'below-position' });
    });

    it('sends a copy no dequeue recorded (a live-only hand-over) with neither the origin\'s record nor its proof', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'c', sentPositions: null });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 5 });
        expect(copy.right?.proof).toBeUndefined();
    });

    it('carries the origin\'s prior where it is past the server\'s: an RTC frame in flight is a gap, not an omission', () => {
        // The server last sent `a` 1; the origin sent `a` 2 over RTC; this is the origin's WS leg of 3.
        const copy = toWsQueueBoxServerRecipientCopy({
            message: wsLegFrame(3, { a: 2, b: 0 }),
            recipientPeerId: 'a',
            sentPositions: { a: 1 }
        });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 3, priorSeqByRecipient: {} });
        // `a` at 1 waits for RTC 2 instead of reading it omitted and dropping it `stale` when it lands.
        expect(observeAt('a', 1, copy.right!)).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 2 }] });
    });

    it('keeps the server\'s own position where it is past the origin\'s prior', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: wsLegFrame(5, { a: 1 }),
            recipientPeerId: 'a',
            sentPositions: { a: 3 }
        });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({ a: 3 });
    });

    it('takes the origin\'s prior for a recipient the server never sent the track', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: wsLegFrame(5, { a: 2 }),
            recipientPeerId: 'a',
            sentPositions: {}
        });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({ a: 2 });
    });

    it('keeps the server\'s own entry for a recipient the origin\'s record says nothing about', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: wsLegFrame(5, { b: 4 }),
            recipientPeerId: 'a',
            sentPositions: { a: 2 }
        });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({ a: 2 });
    });

    it('sends a copy no dequeue recorded without a record, even where the origin stated one', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: wsLegFrame(3, { a: 1 }),
            recipientPeerId: 'a',
            sentPositions: null
        });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 3 });
    });

    it('sends a granted frame its origin marked without the mark its proof signed, which no server copy attests (Q5)', () => {
        const frozen = { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['b', 'c'], snapshotVersion: 4 } as const;
        const marked: ALMessage = { ...signedFrame(), targets: { ...frozen, granted: true } };

        const copy = toWsQueueBoxServerRecipientCopy({ message: marked, recipientPeerId: 'c', sentPositions: { c: 4 } });

        expect([copy.right?.targets, copy.right?.proof]).toEqual([frozen, undefined]);
    });

    it('sends an untracked copy without its proof and otherwise as it is', () => {
        const { proof: _proof, ...unsigned } = { ...signedFrame(), ordering: undefined };

        const copy = toWsQueueBoxServerRecipientCopy({ message: { ...unsigned, proof: PROOF }, recipientPeerId: 'b', sentPositions: { b: 9 } });

        expect(copy.right).toEqual(unsigned);
    });
});

describe('a handed-over sequenced room send its origin signed (#1005)', () => {
    it.each([['an ordinary send', undefined], ['a granted send', true]] as const)(
        '%s reaches its recipient as the server\'s copy at the copy prior, and its signed RTC original still verifies there',
        async (_kind, granted) => {
            // `a` sent 1 over WS and 2 over RTC to both; its RTC admission of 3 stamped and signed the shared row.
            const original = await signPublication(ROOM_PUBLICATION_CRYPTO, {
                ...createFrozenGrantedMulticast({
                    senderId: 'a',
                    resourceId: 'event-3',
                    recipientPeerIds: ['b', 'c'],
                    snapshotVersion: 3,
                    ack: 'receiver',
                    granted
                }),
                ordering: { orderingKey: 'game-1', epoch: 1, seq: 3, priorSeqByRecipient: {} }
            });
            // The hand-over states the origin's word on that same row, and a later send restamps the carrier prior.
            const handedOver: ALMessage = {
                ...original,
                ordering: toALOutboundOriginOrdering({
                    msg: original,
                    seq: 3,
                    sentPriorSeqs: resolveALOutboundSentPriorSeqs(original, {}),
                    recordingSeqs: [2],
                    carrierSeqs: [1],
                    carrierOriginRecords: {},
                    carrierPriorWalk: { sends: [{ seq: 1, servable: true, confirmed: false }], capped: false }
                })
            };
            const restamped: ALMessage = { ...handedOver, ordering: { ...handedOver.ordering!, carrierPriorSeq: 0 } };
            const verifier = createReceiverVerifier();

            const copy = toWsQueueBoxServerRecipientCopy({ message: restamped, recipientPeerId: 'b', sentPositions: { b: 1 } });

            // The word asks for the server's report too (slice 2): the signed original never covers the ask, and the
            // server's copy, exactly as below, carries none of the three.
            expect(handedOver.ordering).toMatchObject({ originPriorSeqByRecipient: { b: 2, c: 2 }, carrierPriorSeq: 1, reportAudience: true });
            expect(copy.right).toEqual({
                ...original,
                targets: { mode: 'multicast', groupRef: original.targets!.groupRef, recipientPeerIds: ['b', 'c'], snapshotVersion: 3 },
                ordering: { orderingKey: 'game-1', epoch: 1, seq: 3, priorSeqByRecipient: {} },
                proof: undefined
            });
            expect(observeAt('b', 1, copy.right!)).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 2 }] });
            // The RTC copy the shared row still sends (N3) and the WS-leg envelope sign the same content as the original.
            expect(await verifier.verifyPublicationProof(toALOriginUnstatedMessage(restamped), { nowMs: Date.now })).toBe(true);
            expect(await verifier.verifyPublicationProof(handedOver, { nowMs: Date.now })).toBe(true);
            expect(await verifier.verifyPublicationProof(restamped, { nowMs: Date.now })).toBe(true);
        }
    );
});

/** Recipient `b`'s verifier over its room snapshot, which registers the room fixtures' page key for origin `a`. */
function createReceiverVerifier(): RtcPublicationProofVerifier {
    const snapshot = createOriginSnapshot(['a', 'b', 'c'], 3);
    return new RtcPublicationProofVerifier({
        crypto: toPublicationVerificationCrypto(ROOM_PUBLICATION_CRYPTO.subtle),
        findGroupSnapshot: () => snapshot
    });
}

/** Origin `a`'s WS-leg envelope of `seq`, stating its own record and the last sequence it sent the track over WS. */
function wsLegFrame(seq: number, originPriorSeqByRecipient: Readonly<Record<string, number>>): ALMessage {
    const frame = signedFrame();
    return {
        ...frame,
        ordering: { orderingKey: 'game-1', epoch: 1, seq, priorSeqByRecipient: {}, originPriorSeqByRecipient, carrierPriorSeq: 1 }
    };
}

/** What `recipientPeerId`, holding `lastContiguousSeq` on the track, reads from the copy. */
function observeAt(recipientPeerId: string, lastContiguousSeq: number, copy: ALMessage) {
    const nowMs = Date.now();
    // A session's record with no gap open.
    const snapshot: ALSessionConversation = {
        lastContiguousSeq,
        bufferedSeqs: [],
        updatedAtMs: nowMs,
        gaps: [],
        orderingKey: 'conversation',
        senderId: 'sender',
        epoch: 0,
        arrived: [],
        notices: []
    };
    return computeALOrderingObservation({
        snapshot,
        msg: copy,
        nowMs,
        trackTtlMs: 60_000,
        apply: true,
        role: 'recipient',
        observer: 'addressed',
        selfPeerId: recipientPeerId,
        bufferedPriorSeqs: {},
        liveHeldWaitedSeqs: {},
        sessionCopy: { completedThrough: 0, brokenThrough: null, stored: false, expiresAtMs: Number.MAX_SAFE_INTEGER, carrier: 'ws' },
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true
    }).observation;
}
